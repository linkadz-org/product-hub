import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { UserEntity } from '@application/users/domain/entities/user.entity';
import { AuthController } from './auth.controller';

/**
 * A real MongoDB is not reachable in this environment, so this drives the
 * real `AuthController.me()` handler against a *real* `PermissionResolver`
 * wired to fake `IPermissionUserPort`/`IRoleRepository` ports — same shape as
 * `permission-resolver.service.spec.ts` — rather than mocking
 * `permissionsFor` directly, so these assertions actually exercise
 * resolution and can't pass against a hardcoded list.
 */
describe('AuthController#me — permissions resolved through PermissionResolver', () => {
  const auth = {
    userId: 'u1',
    tenantId: 't1',
    email: 'a@acme.co',
    name: 'A',
    role: 'admin',
  } as any;

  function user(overrides: Partial<UserEntity> = {}): UserEntity {
    return {
      id: { toString: () => 'u1' },
      tenantId: 't1',
      email: 'a@acme.co',
      name: 'A',
      role: 'admin',
      avatarUrl: null,
      lastActiveAt: null,
      createdAt: new Date('2024-01-01'),
      updatedAt: new Date('2024-01-01'),
      ...overrides,
    } as unknown as UserEntity;
  }

  function roleDoc(key: string, permissions: Permission[]) {
    return { key, permissions, has: (p: Permission) => permissions.includes(p) };
  }

  function controllerWith(opts: {
    entity: UserEntity;
    roleKey: string | null;
    role: ReturnType<typeof roleDoc> | null;
  }) {
    const getMeUseCase = { execute: jest.fn().mockResolvedValue({ isFailure: false, getValue: () => opts.entity }) };
    const users = { findRoleKey: jest.fn().mockResolvedValue(opts.roleKey) };
    const roles = { findByKey: jest.fn().mockResolvedValue(opts.role) };
    const resolver = new PermissionResolver(users as any, roles as any);
    const controller = new AuthController(
      { execute: jest.fn() } as any,
      { execute: jest.fn() } as any,
      getMeUseCase as any,
      resolver,
    );
    return controller;
  }

  it('an admin-role caller gets the full permission catalogue', async () => {
    const { ALL_PERMISSIONS } = require('@core/interfaces');
    const controller = controllerWith({
      entity: user({ role: 'admin' }),
      roleKey: 'admin',
      role: roleDoc('admin', ALL_PERMISSIONS),
    });

    const result = await controller.me(auth);

    expect(result.permissions.slice().sort()).toEqual([...ALL_PERMISSIONS].sort());
  });

  it('a lower role gets strictly fewer permissions, with a named one present and one absent', async () => {
    const controller = controllerWith({
      entity: user({ role: 'guest' }),
      roleKey: 'guest',
      role: roleDoc('guest', [Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG]),
    });

    const result = await controller.me(auth);

    expect(result.permissions).toContain(Permission.ISSUE_READ_TASK);
    expect(result.permissions).not.toContain(Permission.ISSUE_DELETE);
    expect(result.permissions.length).toBeLessThan(require('@core/interfaces').ALL_PERMISSIONS.length);
  });

  it('a caller whose role does not resolve gets an empty array (fail-closed), not an error or full set', async () => {
    const controller = controllerWith({
      entity: user({ role: 'ghost-role' }),
      roleKey: 'ghost-role',
      role: null,
    });

    const result = await controller.me(auth);

    expect(result.permissions).toEqual([]);
  });

  it('returns the flat me shape — not a hardcoded list, and not the role name', async () => {
    const controller = controllerWith({
      entity: user({ role: 'tester' }),
      roleKey: 'tester',
      role: roleDoc('tester', [Permission.ISSUE_WRITE]),
    });

    const result = await controller.me(auth);

    expect(result.permissions).toEqual([Permission.ISSUE_WRITE]);
    expect(result.permissions).not.toEqual(['tester']);
    expect(result.id).toBe('u1');
    expect(result.role).toBe('tester');
  });
});
