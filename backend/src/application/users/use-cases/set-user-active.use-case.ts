import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { IPermissionUserPort, PERMISSION_USER_PORT } from '@application/permissions/permission-user.port';
import { IRoleRepository, ROLE_REPOSITORY } from '@application/roles/repositories/role.repository';
import { ROLE_LAST_ADMIN_ON_DELETE } from '@application/roles/domain/role-error-codes';
import { assertPersonWithinReach, hasSurvivingAdmin } from '@application/roles/use-cases/role.use-cases';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { AuditActor, AuditEntity } from '@application/audit-log/domain/enums/audit.enums';
import { RecordActivityUseCase } from '@application/audit-log/use-cases/record-activity.use-case';
import { IUserRepository } from '../repositories/user.repository';
import { UserEntity } from '../domain/entities/user.entity';

export interface SetUserActiveRequest {
  id: string;
  tenantId: string;
  active: boolean;
  /** The acting admin's id — guards against suspending your own account. */
  actingUserId: string;
  /** Who is making the change, for the access-history row. */
  actor?: { id: string; name: string };
}

export const CANNOT_SUSPEND_SELF = 'You cannot suspend your own account';

/**
 * Suspend or reactivate an account.
 *
 * The third offboarding option. A hard delete (`DELETE /users/:id`) leaves
 * every comment and issue the person authored pointing at a user who no longer
 * exists; demoting them to Guest still reads every doc, roadmap, report and
 * issue in the workspace. Suspension keeps their authored history intact and
 * attributed while resolving them to no permissions at all.
 *
 * The mechanism is one field: `PermissionUserAdapter` filters suspended users
 * out of `findRoleKey`, which is already the resolver's fail-closed branch, so
 * every gated route refuses them with no second check anywhere. What is left
 * here is who may be suspended.
 */
@Injectable()
export class SetUserActiveUseCase
  implements IUsecaseExecute<SetUserActiveRequest, Result<UserEntity>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    @Inject(PERMISSION_USER_PORT) private readonly permissionUsers: IPermissionUserPort,
    private readonly resolver: PermissionResolver,
    private readonly activity: RecordActivityUseCase,
  ) {}

  async execute({
    id,
    tenantId,
    active,
    actingUserId,
    actor,
  }: SetUserActiveRequest): Promise<Result<UserEntity>> {
    // Takes effect immediately and needs somebody else to undo, so it is
    // never what the caller meant.
    if (!active && id === actingUserId) {
      return Result.fail(CANNOT_SUSPEND_SELF);
    }

    const user = await this.users.findById(id);
    if (!user || user.tenantId !== tenantId) {
      return Result.fail('User not found');
    }

    if (user.isActive === active) return Result.ok(user);

    // Suspending or reactivating someone stronger than you is out of reach
    // either way: one removes an admin, the other restores one you could never
    // have appointed. Throws `RoleUseCaseError`.
    await assertPersonWithinReach(tenantId, actingUserId, user.role, this.roles, this.resolver);

    // Only suspension can cause a lockout; reactivating adds a holder. Same
    // simulate-then-check shape as `DeleteUserUseCase`: this user's role loses
    // one holder, nobody gains one. The acting admin need not hold
    // `settings.manage` themselves — a custom role can grant `user.manage`
    // without it — so suspending somebody *else* can still remove the
    // tenant's last holder of it.
    if (!active) {
      const allRoles = await this.roles.findByTenant(tenantId);
      const currentCount = await this.permissionUsers.countByRoleKey(tenantId, user.role);
      const counts: Record<string, number> = { [user.role]: Math.max(currentCount - 1, 0) };
      if (!(await hasSurvivingAdmin(tenantId, allRoles, this.permissionUsers, counts))) {
        return Result.fail(ROLE_LAST_ADMIN_ON_DELETE);
      }
    }

    user.setActive(active);
    await this.users.update(user);

    // The cache is process-local with a 30s TTL. Suspension is the one change
    // that has to bind now rather than wait it out.
    this.resolver.invalidateUser(tenantId, id);

    try {
      await this.activity.execute({
        tenantId,
        entity: AuditEntity.USER,
        entityId: id,
        entityRef: user.name,
        actor: { type: AuditActor.USER, id: actor?.id ?? '', name: actor?.name ?? '' },
        changes: [
          { field: 'isActive', oldValue: String(!active), newValue: String(active) },
        ],
      });
    } catch {
      // The use-case above already logs; a lost row must not refuse the change.
    }

    return Result.ok(user);
  }
}
