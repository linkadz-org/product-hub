import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { IIssueRepository } from '@application/issues/repositories/issue.repository';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { mayReadIssueOfKind } from '@application/issues/domain/issue-read-access';
import { CodeLinkSubject } from '../domain/github.types';
import { ICodeLinkRepository } from '../repositories/code-link.repository';
import { CodeLinkMapper } from '../mappers/code-link.mapper';
import { CodeLinkResponseDto } from '../dtos/code-link.dtos';

export interface GetCodeLinksRequest {
  tenantId: string;
  /** An issue id or a backlog item id — both are uuids, and the row knows which. */
  subjectId: string;
  /**
   * The kinds this caller may read. Required, never optional — an omitted
   * list would read as "everything", which is what this route did before.
   */
  readableKinds: readonly IssueKind[];
  /**
   * Whether this caller holds `roadmap.read`. Required, never optional, for
   * the same reason `readableKinds` is: an omitted flag would read as
   * "everything".
   *
   * A boolean rather than a roadmap lookup. `roadmap.read` is **flat** — it
   * does not vary by roadmap — and the rows already say `subjectType:
   * 'roadmap_item'` about themselves, so `IRoadmapRepository.findByItemId`
   * could only tell us *which* roadmap embeds the item, which no rule here
   * consults. Tenant scoping is already done at the query. The lookup would
   * be a read per panel render that changes no answer.
   */
  canReadRoadmapItems: boolean;
}

/**
 * The commits and pull requests attached to one task, bug or backlog item,
 * newest work first.
 *
 * Tenant-scoped at the query — a subject id from another workspace matches
 * nothing — and, when the subject is an issue, narrowed by the caller's
 * per-kind issue read.
 *
 * The route itself stays `@AuthenticatedOnly()` (ruling R15: the Development
 * panel renders unconditionally on every issue and roadmap-item detail page,
 * so a manage-shaped gate would break product, tester and developer). The
 * narrowing belongs here instead, because the rows are not neutral: a branch
 * name and a commit subject routinely quote the issue's ref and its title, so
 * non-empty versus empty separated a real bug from an id matching nothing,
 * and the contents leaked more than existence.
 *
 * An unreadable subject answers with the same empty list a subject with no
 * commits gives — never a refusal, which would itself be the signal.
 *
 * The narrowing is applied to the **rows**, on what each one says about
 * itself, rather than to a hit in the issue store. A row carries its own
 * `subjectType`, and that matters because issues are hard-deleted while
 * `ICodeLinkRepository` has no delete at all: a deleted bug's links are
 * orphaned and outlive it. Narrowing on an issue-store *hit* let those rows
 * through — non-empty where a ghost id is empty, handing a task-only reader
 * the branch name and commit subject that quote the bug's ref and title. So
 * an `issue` row whose subject no longer resolves to a readable issue in this
 * tenant is dropped: deleted, other-tenant and never-existed all answer the
 * empty list an existing unreadable bug answers.
 *
 * A `roadmap_item` row never consults the issue store — that subject simply
 * isn't an issue, and the store missing on it says nothing. It is gated on
 * flat `roadmap.read` instead: its branch names and commit subjects quote the
 * item's `RM-…` ref and title just as loudly, and an item's own detail page
 * is behind that permission.
 */
@Injectable()
export class GetCodeLinksUseCase
  implements IUsecaseExecute<GetCodeLinksRequest, Result<CodeLinkResponseDto[]>>
{
  constructor(
    @Inject(ICodeLinkRepository) private readonly links: ICodeLinkRepository,
    // Only issues carry a split read permission; a backlog-item subject is
    // simply a miss in this store.
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
  ) {}

  async execute(req: GetCodeLinksRequest): Promise<Result<CodeLinkResponseDto[]>> {
    if (!req.subjectId) return Result.ok([]);

    // Tenant-scoped at the query: another workspace's subject id matches
    // nothing here, before any permission is consulted.
    const rows = await this.links.findForSubject(req.tenantId, req.subjectId);
    if (!rows.length) return Result.ok([]);

    // Resolved at most once, and only if an `issue` row is actually present —
    // a subject with no links, or only roadmap-item links, never touches the
    // issue store.
    let issueReadable: boolean | undefined;
    const visible: typeof rows = [];
    for (const row of rows) {
      if (row.subjectType === CodeLinkSubject.ROADMAP_ITEM) {
        if (req.canReadRoadmapItems) visible.push(row);
        continue;
      }
      if (issueReadable === undefined) {
        const issue = await this.issues.findById(req.subjectId);
        issueReadable =
          !!issue &&
          issue.tenantId === req.tenantId &&
          mayReadIssueOfKind(req.readableKinds, issue.kind);
      }
      if (issueReadable) visible.push(row);
    }

    return Result.ok(visible.map((r) => CodeLinkMapper.toResponseDto(r)));
  }
}
