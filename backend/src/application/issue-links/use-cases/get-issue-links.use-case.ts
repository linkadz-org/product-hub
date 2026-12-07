import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { IIssueRepository } from '@application/issues/repositories/issue.repository';
import { IssueKind as IssueEntityKind } from '@application/issues/domain/enums/issue.enums';
import { mayReadIssueOfKind } from '@application/issues/domain/issue-read-access';
import { IIssueLinkRepository } from '../repositories/issue-link.repository';
import { INVERSE_RELATION, IssueKind } from '../domain/relation-type.enum';
import { IssueLinkResponseDto } from '../dtos/issue-link.response.dto';

export interface GetIssueLinksRequest {
  tenantId: string;
  issueId: string;
  /** The kinds this caller may read. Both ends are checked: the issue the
   *  list was asked for (refused as "not found"), and each linked issue
   *  (dropped, exactly like a link whose other end was deleted). */
  readableKinds: readonly IssueEntityKind[];
}

/**
 * Every relation touching an issue, resolved to the linked issue's shortId,
 * title and status (one request renders the whole list). Links are stored
 * source → target; a link found on the *target* side is returned with its
 * inverse relationType, so it reads correctly from whichever issue you asked.
 * A link whose other end was deleted is skipped.
 */
@Injectable()
export class GetIssueLinksUseCase
  implements IUsecaseExecute<GetIssueLinksRequest, Result<IssueLinkResponseDto[]>>
{
  constructor(
    @Inject(IIssueLinkRepository) private readonly links: IIssueLinkRepository,
    // One repo for both kinds — tasks and bugs share the unified `issues` collection.
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
  ) {}

  async execute(req: GetIssueLinksRequest): Promise<Result<IssueLinkResponseDto[]>> {
    // A relation list names the issues on the other end (shortId, title,
    // status), so it is gated like a read of the issue itself — and refused
    // the same way, as "not found", never a 403 that would confirm it exists.
    const subject = await this.issues.findById(req.issueId);
    if (!subject || subject.tenantId !== req.tenantId) return Result.fail('Issue not found');
    if (!mayReadIssueOfKind(req.readableKinds, subject.kind)) {
      return Result.fail('Issue not found');
    }

    const rows = await this.links.findForIssue(req.tenantId, req.issueId);
    const out: IssueLinkResponseDto[] = [];
    for (const row of rows) {
      const outgoing = row.sourceId === req.issueId;
      const otherId = outgoing ? row.targetId : row.sourceId;
      const relationType = outgoing ? row.relationType : INVERSE_RELATION[row.relationType];
      const issue = await this.resolve(otherId);
      if (!issue) continue; // the linked issue was deleted — drop the dangling row
      // Same treatment for an end the caller may not read: the row simply
      // isn't there, which is what a deleted end already looks like.
      if (!mayReadIssueOfKind(req.readableKinds, issue.rawKind)) continue;
      out.push({
        id: row.id,
        relationType,
        targetKind: issue.kind, // the other end's real kind — may differ from the caller's
        targetId: otherId,
        targetShortId: issue.shortId,
        targetTitle: issue.title,
        targetStatus: issue.status,
      });
    }
    return Result.ok(out);
  }

  private async resolve(id: string): Promise<{
    kind: IssueKind;
    /** The issue's own `kind` string, for the read-permission check — the
     *  `IssueKind` above is this module's own display enum. */
    rawKind: string | undefined;
    shortId: string;
    title: string;
    status: string;
  } | null> {
    const issue = await this.issues.findById(id);
    if (!issue) return null;
    return {
      kind: issue.isBug ? IssueKind.Bug : IssueKind.Task,
      rawKind: issue.kind,
      shortId: issue.shortId,
      title: issue.title,
      status: issue.status,
    };
  }
}
