import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@core/presentation/permission-resolver.service';
import { IPermissionUserPort } from '@core/presentation/permission-user.port';
import { UniqueEntityID } from '@core/domain';
import { RoleEntity } from '@application/roles/domain/entities/role.entity';
import { IRoleRepository } from '@application/roles/repositories/role.repository';
import { ROLE_LAST_ADMIN_ON_UPDATE } from '@application/roles/domain/role-error-codes';
import { UpdateUserUseCase } from './update-user.use-case';
import { IUserRepository } from '../repositories/user.repository';
import { UserEntity } from '../domain/entities/user.entity';

/**
 * FIX 4 (adversarial pre-merge review): `hasSurvivingAdmin` already guards
 * role *mutations* (`UpdateRoleUseCase`/`DeleteRoleUseCase`) but not user
 * mutations — the sole admin could demote themselves via `PATCH /v1/users/:id`
 * and permanently lock the tenant out of Settings. This is a new spec file
 * (rather than an addition to `user-custom-role.spec.ts`) because that file's
 * roles fixture deliberately grants no permissions at all and constructs
 * `UpdateUserUseCase` with three positional arguments — adding the new
 * `permissionUsers` dependency needed to exercise this invariant belongs in
 * its own realistic fixture instead of disturbing that file.
 */
function adminRole(tenantId: string, key = 'admin'): RoleEntity {
  return RoleEntity.create({
    tenantId,
    key,
    name: key,
    description: '',
    permissions: [Permission.SETTINGS_MANAGE],
    isSystem: true,
    order: 0,
  });
}

function plainRole(tenantId: string, key: string): RoleEntity {
  return RoleEntity.create({
    tenantId,
    key,
    name: key,
    description: '',
    permissions: [],
    isSystem: false,
    order: 1,
  });
}

function roleRepo(roles: RoleEntity[]): jest.Mocked<IRoleRepository> {
  return {
    findByTenant: jest.fn(async (tenantId: string) => roles.filter((r) => r.tenantId === tenantId)),
    findByKey: jest.fn(async (tenantId: string, key: string) =>
      roles.find((r) => r.tenantId === tenantId && r.key === key) ?? null,
    ),
    save: jest.fn(),
    delete: jest.fn(),
  } as unknown as jest.Mocked<IRoleRepository>;
}

function permissionUsersPort(counts: Record<string, number>): jest.Mocked<IPermissionUserPort> {
  return {
    findRoleKey: jest.fn(),
    countByRoleKey: jest.fn(async (_tenantId: string, key: string) => counts[key] ?? 0),
    reassignRole: jest.fn(),
  };
}

function userRepo(entity: UserEntity): jest.Mocked<IUserRepository> {
  return {
    findById: jest.fn(async (id: string) => (id === entity.id.toString() ? entity : null)),
    update: jest.fn(async () => undefined),
  } as unknown as jest.Mocked<IUserRepository>;
}

function resolverStub(): jest.Mocked<PermissionResolver> {
  return { invalidateUser: jest.fn(), invalidateTenant: jest.fn() } as unknown as jest.Mocked<PermissionResolver>;
}

describe('UpdateUserUseCase — last-admin invariant', () => {
  it('rejects demoting the sole admin off the only settings.manage-holding role', async () => {
    const roles = [adminRole('t1'), plainRole('t1', 'developer')];
    const user = UserEntity.create(
      { tenantId: 't1', email: 'a@b.co', name: 'A', passwordHash: 'x', role: 'admin' },
      new UniqueEntityID('u1'),
    ).getValue();

    const useCase = new UpdateUserUseCase(
      userRepo(user),
      roleRepo(roles),
      resolverStub(),
      permissionUsersPort({ admin: 1, developer: 0 }),
    );

    const result = await useCase.execute({ id: 'u1', tenantId: 't1', dto: { role: 'developer' } });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBe(ROLE_LAST_ADMIN_ON_UPDATE);
  });

  it('allows demoting an admin when another admin remains', async () => {
    const roles = [adminRole('t1'), plainRole('t1', 'developer')];
    const user = UserEntity.create(
      { tenantId: 't1', email: 'a@b.co', name: 'A', passwordHash: 'x', role: 'admin' },
      new UniqueEntityID('u1'),
    ).getValue();

    const useCase = new UpdateUserUseCase(
      userRepo(user),
      roleRepo(roles),
      resolverStub(),
      // A second admin (not the one being demoted) already holds the role.
      permissionUsersPort({ admin: 2, developer: 0 }),
    );

    const result = await useCase.execute({ id: 'u1', tenantId: 't1', dto: { role: 'developer' } });

    expect(result.isFailure).toBe(false);
  });

  it('allows the change when the user is not currently the last settings.manage holder', async () => {
    const roles = [adminRole('t1'), adminRole('t1', 'owner'), plainRole('t1', 'developer')];
    const user = UserEntity.create(
      { tenantId: 't1', email: 'a@b.co', name: 'A', passwordHash: 'x', role: 'admin' },
      new UniqueEntityID('u1'),
    ).getValue();

    const useCase = new UpdateUserUseCase(
      userRepo(user),
      roleRepo(roles),
      resolverStub(),
      permissionUsersPort({ admin: 1, owner: 1, developer: 0 }),
    );

    const result = await useCase.execute({ id: 'u1', tenantId: 't1', dto: { role: 'developer' } });

    expect(result.isFailure).toBe(false);
  });

  it('skips the check entirely when the port is not supplied (back-compat construction)', async () => {
    const roles = [adminRole('t1'), plainRole('t1', 'developer')];
    const user = UserEntity.create(
      { tenantId: 't1', email: 'a@b.co', name: 'A', passwordHash: 'x', role: 'admin' },
      new UniqueEntityID('u1'),
    ).getValue();

    // Exactly the 3-argument construction the pre-existing spec file uses.
    const useCase = new UpdateUserUseCase(userRepo(user), roleRepo(roles), resolverStub());

    const result = await useCase.execute({ id: 'u1', tenantId: 't1', dto: { role: 'developer' } });

    expect(result.isFailure).toBe(false);
  });
});
