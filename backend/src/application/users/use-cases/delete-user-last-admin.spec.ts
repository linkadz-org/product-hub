import { Permission } from '@core/interfaces';
import { UniqueEntityID } from '@core/domain';
import { RoleEntity } from '@application/roles/domain/entities/role.entity';
import { IRoleRepository } from '@application/roles/repositories/role.repository';
import { IPermissionUserPort } from '@application/permissions/permission-user.port';
import { ROLE_LAST_ADMIN_ON_DELETE } from '@application/roles/domain/role-error-codes';
import { DeleteUserUseCase } from './delete-user.use-case';
import { IUserRepository } from '../repositories/user.repository';
import { UserEntity } from '../domain/entities/user.entity';

/** FIX 4: the delete-user path can orphan the tenant's last settings.manage
 *  holder the same way an update can, when the acting user's own role isn't
 *  the one carrying that permission (a custom "user manager" role holding
 *  only USER_MANAGE, say). */
function adminRole(tenantId: string, key = 'admin'): RoleEntity {
  return RoleEntity.create({
    tenantId, key, name: key, description: '',
    permissions: [Permission.SETTINGS_MANAGE], isSystem: true, order: 0,
  });
}

function roleRepo(roles: RoleEntity[]): jest.Mocked<IRoleRepository> {
  return {
    findByTenant: jest.fn(async (tenantId: string) => roles.filter((r) => r.tenantId === tenantId)),
    findByKey: jest.fn(async (_t: string, key: string) => roles.find((r) => r.key === key) ?? null),
    save: jest.fn(),
    delete: jest.fn(),
  } as unknown as jest.Mocked<IRoleRepository>;
}

function permissionUsersPort(counts: Record<string, number>): jest.Mocked<IPermissionUserPort> {
  return {
    findRoleKey: jest.fn(),
    countByRoleKey: jest.fn(async (_tenantId: string, key: string) => counts[key] ?? 0),
    countAllByRoleKey: jest.fn(async (_tenantId: string, key: string) => counts[key] ?? 0),
    reassignRole: jest.fn(),
  };
}

/** An actor holding every permission; reach has its own spec (user-reach.spec.ts). */
const allPermissions = { permissionsFor: jest.fn(async () => new Set(Object.values(Permission))) } as never;

function userRepo(entity: UserEntity): jest.Mocked<IUserRepository> {
  return {
    findById: jest.fn(async (id: string) => (id === entity.id.toString() ? entity : null)),
    delete: jest.fn(async () => undefined),
  } as unknown as jest.Mocked<IUserRepository>;
}

describe('DeleteUserUseCase — last-admin invariant', () => {
  it('rejects deleting the sole holder of the settings.manage role', async () => {
    const target = UserEntity.create(
      { tenantId: 't1', email: 'a@b.co', name: 'A', passwordHash: 'x', role: 'admin' },
      new UniqueEntityID('u-target'),
    ).getValue();

    const useCase = new DeleteUserUseCase(
      userRepo(target),
      roleRepo([adminRole('t1')]),
      permissionUsersPort({ admin: 1 }),
      allPermissions,
    );

    const result = await useCase.execute({ id: 'u-target', tenantId: 't1', actingUserId: 'u-actor' });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBe(ROLE_LAST_ADMIN_ON_DELETE);
  });

  it('allows deleting an admin when another admin remains', async () => {
    const target = UserEntity.create(
      { tenantId: 't1', email: 'a@b.co', name: 'A', passwordHash: 'x', role: 'admin' },
      new UniqueEntityID('u-target'),
    ).getValue();

    const useCase = new DeleteUserUseCase(
      userRepo(target),
      roleRepo([adminRole('t1')]),
      permissionUsersPort({ admin: 2 }),
      allPermissions,
    );

    const result = await useCase.execute({ id: 'u-target', tenantId: 't1', actingUserId: 'u-actor' });

    expect(result.isFailure).toBe(false);
  });

  it('still blocks self-deletion before the invariant check even runs', async () => {
    const target = UserEntity.create(
      { tenantId: 't1', email: 'a@b.co', name: 'A', passwordHash: 'x', role: 'admin' },
      new UniqueEntityID('u1'),
    ).getValue();
    const roles = roleRepo([adminRole('t1')]);

    const useCase = new DeleteUserUseCase(userRepo(target), roles, permissionUsersPort({ admin: 1 }), allPermissions);

    const result = await useCase.execute({ id: 'u1', tenantId: 't1', actingUserId: 'u1' });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBe('You cannot delete your own account');
    expect(roles.findByTenant).not.toHaveBeenCalled();
  });
});
