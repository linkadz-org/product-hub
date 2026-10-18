import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PasswordService } from '@module-shared/services/password.service';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { IRoleRepository, ROLE_REPOSITORY } from '@application/roles/repositories/role.repository';
import { assertPersonWithinReach } from '@application/roles/use-cases/role.use-cases';
import { ResetPasswordDto } from '../dtos/reset-password.dto';
import { IUserRepository } from '../repositories/user.repository';

export interface ResetUserPasswordRequest {
  /** The user whose password is being reset. */
  id: string;
  /** The acting admin's tenant — a reset can never cross workspaces. */
  tenantId: string;
  dto: ResetPasswordDto;
  /** Who is resetting it — they must out-rank the account (see below). */
  actorUserId: string;
}

/**
 * Admin resets another user's password. Same shape as {@link ChangePasswordUseCase}
 * minus the `currentPassword` comparison — the admin isn't proving they know the
 * old password. Tenant-scoped exactly like {@link UpdateUserUseCase}, and
 * reach-scoped: `@Requires(USER_MANAGE)` alone let any holder of it reset an
 * admin's password and sign in as them. Now the target's role must sit within
 * the caller's permissions (`assertPersonWithinReach`, throws
 * `RoleUseCaseError`).
 */
@Injectable()
export class ResetUserPasswordUseCase
  implements IUsecaseExecute<ResetUserPasswordRequest, Result<void>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    private readonly password: PasswordService,
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    private readonly resolver: PermissionResolver,
  ) {}

  async execute({
    id,
    tenantId,
    dto,
    actorUserId,
  }: ResetUserPasswordRequest): Promise<Result<void>> {
    const user = await this.users.findById(id);
    if (!user || user.tenantId !== tenantId) {
      return Result.fail('User not found');
    }
    await assertPersonWithinReach(tenantId, actorUserId, user.role, this.roles, this.resolver);

    const newHash = await this.password.hash(dto.newPassword);
    user.changePassword(newHash);
    await this.users.update(user);
    return Result.ok();
  }
}
