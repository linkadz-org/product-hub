import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { IIssueRepository } from '@application/issues/repositories/issue.repository';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { mayReadIssueOfKind } from '@application/issues/domain/issue-read-access';
import { IReactionRepository } from '../repositories/reaction.repository';
import { ReactionTargetType } from '../domain/reaction-target-type.enum';
import { ReactionGroupResponseDto } from '../dtos/reaction-group.response.dto';
import { ReactionMapper } from '../mappers/reaction.mapper';

export interface GetReactionsRequest {
  tenantId: string;
  userId: string;
  targetType: ReactionTargetType;
  targetId: string;
  /** The kinds this caller may read. Tallies on an issue of a kind they may
   *  not read come back empty — the same answer an issue nobody has reacted
   *  to gives, so the list can't be used to probe for one. */
  readableKinds: readonly IssueKind[];
}

/** Reactions on one target, folded into per-emoji tallies for the caller. */
@Injectable()
export class GetReactionsUseCase
  implements IUsecaseExecute<GetReactionsRequest, Result<ReactionGroupResponseDto[]>>
{
  constructor(
    @Inject(IReactionRepository) private readonly reactions: IReactionRepository,
    // Issues are the one target type behind a *split* read permission
    // (`issue.read.task` / `issue.read.bug`); roadmap items and doc pages are
    // not, so only issues are looked up here.
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
  ) {}

  private async mayRead(
    tenantId: string,
    targetType: ReactionTargetType,
    targetId: string,
    readableKinds: readonly IssueKind[],
  ): Promise<boolean> {
    if (targetType !== ReactionTargetType.Issue) return true;
    const issue = await this.issues.findById(targetId);
    if (!issue || issue.tenantId !== tenantId) return true; // nothing to leak
    return mayReadIssueOfKind(readableKinds, issue.kind);
  }

  async execute({
    tenantId,
    userId,
    targetType,
    targetId,
    readableKinds,
  }: GetReactionsRequest): Promise<Result<ReactionGroupResponseDto[]>> {
    if (!(await this.mayRead(tenantId, targetType, targetId, readableKinds))) {
      return Result.ok([]);
    }
    const all = await this.reactions.findByTarget(tenantId, targetType, targetId);
    return Result.ok(ReactionMapper.toGroups(all, userId));
  }
}
