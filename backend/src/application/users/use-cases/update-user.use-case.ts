import { Inject, Injectable, Optional } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PermissionResolver } from '@core/presentation/permission-resolver.service';
import { IPermissionUserPort, PERMISSION_USER_PORT } from '@core/presentation/permission-user.port';
import { IRoleRepository, ROLE_REPOSITORY } from '@application/roles/repositories/role.repository';
import { ROLE_NOT_FOUND, ROLE_LAST_ADMIN_ON_UPDATE } from '@application/roles/domain/role-error-codes';
import { hasSurvivingAdmin } from '@application/roles/use-cases/role.use-cases';
import { UpdateUserDto } from '../dtos/update-user.dto';
import { UserEntity } from '../domain/entities/user.entity';
import { IUserRepository } from '../repositories/user.repository';

export interface UpdateUserRequest {
  id: string;
  tenantId: string;
  dto: UpdateUserDto;
}

@Injectable()
export class UpdateUserUseCase
  implements IUsecaseExecute<UpdateUserRequest, Result<UserEntity>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    private readonly resolver: PermissionResolver,
    // Optional only for positional back-compat with call sites that predate
    // the R10 (last-admin) check below — the real app always has this bound
    // (it's exported globally by `PermissionModule`), so production DI never
    // leaves it unset; only a direct `new UpdateUserUseCase(...)` with three
    // arguments would.
    @Optional()
    @Inject(PERMISSION_USER_PORT)
    private readonly permissionUsers?: IPermissionUserPort,
  ) {}

  async execute({
    id,
    tenantId,
    dto,
  }: UpdateUserRequest): Promise<Result<UserEntity>> {
    const user = await this.users.findById(id);
    if (!user || user.tenantId !== tenantId) {
      return Result.fail('User not found');
    }

    if (dto.name !== undefined) user.updateName(dto.name);

    // Role keys are tenant-scoped data now, not a fixed five-value enum — the
    // DTO can only check the key's shape, so existence is checked here,
    // scoped to the caller's tenant (never trust a tenantId from the body).
    if (dto.role !== undefined) {
      const role = await this.roles.findByKey(tenantId, dto.role);
      if (!role) return Result.fail(ROLE_NOT_FOUND);

      // R10 (the same invariant `UpdateRoleUseCase`/`DeleteRoleUseCase` apply
      // to a role's *permissions*) also has to hold when a *user* moves off
      // the role that carries `settings.manage` — the sole admin demoting
      // themselves (or another admin) is exactly as much a lockout as
      // stripping the permission from the role would be. Simulate the
      // pending move in memory — the holder counts as they'd read *after*
      // this user leaves `oldKey` and lands on `dto.role` — before asking the
      // shared invariant whether anyone could still reach Settings.
      const oldKey = user.role;
      if (oldKey !== dto.role && this.permissionUsers) {
        const allRoles = await this.roles.findByTenant(tenantId);
        const [oldCount, newCount] = await Promise.all([
          this.permissionUsers.countByRoleKey(tenantId, oldKey),
          this.permissionUsers.countByRoleKey(tenantId, dto.role),
        ]);
        const counts: Record<string, number> = {
          [oldKey]: Math.max(oldCount - 1, 0),
          [dto.role]: newCount + 1,
        };
        if (!(await hasSurvivingAdmin(tenantId, allRoles, this.permissionUsers, counts))) {
          return Result.fail(ROLE_LAST_ADMIN_ON_UPDATE);
        }
      }

      user.updateRole(dto.role);
    }

    await this.users.update(user);

    // A reassigned role must apply before the 30s permission cache TTL, not
    // wait it out.
    if (dto.role !== undefined) {
      this.resolver.invalidateUser(tenantId, id);
    }

    return Result.ok(user);
  }
}
