import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { IIssueRepository } from '@application/issues/repositories/issue.repository';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import {
  mayReadIssueOfKind,
  readableIssueKinds,
} from '@application/issues/domain/issue-read-access';
import { IIssueLinkRepository } from '../repositories/issue-link.repository';
import { IssueKind, RelationType } from '../domain/relation-type.enum';

export interface CreateIssueLinkRequest {
  tenantId: string;
  createdBy: string;
  issueType: IssueKind;
  sourceId: string;
  targetId: string;
  relationType: RelationType;
}

/**
 * Link two same-type issues. Rejects a self-link and validates both issues
 * belong to the caller's tenant **and are of a kind the caller may read**: a
 * role that can't see bugs used to link a task to one, and the 201-vs-404
 * told it which bug refs were real. The repository's unique index makes a
 * repeat link idempotent.
 */
@Injectable()
export class CreateIssueLinkUseCase
  implements IUsecaseExecute<CreateIssueLinkRequest, Result<void>>
{
  constructor(
    @Inject(IIssueLinkRepository) private readonly links: IIssueLinkRepository,
    // One repo for both kinds — tasks and bugs share the unified `issues` collection.
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    private readonly permissions: PermissionResolver,
  ) {}

  async execute(req: CreateIssueLinkRequest): Promise<Result<void>> {
    if (req.sourceId === req.targetId) {
      return Result.fail('An issue cannot be linked to itself');
    }
    const readable = readableIssueKinds(
      await this.permissions.permissionsFor(req.tenantId, req.createdBy),
    );
    const [source, target] = await Promise.all([
      this.readableInTenant(req.tenantId, req.sourceId, readable),
      this.readableInTenant(req.tenantId, req.targetId, readable),
    ]);
    if (!source || !target) return Result.fail('Issue not found');

    await this.links.create({
      tenantId: req.tenantId,
      issueType: req.issueType,
      sourceId: req.sourceId,
      targetId: req.targetId,
      relationType: req.relationType,
      createdBy: req.createdBy,
    });
    return Result.ok();
  }

  private async readableInTenant(
    tenantId: string,
    id: string,
    readable: Parameters<typeof mayReadIssueOfKind>[0],
  ): Promise<boolean> {
    const found = await this.issues.findById(id);
    return !!found && found.tenantId === tenantId && mayReadIssueOfKind(readable, found.kind);
  }
}
