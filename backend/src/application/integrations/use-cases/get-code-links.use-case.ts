import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { IIssueRepository } from '@application/issues/repositories/issue.repository';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { mayReadIssueOfKind } from '@application/issues/domain/issue-read-access';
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
 * commits gives — never a refusal, which would itself be the signal. A
 * backlog item id matches no issue and is unaffected: the panel keeps
 * working everywhere it already rendered.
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

    // Only an issue subject is behind a split read. A miss here is a backlog
    // item (or nothing at all), and must fall through rather than refuse.
    const issue = await this.issues.findById(req.subjectId);
    if (issue && issue.tenantId === req.tenantId
      && !mayReadIssueOfKind(req.readableKinds, issue.kind)) {
      return Result.ok([]);
    }

    const rows = await this.links.findForSubject(req.tenantId, req.subjectId);
    return Result.ok(rows.map((r) => CodeLinkMapper.toResponseDto(r)));
  }
}
