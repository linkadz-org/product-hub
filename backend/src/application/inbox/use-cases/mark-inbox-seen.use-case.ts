import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { IUserRepository } from '@application/users/repositories/user.repository';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { GetInboxUseCase } from './get-inbox.use-case';

export interface MarkInboxSeenRequest {
  userId: string;
  tenantId: string;
  /** Same two bits `GetInboxRequest` takes, and for the same reason: this
   *  recomputes the inbox, so it must recompute the *narrowed* one. */
  readableKinds: readonly IssueKind[];
  canReadDocs: boolean;
}

/**
 * "Mark all read" — marks every notification currently in the user's inbox read
 * by recomputing the inbox and storing each item's key. Recomputing (rather than
 * a blanket flag) keeps read state per-item, so a bug updated *after* this runs
 * still re-surfaces as unread.
 *
 * It is the **second caller of `GetInboxUseCase`**, so it takes the caller's
 * reach too and recomputes the same narrowed feed the list route serves.
 * Otherwise "mark all read" would store keys for rows the caller never saw —
 * and if that permission were granted later, those notifications would
 * arrive already read, i.e. silently swallowed.
 */
@Injectable()
export class MarkInboxSeenUseCase
  implements IUsecaseExecute<MarkInboxSeenRequest, Result<void>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    private readonly getInbox: GetInboxUseCase,
  ) {}

  async execute({
    userId,
    tenantId,
    readableKinds,
    canReadDocs,
  }: MarkInboxSeenRequest): Promise<Result<void>> {
    const user = await this.users.findById(userId);
    if (!user || user.tenantId !== tenantId) return Result.fail('User not found');

    const inbox = await this.getInbox.execute({ userId, tenantId, readableKinds, canReadDocs });
    if (inbox.isFailure) return Result.fail(inbox.error as string);

    user.markInboxItemsRead(inbox.getValue().items.map((i) => i.key));
    await this.users.update(user);
    return Result.ok();
  }
}
