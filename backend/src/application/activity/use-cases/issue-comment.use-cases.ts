import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute, Permission, Role } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { IIssueRepository } from '@application/issues/repositories/issue.repository';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { mayReadIssueOfKind, readableIssueKinds } from '@application/issues/domain/issue-read-access';
import { INotifier } from '@application/webhooks/notifier.port';
import { WebhookEvent } from '@application/app-settings/domain/webhook.types';
import { plainSnippet } from '@module-shared/utils/plain-text.util';
import { CreateCommentDto } from '../dtos/create-comment.dto';
import { UpdateCommentDto } from '../dtos/update-comment.dto';
import { CommentEntity } from '../domain/entities/comment.entity';
import { ICommentRepository } from '../repositories/comment.repository';

/**
 * Issue comment thread — one code path for bugs and tasks now that both live in
 * the unified `issues` collection under a shared id. A comment carries the
 * canonical `issueId`; create also mirrors it to the legacy `bugId`/`taskId`
 * (by the issue's kind) so the inbox keeps resolving bug mentions and the change
 * stays reversible. Roadmap-item comments stay in their own use-cases.
 */

/** May this person read — and so write to — the thread of an issue of `kind`? */
async function mayReadThread(
  permissions: PermissionResolver,
  tenantId: string,
  userId: string,
  kind: string | undefined,
): Promise<boolean> {
  return mayReadIssueOfKind(readableIssueKinds(await permissions.permissionsFor(tenantId, userId)), kind);
}

/** Sentinel messages so a controller can map an authorization failure to 403. */
export const COMMENT_FORBIDDEN = 'You can only edit your own comments';
export const COMMENT_DELETE_FORBIDDEN = 'You can only delete your own comments';

export interface CreateIssueCommentRequest {
  tenantId: string;
  issueId: string;
  authorId: string;
  authorName: string;
  dto: CreateCommentDto;
}

@Injectable()
export class CreateIssueCommentUseCase
  implements IUsecaseExecute<CreateIssueCommentRequest, Result<CommentEntity>>
{
  constructor(
    @Inject(ICommentRepository) private readonly comments: ICommentRepository,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    @Inject(INotifier) private readonly notifier: INotifier,
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    tenantId,
    issueId,
    authorId,
    authorName,
    dto,
  }: CreateIssueCommentRequest): Promise<Result<CommentEntity>> {
    const issue = await this.issues.findById(issueId);
    if (!issue || issue.tenantId !== tenantId) return Result.fail('Issue not found');
    // Writing to a thread is at least reading it (see `GetIssueCommentsUseCase`).
    // Resolved here from the author, not passed in, so the HTTP route and every
    // MCP tool get the same check and none can forget it.
    if (!(await mayReadThread(this.permissions, tenantId, authorId, issue.kind))) {
      return Result.fail('Issue not found');
    }

    const parentId = await this.resolveParentId(tenantId, issueId, dto.parentId);
    const isBug = issue.kind === IssueKind.BUG;

    const created = CommentEntity.create({
      tenantId,
      issueId,
      // Legacy mirror by kind — keeps the bug-only inbox working and the migration reversible.
      bugId: isBug ? issueId : '',
      taskId: isBug ? '' : issueId,
      parentId,
      authorId,
      authorName,
      body: dto.body,
      mentions: dto.mentions,
      images: dto.images,
    });
    if (created.isFailure) return Result.fail(created.error as string);

    const comment = created.getValue();
    await this.comments.append(comment);

    // Best-effort @mention ping to the workspace's chat channels; the link routes
    // by kind so it opens the right board. Never for a personal task — it is
    // private to its owner, and a channel is not.
    if (comment.mentions.length && !issue.isPersonal) {
      // Chat channels take text, not HTML — flatten the body or the ping shows
      // the raw markup (`&nbsp;<br><span class="rte-mention">`).
      const snippet = plainSnippet(comment.body, 280);
      await this.notifier.notify(
        tenantId,
        WebhookEvent.COMMENT_MENTION,
        [`💬 ${authorName} mentioned you on: ${issue.title}`, snippet ? `“${snippet}”` : '']
          .filter(Boolean)
          .join('\n'),
        {
          requires: [isBug ? Permission.ISSUE_READ_BUG : Permission.ISSUE_READ_TASK],
          mentionUserIds: comment.mentions,
          link: `${isBug ? '/bugs' : '/tasks'}/${issue.shortId}`,
        },
      );
    }

    return Result.ok(comment);
  }

  /**
   * Resolve a reply's parent to a top-level comment on the same issue. Threads are
   * one level deep, so replying to a reply attaches to that reply's root. An
   * unknown or foreign parent degrades to a top-level comment rather than erroring.
   */
  private async resolveParentId(
    tenantId: string,
    issueId: string,
    parentId?: string,
  ): Promise<string> {
    if (!parentId) return '';
    const parent = await this.comments.findById(tenantId, parentId);
    if (!parent || parent.issueId !== issueId) return '';
    return parent.parentId || parent.id.toString();
  }
}

export interface GetIssueCommentsRequest {
  tenantId: string;
  issueId: string;
  /** The kinds this caller may read. A comment thread is a window onto its
   *  issue, so it is gated by the issue's kind exactly like `GET
   *  /issues/:id` — and refused the same way, as "not found". */
  readableKinds: readonly IssueKind[];
}

@Injectable()
export class GetIssueCommentsUseCase
  implements IUsecaseExecute<GetIssueCommentsRequest, Result<CommentEntity[]>>
{
  constructor(
    @Inject(ICommentRepository) private readonly comments: ICommentRepository,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
  ) {}

  async execute({
    tenantId,
    issueId,
    readableKinds,
  }: GetIssueCommentsRequest): Promise<Result<CommentEntity[]>> {
    // The thread's kind is the issue's kind. Same 'Issue not found' the detail
    // route gives, never a 403: a 403 would confirm the bug exists.
    const issue = await this.issues.findById(issueId);
    if (!issue || issue.tenantId !== tenantId) return Result.fail('Issue not found');
    if (!mayReadIssueOfKind(readableKinds, issue.kind)) return Result.fail('Issue not found');
    return Result.ok(await this.comments.findByIssue(tenantId, issueId));
  }
}

export interface UpdateIssueCommentRequest {
  tenantId: string;
  issueId: string;
  commentId: string;
  userId: string;
  /**
   * @deprecated No longer read. Moderation is decided by `comment.moderate`
   * resolved from the database, never by the JWT's role string — a token
   * lives 7 days, so a revoked role would keep moderating for a week. Kept
   * only so the controllers still compile until they stop passing it.
   */
  role?: Role;
  dto: UpdateCommentDto;
}

@Injectable()
export class UpdateIssueCommentUseCase
  implements IUsecaseExecute<UpdateIssueCommentRequest, Result<CommentEntity>>
{
  constructor(
    @Inject(ICommentRepository) private readonly comments: ICommentRepository,
    // Required, never `@Optional()`: an optional dependency on an authorization
    // check is fail-open — a module that forgot to wire it would silently
    // authorize everyone. `PermissionModule` is `@Global()` and exports this
    // provider, so production DI always has it; any manual construction
    // (tests included) must supply it too.
    private readonly permissions: PermissionResolver,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
  ) {}

  async execute({
    tenantId,
    issueId,
    commentId,
    userId,
    dto,
  }: UpdateIssueCommentRequest): Promise<Result<CommentEntity>> {
    const comment = await this.comments.findById(tenantId, commentId);
    if (!comment || comment.issueId !== issueId) return Result.fail('Comment not found');
    // A moderator who can't read bugs must not edit a bug's thread — the edit
    // would also hand back the comment's body.
    if (!(await this.threadReadable(tenantId, userId, issueId))) return Result.fail('Comment not found');
    if (
      comment.authorId !== userId &&
      !(await this.permissions.can(tenantId, userId, Permission.COMMENT_MODERATE))
    ) {
      return Result.fail(COMMENT_FORBIDDEN);
    }
    const edited = comment.edit({ body: dto.body, mentions: dto.mentions, images: dto.images });
    if (edited.isFailure) return Result.fail(edited.error as string);
    await this.comments.update(comment);
    return Result.ok(comment);
  }

  private async threadReadable(tenantId: string, userId: string, issueId: string): Promise<boolean> {
    const issue = await this.issues.findById(issueId);
    return !!issue && issue.tenantId === tenantId && (await mayReadThread(this.permissions, tenantId, userId, issue.kind));
  }
}

export interface DeleteIssueCommentRequest {
  tenantId: string;
  issueId: string;
  commentId: string;
  userId: string;
  /**
   * @deprecated No longer read. Moderation is decided by `comment.moderate`
   * resolved from the database, never by the JWT's role string — a token
   * lives 7 days, so a revoked role would keep moderating for a week. Kept
   * only so the controllers still compile until they stop passing it.
   */
  role?: Role;
}

@Injectable()
export class DeleteIssueCommentUseCase
  implements IUsecaseExecute<DeleteIssueCommentRequest, Result<void>>
{
  constructor(
    @Inject(ICommentRepository) private readonly comments: ICommentRepository,
    // Required, never `@Optional()`: an optional dependency on an authorization
    // check is fail-open — a module that forgot to wire it would silently
    // authorize everyone. `PermissionModule` is `@Global()` and exports this
    // provider, so production DI always has it; any manual construction
    // (tests included) must supply it too.
    private readonly permissions: PermissionResolver,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
  ) {}

  async execute({
    tenantId,
    issueId,
    commentId,
    userId,
  }: DeleteIssueCommentRequest): Promise<Result<void>> {
    const comment = await this.comments.findById(tenantId, commentId);
    if (!comment || comment.issueId !== issueId) return Result.fail('Comment not found');
    const issue = await this.issues.findById(issueId);
    if (!issue || issue.tenantId !== tenantId || !(await mayReadThread(this.permissions, tenantId, userId, issue.kind))) {
      return Result.fail('Comment not found');
    }
    if (
      comment.authorId !== userId &&
      !(await this.permissions.can(tenantId, userId, Permission.COMMENT_MODERATE))
    ) {
      return Result.fail(COMMENT_DELETE_FORBIDDEN);
    }
    await this.comments.delete(commentId);
    return Result.ok();
  }
}
