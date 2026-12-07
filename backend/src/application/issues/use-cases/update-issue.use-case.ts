import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { IUserRepository } from '@application/users/repositories/user.repository';
import { ICycleRepository } from '@application/cycles/repositories/cycle.repository';
import { CycleStatus } from '@application/cycles/domain/enums/cycle.enums';
import { todayISO } from '@application/cycles/domain/cycle-dates';
import { RecordActivityUseCase } from '@application/audit-log/use-cases';
import { AuditActor, AuditEntity } from '@application/audit-log/domain/enums/audit.enums';
import { UpdateIssueDto } from '../dtos/update-issue.dto';
import { IssueEntity } from '../domain/entities/issue.entity';
import { IssueKind } from '../domain/enums/issue.enums';
import { mayReadIssueOfKind } from '../domain/issue-read-access';
import { IIssueRepository } from '../repositories/issue.repository';
import { resolveIssueAssignees } from './resolve-assignees';
import { rollUpToParents } from './roll-up-parents';
import { snapshotIssue, diffIssue } from '../domain/issue-diff';

export interface UpdateIssueRequest {
  id: string;
  tenantId: string;
  /** The caller — a personal task is only editable by its owner or an admin. */
  requesterId: string;
  /** Display name of the caller — recorded on history rows. */
  requesterName: string;
  /** Defaults to USER. MCP passes API so a bot is distinguishable from a person. */
  actorType?: AuditActor;
  isAdmin: boolean;
  /**
   * The kinds this caller may read — required, never optional.
   *
   * **A write gate on a split-read domain implies the corresponding read
   * gate.** `issue.write` is one permission over two readable kinds, and this
   * handler answers with the whole `IssueResponseDto`. `UpdateIssueDto` has
   * no required field, so `PATCH /issues/:id` with an empty body mutates
   * nothing and hands back the complete issue — a full read, not merely an
   * existence oracle. A caller allowed to *edit* a bug they may not *read*
   * therefore reads every bug in the workspace, one empty PATCH at a time.
   * So every write on this domain narrows by the same `readableKinds` its
   * read twin does, and refuses with the identical `'Issue not found'`.
   */
  readableKinds: readonly IssueKind[];
  dto: UpdateIssueDto;
}

@Injectable()
export class UpdateIssueUseCase
  implements IUsecaseExecute<UpdateIssueRequest, Result<IssueEntity>>
{
  constructor(
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(ICycleRepository) private readonly cycles: ICycleRepository,
    private readonly activity: RecordActivityUseCase,
  ) {}

  async execute({
    id,
    tenantId,
    requesterId,
    requesterName,
    actorType,
    isAdmin,
    readableKinds,
    dto,
  }: UpdateIssueRequest): Promise<Result<IssueEntity>> {
    const issue = await this.issues.findById(id);
    if (!issue || issue.tenantId !== tenantId) return Result.fail('Issue not found');
    // A personal task can only be edited by its owner (or an admin).
    if (!issue.isVisibleTo(requesterId, isAdmin)) return Result.fail('Issue not found');
    // ...and the same answer when the caller may not read this *kind* — see
    // `readableKinds` above. 'Not found', never 'forbidden', and refused
    // *before* any mutation, so the four subjects a probe can try (a real
    // bug, a ghost id, a deleted issue, another tenant's issue) are
    // indistinguishable.
    if (!mayReadIssueOfKind(readableKinds, issue.kind)) return Result.fail('Issue not found');

    // Before ANY mutation. setAssignees / setCycle / applyUpdate below all mutate
    // in place, so a snapshot taken later would diff the entity against itself.
    const before = snapshotIssue(issue);
    const oldParentId = issue.parentId;

    // Either shape replaces the whole list: `assigneeIds` is the list itself,
    // `assigneeId` the one-person shorthand ('' unassigns) that the bulk bar, MCP
    // and older clients still send.
    const wanted =
      dto.assigneeIds ??
      (dto.assigneeId !== undefined ? (dto.assigneeId ? [dto.assigneeId] : []) : undefined);
    if (wanted !== undefined) {
      const resolved = await resolveIssueAssignees(this.users, tenantId, wanted);
      if (resolved.isFailure) return Result.fail(resolved.error as string);
      issue.setAssignees(resolved.getValue());
    }

    // Moving an issue *off* a parent the caller may not read rewrites that
    // hidden issue's sub-task list, and answering differently for it than for
    // a ghost parent tells the caller it exists. The page already locks the
    // field (`parentFieldState`); this is the same rule for the API.
    if (dto.parentId !== undefined && issue.parentId && dto.parentId !== issue.parentId) {
      const current = await this.issues.findById(issue.parentId);
      if (current && current.tenantId === tenantId && !mayReadIssueOfKind(readableKinds, current.kind)) {
        return Result.fail('Parent issue not found');
      }
    }

    if (dto.parentId !== undefined && dto.parentId !== '' && dto.parentId !== issue.parentId) {
      const ok = await this.parentIsSafe(
        { tenantId, requesterId, isAdmin, readableKinds },
        issue.id.toString(),
        dto.parentId,
      );
      if (ok.isFailure) return Result.fail(ok.error as string);
    }

    if (dto.cycleId !== undefined && dto.cycleId !== issue.cycleId) {
      if (dto.cycleId === '') {
        issue.setCycle('');
      } else {
        // Cycles are team-scoped and history is immutable: only the issue's own
        // team's current/upcoming cycles are joinable. Personal tasks have no
        // team, so they never join one.
        if (issue.isPersonal) return Result.fail('Personal tasks cannot join a cycle');
        const cycle = await this.cycles.findById(tenantId, dto.cycleId);
        if (!cycle || cycle.teamId !== issue.teamId) return Result.fail('Cycle not found');
        if (cycle.statusOn(todayISO()) === CycleStatus.COMPLETED) {
          return Result.fail('Completed cycles cannot take new issues');
        }
        issue.setCycle(dto.cycleId);
      }
    }

    issue.applyUpdate({
      title: dto.title,
      description: dto.description,
      projectId: dto.projectId,
      startDate: dto.startDate,
      endDate: dto.endDate,
      dueDate: dto.dueDate,
      labelKeys: dto.labelKeys,
      customFields: dto.customFields,
      // task-only
      parentId: dto.parentId,
      roadmapId: dto.roadmapId,
      roadmapItemId: dto.roadmapItemId,
      roadmapItemLabel: dto.roadmapItemLabel,
      estimate: dto.estimate,
      // bug-only
      severity: dto.severity,
      type: dto.type,
      caseId: dto.caseId,
      caseLabel: dto.caseLabel,
      reportId: dto.reportId,
      attachments: dto.attachments,
    });

    await this.issues.update(issue);

    await this.activity.execute({
      tenantId,
      entity: AuditEntity.ISSUE,
      entityId: issue.id.toString(),
      entityRef: issue.shortId || issue.id.toString(),
      actor: { type: actorType ?? AuditActor.USER, id: requesterId, name: requesterName },
      changes: diffIssue(before, issue),
    });

    // A move changes what *both* parents hold: an open sub-task landing under a
    // finished parent reopens it, and the last open one leaving lets the old
    // parent finish. Without this a parent sat in Done over open work.
    if (issue.parentId !== oldParentId) {
      const ctx = { tenantId, requesterId, requesterName, actorType };
      await rollUpToParents(this.issues, this.activity, oldParentId, ctx);
      await rollUpToParents(this.issues, this.activity, issue.parentId, ctx);
    }

    return Result.ok(issue);
  }

  /**
   * Refuse a parent that would close a loop — itself, or any of its own
   * descendants. A cycle isn't a cosmetic problem: `parentId` is the *only*
   * record of hierarchy, so a loop makes "walk up to the root" and "roll up the
   * children" both non-terminating, and every reader has to defend itself with a
   * depth cap. Cheaper to make the loop unrepresentable at the one write that can
   * create it. Walks *up* from the proposed parent, so it costs the depth of the
   * tree (1–2 reads in practice), not the size of the subtree.
   */
  private async parentIsSafe(
    scope: {
      tenantId: string;
      requesterId: string;
      isAdmin: boolean;
      readableKinds: readonly IssueKind[];
    },
    childId: string,
    parentId: string,
  ): Promise<Result<void>> {
    if (parentId === childId) return Result.fail('An issue cannot be its own parent');
    // The new parent itself must be of a kind the caller may read; otherwise a
    // success here confirms a hidden bug exists, and files work under it.
    const parent = await this.issues.findById(parentId);
    if (parent && !mayReadIssueOfKind(scope.readableKinds, parent.kind)) {
      return Result.fail('Parent issue not found');
    }

    const seen = new Set<string>([childId]);
    let cursor: string | undefined = parentId;
    while (cursor) {
      // A pre-existing loop above the target would spin forever otherwise — the
      // guard is new, so corrupt rows may already be out there.
      if (seen.has(cursor)) break;
      seen.add(cursor);
      const ancestor: IssueEntity | null = await this.issues.findById(cursor);
      // Same wording for missing, other-tenant and not-yours: nesting under an
      // issue you can't read shouldn't confirm that it exists.
      if (
        !ancestor ||
        ancestor.tenantId !== scope.tenantId ||
        !ancestor.isVisibleTo(scope.requesterId, scope.isAdmin)
      ) {
        return Result.fail('Parent issue not found');
      }
      if (ancestor.parentId === childId) {
        return Result.fail('That issue is already below this one');
      }
      cursor = ancestor.parentId || undefined;
    }
    return Result.ok();
  }
}
