import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { IPermissionUserPort, PERMISSION_USER_PORT } from '@application/permissions/permission-user.port';
import { IRoleRepository, ROLE_REPOSITORY } from '@application/roles/repositories/role.repository';
import { ROLE_LAST_ADMIN_ON_DELETE } from '@application/roles/domain/role-error-codes';
import { hasSurvivingAdmin } from '@application/roles/use-cases/role.use-cases';
import { IUserRepository } from '../repositories/user.repository';

export interface DeleteUserRequest {
  id: string;
  tenantId: string;
  /** The acting admin's id — guards against deleting your own account. */
  actingUserId: string;
}

@Injectable()
export class DeleteUserUseCase
  implements IUsecaseExecute<DeleteUserRequest, Result<void>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    @Inject(PERMISSION_USER_PORT) private readonly permissionUsers: IPermissionUserPort,
  ) {}

  async execute({
    id,
    tenantId,
    actingUserId,
  }: DeleteUserRequest): Promise<Result<void>> {
    if (id === actingUserId) {
      return Result.fail('You cannot delete your own account');
    }
    const user = await this.users.findById(id);
    if (!user || user.tenantId !== tenantId) {
      return Result.fail('User not found');
    }

    // Self-deletion is already blocked above, but the acting user need not
    // hold `settings.manage` themselves (a custom role can grant
    // `USER_MANAGE` without it) — so deleting some *other* user can still be
    // the move that removes the tenant's last holder of it. Same invariant,
    // same simulate-then-check shape as `UpdateUserUseCase`: the deleted
    // user's role loses one holder, nobody gains one.
    const allRoles = await this.roles.findByTenant(tenantId);
    const currentCount = await this.permissionUsers.countByRoleKey(tenantId, user.role);
    const counts: Record<string, number> = { [user.role]: Math.max(currentCount - 1, 0) };
    if (!(await hasSurvivingAdmin(tenantId, allRoles, this.permissionUsers, counts))) {
      return Result.fail(ROLE_LAST_ADMIN_ON_DELETE);
    }

    await this.users.delete(id);
    return Result.ok();
  }
}
