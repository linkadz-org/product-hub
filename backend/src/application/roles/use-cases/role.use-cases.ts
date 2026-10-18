import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute, Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { IPermissionUserPort, PERMISSION_USER_PORT } from '@application/permissions/permission-user.port';
import {
  ROLE_ERRORS,
  ROLE_IN_USE_MESSAGE,
  ROLE_KEY_TAKEN_MESSAGE,
  roleEscalationMessage,
  personOutOfReachMessage,
  roleOutOfReachMessage,
  ROLE_LAST_ADMIN_ON_DELETE,
  ROLE_LAST_ADMIN_ON_UPDATE,
  ROLE_NOT_FOUND,
  ROLE_REPLACEMENT_NOT_FOUND_MESSAGE,
  ROLE_SELF_REPLACEMENT_MESSAGE,
  ROLE_SYSTEM_LOCKED_MESSAGE,
  RoleUseCaseError,
  toRoleUseCaseError,
} from '../domain/role-error-codes';
import { AuditActor, AuditEntity } from '@application/audit-log/domain/enums/audit.enums';
import { RecordActivityUseCase } from '@application/audit-log/use-cases/record-activity.use-case';
import { RoleEntity } from '../domain/entities/role.entity';
import { IRoleRepository, ROLE_REPOSITORY } from '../repositories/role.repository';
import { CreateRoleDto, DeleteRoleDto, UpdateRoleDto } from '../dtos/role.dtos';
import { RoleResponseDto } from '../dtos/role.response.dto';
import { RoleMapper } from '../mappers/role.mapper';

/**
 * True once at least one role that holds `settings.manage` also has at least
 * one user on it. Shared by `UpdateRoleUseCase` and `DeleteRoleUseCase` (R10)
 * — the caller has already applied whatever pending change it is checking to
 * `roles` (and, for a delete, to `counts` — see below) *in memory*, before
 * this asks whether anyone would still be able to reach Settings afterwards.
 *
 * Deliberately not "is the `admin` role intact": a tenant may have moved
 * `settings.manage` onto a custom role entirely, so the only correct check is
 * over every role's actual permission set, not a hardcoded key. This is also
 * why a single shared function matters: `UpdateRoleUseCase` can edit `admin`
 * itself, and `DeleteRoleUseCase` can remove whatever *other* role is
 * currently the real holder of `settings.manage` — two different mutations
 * that must be judged by the exact same rule or they drift apart.
 *
 * `counts`, when passed, overrides `countByRoleKey` for the keys it contains
 * instead of querying the port — how a delete's caller expresses "this role's
 * holders are moving to that one" without a real write having happened yet.
 */
export async function hasSurvivingAdmin(
  tenantId: string,
  roles: RoleEntity[],
  users: IPermissionUserPort,
  counts: Record<string, number> = {},
): Promise<boolean> {
  const holders = roles.filter((r) => r.has(Permission.SETTINGS_MANAGE));
  if (holders.length === 0) return false;
  const holderCounts = await Promise.all(
    holders.map((r) =>
      Object.prototype.hasOwnProperty.call(counts, r.key)
        ? counts[r.key]
        : users.countByRoleKey(tenantId, r.key),
    ),
  );
  return holderCounts.some((c) => c > 0);
}

@Injectable()
export class ListRolesUseCase
  implements IUsecaseExecute<{ tenantId: string }, RoleResponseDto[]>
{
  constructor(
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    @Inject(PERMISSION_USER_PORT) private readonly users: IPermissionUserPort,
  ) {}

  async execute({ tenantId }: { tenantId: string }): Promise<RoleResponseDto[]> {
    const roles = await this.roles.findByTenant(tenantId);
    // Every holder, suspended ones included: this is the number the Roles
    // screen uses to decide whether deleting a role must move anyone.
    const counts = await Promise.all(roles.map((r) => this.users.countAllByRoleKey(tenantId, r.key)));
    return RoleMapper.toResponseDtoArray(roles, counts);
  }
}

/**
 * Nobody may grant a permission they do not hold themselves.
 *
 * Checked against the caller's **resolved** set, not their token: a role edited
 * a moment ago must bind immediately, and the token's `role` claim says nothing
 * about what that key holds now.
 *
 * Only *added* permissions are checked. Removing one — including from your own
 * role — needs no privilege.
 */
export async function assertNoEscalation(
  tenantId: string,
  actorUserId: string,
  adding: readonly string[],
  resolver: PermissionResolver,
): Promise<void> {
  if (adding.length === 0) return;
  const held = await resolver.permissionsFor(tenantId, actorUserId);
  const refused = adding.filter((p) => !held.has(p as Permission));
  if (refused.length > 0) {
    throw new RoleUseCaseError(ROLE_ERRORS.ESCALATION, roleEscalationMessage(refused));
  }
}

/**
 * You may only change a role that sits within your own reach: every permission
 * it holds, you hold. The grant rule above stops *adding*; this stops the
 * other direction — stripping, renaming or deleting a role stronger than you,
 * which would otherwise let a `settings.manage`-only role hollow out `admin`
 * past the point where anyone could restore it.
 */
export async function assertWithinReach(
  tenantId: string,
  actorUserId: string,
  rolePermissions: readonly string[],
  resolver: PermissionResolver,
): Promise<void> {
  const held = await resolver.permissionsFor(tenantId, actorUserId);
  const missing = rolePermissions.filter((p) => !held.has(p as Permission));
  if (missing.length > 0) {
    throw new RoleUseCaseError(ROLE_ERRORS.OUT_OF_REACH, roleOutOfReachMessage(missing));
  }
}

/**
 * The reach rule, applied to a *person* rather than a role: you may only reset
 * the password of, suspend, reactivate or delete someone whose current role
 * sits within your own permissions.
 *
 * Without it, `user.manage` alone was a key to every account above it — reset
 * an admin's password and sign in as them, or suspend every other admin — no
 * matter how carefully the role holding it had been scoped. A role key that no
 * longer exists holds nothing, so its holder is in anyone's reach.
 */
export async function assertPersonWithinReach(
  tenantId: string,
  actorUserId: string,
  targetRoleKey: string,
  roles: IRoleRepository,
  resolver: PermissionResolver,
): Promise<void> {
  const role = await roles.findByKey(tenantId, targetRoleKey);
  const held = await resolver.permissionsFor(tenantId, actorUserId);
  const missing = (role?.permissions ?? []).filter((p) => !held.has(p as Permission));
  if (missing.length > 0) {
    throw new RoleUseCaseError(ROLE_ERRORS.OUT_OF_REACH, personOutOfReachMessage(missing));
  }
}

/**
 * Append an access-history row. Never allowed to fail the edit it describes:
 * `RecordActivityUseCase` swallows its own storage errors, and this catch
 * covers the rest so a logging fault cannot refuse a legitimate change.
 */
async function recordRoleChange(
  activity: RecordActivityUseCase,
  args: {
    tenantId: string;
    roleKey: string;
    actorUserId: string;
    actorName: string;
    changes: { field: string; oldValue: string; newValue: string }[];
  },
): Promise<void> {
  try {
    await activity.execute({
      tenantId: args.tenantId,
      entity: AuditEntity.ROLE,
      entityId: args.roleKey,
      entityRef: args.roleKey,
      actor: { type: AuditActor.USER, id: args.actorUserId, name: args.actorName },
      changes: args.changes,
    });
  } catch {
    // Deliberately silent — the use-case above already logs.
  }
}

@Injectable()
export class CreateRoleUseCase
  implements
    IUsecaseExecute<
      { tenantId: string; actorUserId: string; actorName: string; dto: CreateRoleDto },
      RoleResponseDto
    >
{
  constructor(
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    private readonly resolver: PermissionResolver,
    private readonly activity: RecordActivityUseCase,
  ) {}

  async execute({
    tenantId,
    actorUserId,
    actorName,
    dto,
  }: {
    tenantId: string;
    actorUserId: string;
    actorName: string;
    dto: CreateRoleDto;
  }): Promise<RoleResponseDto> {
    const existing = await this.roles.findByTenant(tenantId);
    if (existing.some((r) => r.key === dto.key)) {
      throw new RoleUseCaseError(ROLE_ERRORS.KEY_TAKEN, ROLE_KEY_TAKEN_MESSAGE);
    }

    let role: RoleEntity;
    try {
      role = RoleEntity.create({
        tenantId,
        key: dto.key,
        name: dto.name,
        description: dto.description ?? '',
        permissions: dto.permissions ?? [],
        isSystem: false,
        order: existing.length,
      });
    } catch (error) {
      throw toRoleUseCaseError(error);
    }

    // After the entity has validated the names: a permission that does not
    // exist is a typo (UNKNOWN_PERMISSION), not an attempt to escalate, and
    // reporting it as the latter would send the reader looking for a
    // permissions problem they do not have.
    await assertNoEscalation(tenantId, actorUserId, role.permissions, this.resolver);

    await this.roles.save(role);
    this.resolver.invalidateTenant(tenantId);
    await recordRoleChange(this.activity, {
      tenantId,
      roleKey: role.key,
      actorUserId,
      actorName,
      changes: [
        { field: 'created', oldValue: '', newValue: role.name },
        ...(role.permissions.length
          ? [{ field: 'permissions', oldValue: '', newValue: role.permissions.join(', ') }]
          : []),
      ],
    });
    return RoleMapper.toResponseDto(role, 0);
  }
}

@Injectable()
export class UpdateRoleUseCase
  implements
    IUsecaseExecute<
      {
        tenantId: string;
        actorUserId: string;
        actorName: string;
        key: string;
        dto: UpdateRoleDto;
      },
      RoleResponseDto
    >
{
  constructor(
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    @Inject(PERMISSION_USER_PORT) private readonly users: IPermissionUserPort,
    private readonly resolver: PermissionResolver,
    private readonly activity: RecordActivityUseCase,
  ) {}

  async execute({
    tenantId,
    actorUserId,
    actorName,
    key,
    dto,
  }: {
    tenantId: string;
    actorUserId: string;
    actorName: string;
    key: string;
    dto: UpdateRoleDto;
  }): Promise<RoleResponseDto> {
    const roles = await this.roles.findByTenant(tenantId);
    const role = roles.find((r) => r.key === key);
    if (!role) throw new RoleUseCaseError(ROLE_ERRORS.NOT_FOUND, ROLE_NOT_FOUND);

    // Captured before the mutation below, so the escalation check sees what is
    // being *added* rather than everything the role ends up with. Without this
    // an edit that only renames a role would be refused for the permissions it
    // already had.
    await assertWithinReach(tenantId, actorUserId, role.permissions, this.resolver);

    const before = new Set<string>(role.permissions);
    const beforeName = role.name;
    const beforePermissions = role.permissions.join(', ');

    // Applied in memory to the loaded entity — `roles` (and so `role`) now
    // reflects the pending change, which is exactly what the invariant below
    // needs to check *before* anything is persisted.
    try {
      if (dto.name !== undefined || dto.description !== undefined) {
        role.rename(dto.name ?? role.name, dto.description ?? role.description);
      }
      if (dto.permissions !== undefined) {
        role.setPermissions(dto.permissions);
      }
    } catch (error) {
      throw toRoleUseCaseError(error);
    }

    await assertNoEscalation(
      tenantId,
      actorUserId,
      role.permissions.filter((p) => !before.has(p)),
      this.resolver,
    );

    if (!(await hasSurvivingAdmin(tenantId, roles, this.users))) {
      throw new RoleUseCaseError(ROLE_ERRORS.LAST_ADMIN, ROLE_LAST_ADMIN_ON_UPDATE);
    }

    await this.roles.save(role);
    this.resolver.invalidateTenant(tenantId);

    const changes: { field: string; oldValue: string; newValue: string }[] = [];
    if (role.name !== beforeName) {
      changes.push({ field: 'name', oldValue: beforeName, newValue: role.name });
    }
    const afterPermissions = role.permissions.join(', ');
    if (afterPermissions !== beforePermissions) {
      changes.push({
        field: 'permissions',
        oldValue: beforePermissions,
        newValue: afterPermissions,
      });
    }
    await recordRoleChange(this.activity, {
      tenantId,
      roleKey: role.key,
      actorUserId,
      actorName,
      changes,
    });

    const userCount = await this.users.countByRoleKey(tenantId, role.key);
    return RoleMapper.toResponseDto(role, userCount);
  }
}

@Injectable()
export class DeleteRoleUseCase
  implements
    IUsecaseExecute<
      {
        tenantId: string;
        actorUserId: string;
        actorName: string;
        key: string;
        dto?: DeleteRoleDto;
      },
      void
    >
{
  constructor(
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    @Inject(PERMISSION_USER_PORT) private readonly users: IPermissionUserPort,
    private readonly resolver: PermissionResolver,
    private readonly activity: RecordActivityUseCase,
  ) {}

  async execute({
    tenantId,
    actorUserId,
    actorName,
    key,
    dto,
  }: {
    tenantId: string;
    actorUserId: string;
    actorName: string;
    key: string;
    dto?: DeleteRoleDto;
  }): Promise<void> {
    const roles = await this.roles.findByTenant(tenantId);
    const role = roles.find((r) => r.key === key);
    if (!role) throw new RoleUseCaseError(ROLE_ERRORS.NOT_FOUND, ROLE_NOT_FOUND);
    if (role.isSystem) {
      throw new RoleUseCaseError(ROLE_ERRORS.SYSTEM_LOCKED, ROLE_SYSTEM_LOCKED_MESSAGE);
    }

    await assertWithinReach(tenantId, actorUserId, role.permissions, this.resolver);

    // Every holder decides whether members must move — a suspended one too,
    // or reactivating them later would land them on a key that no longer
    // exists. Only *active* holders matter to the last-admin check below.
    const allHolderCount = await this.users.countAllByRoleKey(tenantId, key);
    const holderCount = await this.users.countByRoleKey(tenantId, key);
    let replacementKey: string | undefined;
    if (allHolderCount > 0) {
      replacementKey = dto?.replacementRoleKey;
      if (!replacementKey) throw new RoleUseCaseError(ROLE_ERRORS.IN_USE, ROLE_IN_USE_MESSAGE);
      // A role reassigned onto itself would delete the only place its
      // holders could land, leaving them pointing at a key that no longer
      // exists — reject before the (otherwise successful) lookup below.
      if (replacementKey === key) {
        throw new RoleUseCaseError(ROLE_ERRORS.SELF_REPLACEMENT, ROLE_SELF_REPLACEMENT_MESSAGE);
      }

      const replacement = roles.find((r) => r.key === replacementKey);
      if (!replacement) {
        throw new RoleUseCaseError(ROLE_ERRORS.REPLACEMENT_NOT_FOUND, ROLE_REPLACEMENT_NOT_FOUND_MESSAGE);
      }
      // Moving members onto a role is granting them what it holds.
      await assertNoEscalation(tenantId, actorUserId, replacement.permissions, this.resolver);
    }

    // R10: deleting a role can strip `settings.manage` from the tenant just
    // as surely as editing one can — e.g. a custom role holds it, an admin
    // strips it from `admin` (fine, `owner` still holds it), then deletes
    // `owner` and reassigns its holders elsewhere. Simulate the delete in
    // memory the same way `UpdateRoleUseCase` simulates an edit: drop the
    // deleted role from the list, and fold its holder count into the
    // replacement's (holders move there, nowhere else), before asking the
    // same shared invariant whether anyone could still reach Settings.
    const rolesAfterDelete = roles.filter((r) => r.key !== key);
    const countOverrides: Record<string, number> = {};
    if (replacementKey) {
      const replacementCount = await this.users.countByRoleKey(tenantId, replacementKey);
      countOverrides[replacementKey] = replacementCount + holderCount;
    }
    if (!(await hasSurvivingAdmin(tenantId, rolesAfterDelete, this.users, countOverrides))) {
      throw new RoleUseCaseError(ROLE_ERRORS.LAST_ADMIN, ROLE_LAST_ADMIN_ON_DELETE);
    }

    if (allHolderCount > 0) {
      await this.users.reassignRole(tenantId, key, replacementKey!);
    }

    await this.roles.delete(tenantId, key);
    this.resolver.invalidateTenant(tenantId);
    await recordRoleChange(this.activity, {
      tenantId,
      roleKey: key,
      actorUserId,
      actorName,
      // Where its members went is the part a reader needs: deleting a role
      // moves people, and the row has to say where to.
      changes: [{ field: 'deleted', oldValue: role.name, newValue: replacementKey ?? '' }],
    });
  }
}
