import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { AuditActor, AuditEntity } from '@application/audit-log/domain/enums/audit.enums';
import { RecordActivityUseCase } from '@application/audit-log/use-cases/record-activity.use-case';
import { IPermissionUserPort, PERMISSION_USER_PORT } from '@application/permissions/permission-user.port';
import { IRoleRepository, ROLE_REPOSITORY } from '@application/roles/repositories/role.repository';
import {
  ROLE_ERRORS,
  ROLE_LAST_ADMIN_ON_UPDATE,
  ROLE_NOT_FOUND,
  ROLE_SELF_CHANGE_MESSAGE,
  RoleUseCaseError,
} from '@application/roles/domain/role-error-codes';
import {
  assertNoEscalation,
  assertWithinReach,
  hasSurvivingAdmin,
} from '@application/roles/use-cases/role.use-cases';
import { UpdateUserDto } from '../dtos/update-user.dto';
import { UserEntity } from '../domain/entities/user.entity';
import { IUserRepository } from '../repositories/user.repository';

export interface UpdateUserRequest {
  id: string;
  tenantId: string;
  dto: UpdateUserDto;
  /** Who is making the change, for the access-history row. */
  actor?: { id: string; name: string };
}

@Injectable()
export class UpdateUserUseCase
  implements IUsecaseExecute<UpdateUserRequest, Result<UserEntity>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    private readonly resolver: PermissionResolver,
    // Required, not optional: this backs the R10 (last-admin) invariant below,
    // which must run unconditionally on every role change. `PermissionModule`
    // is `@Global()` and exports this token, so production DI always has it
    // bound — the same token is injected required into `DeleteUserUseCase` in
    // this same module's provider list, and Nest's eager instantiation would
    // already fail the app at boot if it weren't. Any manual construction of
    // this use case (tests included) must supply it too.
    @Inject(PERMISSION_USER_PORT)
    private readonly permissionUsers: IPermissionUserPort,
    private readonly activity: RecordActivityUseCase,
  ) {}

  async execute({
    id,
    tenantId,
    dto,
    actor,
  }: UpdateUserRequest): Promise<Result<UserEntity>> {
    const user = await this.users.findById(id);
    if (!user || user.tenantId !== tenantId) {
      return Result.fail('User not found');
    }

    if (dto.name !== undefined) user.updateName(dto.name);

    // Role keys are tenant-scoped data now, not a fixed five-value enum — the
    // DTO can only check the key's shape, so existence is checked here,
    // scoped to the caller's tenant (never trust a tenantId from the body).
    const roleBefore = user.role;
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
      // The People page locks your own role; the API has to as well. With a
      // second admin present the last-admin check below would let an admin
      // demote themselves by accident, and nobody means to.
      if (oldKey !== dto.role && actor?.id === id) {
        throw new RoleUseCaseError(ROLE_ERRORS.SELF_CHANGE, ROLE_SELF_CHANGE_MESSAGE);
      }
      if (oldKey !== dto.role && actor) {
        // Moving someone is changing their access in both directions: off a
        // role you must be able to reach, onto one you could have granted.
        // A role key that no longer exists holds nothing, so it is in reach.
        const current = await this.roles.findByKey(tenantId, oldKey);
        await assertWithinReach(tenantId, actor.id, current?.permissions ?? [], this.resolver);
        await assertNoEscalation(tenantId, actor.id, role.permissions, this.resolver);
      }
      if (oldKey !== dto.role) {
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

    // Who moved whom, and from which role to which. Recorded only on a real
    // change, and never allowed to fail the update: a lost history row is bad,
    // refusing a legitimate role change because the log is down is worse.
    if (user.role !== roleBefore) {
      try {
        await this.activity.execute({
          tenantId,
          entity: AuditEntity.USER,
          entityId: id,
          entityRef: user.name,
          actor: {
            type: AuditActor.USER,
            id: actor?.id ?? '',
            name: actor?.name ?? '',
          },
          changes: [{ field: 'role', oldValue: roleBefore, newValue: user.role }],
        });
      } catch {
        // The use-case above already logs.
      }
    }

    return Result.ok(user);
  }
}
