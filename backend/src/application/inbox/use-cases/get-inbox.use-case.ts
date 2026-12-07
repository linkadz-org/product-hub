import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { IUserRepository } from '@application/users/repositories/user.repository';
import { IIssueRepository } from '@application/issues/repositories/issue.repository';
import { QueryIssueDto } from '@application/issues/dtos/query-issue.dto';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { mayReadIssueOfKind } from '@application/issues/domain/issue-read-access';
import { ICommentRepository } from '@application/activity/repositories/comment.repository';
import { plainSnippet } from '@module-shared/utils/plain-text.util';
import { InboxKind } from '../domain/inbox-kind.enum';

export interface InboxItem {
  kind: InboxKind;
  id: string;
  refId: string;
  /**
   * Stable per-notification key for read tracking: `kind:id:occurrence`. The
   * occurrence is the item's timestamp, so an assigned bug that's updated again
   * becomes a *new* key — i.e. it re-surfaces as unread — while a one-off mention
   * keeps the same key forever.
   */
  key: string;
  title: string;
  actorName: string;
  seen: boolean;
  createdAt: Date;
}

export interface InboxResult {
  items: InboxItem[];
  unseenCount: number;
  /** Legacy field, always null now that read state is per-item. */
  seenAt: Date | null;
}

export interface GetInboxRequest {
  tenantId: string;
  userId: string;
  /**
   * The issue kinds this caller may read. Required, never optional — an
   * omitted list would read as "everything", which is exactly the bug this
   * parameter closes.
   *
   * The inbox is `@AuthenticatedOnly()` because it is the caller's *own*
   * feed, and no single permission can gate it: the rows are assembled from
   * other people's entities. So the gate has to live per item, here.
   */
  readableKinds: readonly IssueKind[];
  /** Whether the caller holds `doc.read` — gates the doc-mention rows. */
  canReadDocs: boolean;
}

/**
 * The inbox shows one flat line per notification, so a rich comment body is
 * flattened with the shared `plainSnippet` — the same helper the @mention webhook
 * uses, so a mention reads identically in the inbox and in Lark/Telegram.
 */
const INBOX_TITLE_MAX = 100;

/**
 * Assembles a user's inbox from two sources — comments that mention them and
 * bugs assigned to them — annotating each with its own read state from
 * `user.readInboxKeys` (per-item, not an all-or-nothing watermark).
 *
 * ## Every row carries somebody else's content, so every row is gated
 *
 * An assigned-bug row is a bug's `title` and `reporterName`; a mention row is
 * the first 100 characters of a comment **body**, from a bug thread or a doc
 * page. None of that is the caller's own data, and the feed is recomputed
 * live on every poll — so a caller without `issue.read.bug` (or `doc.read`)
 * would be fed bug titles and bug/doc comment bodies continuously. Each
 * source is therefore narrowed by the caller's own reach before it is built.
 *
 * **Dropped rows are omitted, not counted.** They never enter `items`, so
 * `unseenCount` — computed from `items` below — cannot count them either. A
 * badge that tallies rows the list refuses to show is its own bug, and worse,
 * it is the residual oracle: the number alone would still say "something
 * happened on a bug you may not read".
 */
@Injectable()
export class GetInboxUseCase implements IUsecaseExecute<GetInboxRequest, Result<InboxResult>> {
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    // Assigned section reads bugs from the unified issues store (kind-filtered below).
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    @Inject(ICommentRepository) private readonly comments: ICommentRepository,
  ) {}

  async execute({
    tenantId,
    userId,
    readableKinds,
    canReadDocs,
  }: GetInboxRequest): Promise<Result<InboxResult>> {
    const user = await this.users.findById(userId);

    // The whole "assigned" section is bugs; a caller who may not read bugs
    // gets nothing from it, so skip the query rather than filter its rows —
    // the inbox is polled, and an unreadable section should not cost a read.
    const canReadBugs = mayReadIssueOfKind(readableKinds, IssueKind.BUG);

    const [mentions, assigned] = await Promise.all([
      this.comments.findMentionsForUser(tenantId, userId, 50),
      canReadBugs
        ? this.issues.findByTenant(
            tenantId,
            // The inbox's "assigned" section is bugs only — filter kind so assigned
            // tasks don't leak in. assigneeId is multi-value (string[]) — wrap the id.
            Object.assign(new QueryIssueDto(), {
              kind: [IssueKind.BUG],
              assigneeId: [userId],
              page: 1,
              limit: 50,
            }),
          )
        : { data: [], total: 0, page: 1, limit: 50, totalPages: 0 },
    ]);

    const items: InboxItem[] = [];

    for (const c of mentions) {
      if (c.authorId === userId) continue; // don't notify yourself
      // A mention row quotes the comment body, so it needs the *subject's*
      // read permission. `findMentionsForUser` returns exactly two shapes: a
      // doc-page comment (`docPageId`) and a bug comment (`bugId`, which the
      // write path sets only for the bug kind). Silently omitted, never
      // counted — see the class comment.
      if (c.docPageId ? !canReadDocs : !canReadBugs) continue;
      // A doc mention points at the page, with the thread to open — the inbox
      // navigates there rather than rendering a whole doc page in its list pane.
      const isDoc = !!c.docPageId;
      const kind = isDoc ? InboxKind.DOC_MENTION : InboxKind.MENTION;
      items.push({
        kind,
        id: c.id.toString(),
        refId: isDoc ? `${c.docId}/${c.docPageId}?comment=${c.id.toString()}` : c.bugId,
        key: `${kind}:${c.id.toString()}:${c.createdAt.getTime()}`,
        title: plainSnippet(c.body, INBOX_TITLE_MAX),
        actorName: c.authorName,
        seen: false,
        createdAt: c.createdAt,
      });
    }

    for (const b of assigned.data) {
      items.push({
        kind: InboxKind.ASSIGNED_BUG,
        id: b.id.toString(),
        refId: b.id.toString(),
        key: `${InboxKind.ASSIGNED_BUG}:${b.id.toString()}:${b.updatedAt.getTime()}`,
        title: b.title,
        actorName: b.reporterName,
        seen: false,
        createdAt: b.updatedAt,
      });
    }

    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    let unseenCount = 0;
    for (const item of items) {
      item.seen = user ? user.isInboxItemRead(item.key) : false;
      if (!item.seen) unseenCount += 1;
    }

    return Result.ok({ items, unseenCount, seenAt: null });
  }
}
