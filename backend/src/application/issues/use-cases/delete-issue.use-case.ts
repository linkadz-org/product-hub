import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { RecordActivityUseCase } from '@application/audit-log/use-cases';
import { AuditActor, AuditEntity } from '@application/audit-log/domain/enums/audit.enums';
import { IssueKind } from '../domain/enums/issue.enums';
import { mayReadIssueOfKind } from '../domain/issue-read-access';
import { IIssueRepository } from '../repositories/issue.repository';
import { rollUpToParents } from './roll-up-parents';

export interface DeleteIssueRequest {
  id: string;
  tenantId: string;
  /** The caller — a personal task is only deletable by its owner or an admin. */
  requesterId: string;
  /** Display name of the caller — recorded on history rows. */
  requesterName: string;
  /** Defaults to USER. MCP passes API so a bot is distinguishable from a person. */
  actorType?: AuditActor;
  isAdmin: boolean;
  /** Deleting a *bug* is restricted to admin/product (mirrors the old bug rule). */
  canDeleteBug: boolean;
  /** The kinds the caller may read. Deleting is at least as strong as reading,
   *  so an issue of any other kind answers exactly like a missing one. */
  readableKinds: readonly IssueKind[];
}

@Injectable()
export class DeleteIssueUseCase implements IUsecaseExecute<DeleteIssueRequest, Result<void>> {
  constructor(
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    private readonly activity: RecordActivityUseCase,
  ) {}

  async execute({
    id,
    tenantId,
    requesterId,
    requesterName,
    actorType,
    isAdmin,
    canDeleteBug,
    readableKinds,
  }: DeleteIssueRequest): Promise<Result<void>> {
    const issue = await this.issues.findById(id);
    if (!issue || issue.tenantId !== tenantId) return Result.fail('Issue not found');
    if (!mayReadIssueOfKind(readableKinds, issue.kind)) return Result.fail('Issue not found');
    // A bug may only be deleted by admin/product (the broader board write roles can
    // create and edit bugs, but not delete them).
    if (issue.kind === IssueKind.BUG && !canDeleteBug) return Result.fail('Issue not found');
    // A personal task can only be deleted by its owner (or an admin).
    if (!issue.isVisibleTo(requesterId, isAdmin)) return Result.fail('Issue not found');
    // Captured before the delete — the entity is gone afterwards, but the row
    // has to outlive it.
    const deletedRef = issue.shortId || issue.id.toString();
    await this.issues.delete(id);

    await this.activity.execute({
      tenantId,
      entity: AuditEntity.ISSUE,
      entityId: id,
      entityRef: deletedRef,
      actor: { type: actorType ?? AuditActor.USER, id: requesterId, name: requesterName },
      changes: [{ field: 'deleted', oldValue: '', newValue: '' }],
    });

    // Deleting the last open sub-task leaves a parent whose work is all done.
    await rollUpToParents(this.issues, this.activity, issue.parentId, {
      tenantId,
      requesterId,
      requesterName,
      actorType,
    });

    return Result.ok();
  }
}
