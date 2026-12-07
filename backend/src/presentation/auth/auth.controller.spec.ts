import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { UserEntity } from '@application/users/domain/entities/user.entity';
import { FILE_SESSION_COOKIE } from '@application/auth/file-session';
import { AuthController } from './auth.controller';

const TOKEN = `h.${Buffer.from(JSON.stringify({ exp: 2_000_000_000 })).toString('base64url')}.s`;

/** A request as it arrives at the API, bearer token and all. */
const bearerReq = () => ({
  headers: { host: 'localhost:3000', authorization: `Bearer ${TOKEN}` },
  protocol: 'http',
  originalUrl: '/v1/auth/me',
});

/** Records what the handler did to the response. */
const fakeRes = () => {
  const res = {
    set: [] as { name: string; value: string; options: Record<string, unknown> }[],
    cleared: [] as { name: string; options: Record<string, unknown> }[],
    cookie(name: string, value: string, options: Record<string, unknown>) {
      res.set.push({ name, value, options });
    },
    clearCookie(name: string, options: Record<string, unknown>) {
      res.cleared.push({ name, options });
    },
  };
  return res;
};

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

  function roleDoc(key: string, permissions: Permission[], name = key) {
    return { key, name, permissions, has: (p: Permission) => permissions.includes(p) };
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

    const result = await controller.me(auth, bearerReq(), fakeRes() as any);

    expect(result.permissions.slice().sort()).toEqual([...ALL_PERMISSIONS].sort());
  });

  it('a lower role gets strictly fewer permissions, with a named one present and one absent', async () => {
    const controller = controllerWith({
      entity: user({ role: 'guest' }),
      roleKey: 'guest',
      role: roleDoc('guest', [Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG]),
    });

    const result = await controller.me(auth, bearerReq(), fakeRes() as any);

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

    const result = await controller.me(auth, bearerReq(), fakeRes() as any);

    expect(result.permissions).toEqual([]);
  });

  it('returns the flat me shape — not a hardcoded list, and not the role name', async () => {
    const controller = controllerWith({
      entity: user({ role: 'tester' }),
      roleKey: 'tester',
      role: roleDoc('tester', [Permission.ISSUE_WRITE]),
    });

    const result = await controller.me(auth, bearerReq(), fakeRes() as any);

    expect(result.permissions).toEqual([Permission.ISSUE_WRITE]);
    expect(result.permissions).not.toEqual(['tester']);
    expect(result.id).toBe('u1');
    expect(result.role).toBe('tester');
  });

  // QA 2026-10-14: the sidebar showed `task-only` — a role key — where the
  // person expects the role's name; and an account left on a deleted role saw
  // an ordinary-looking empty home with no hint why nothing worked.
  it('names the caller’s role, not just its key', async () => {
    const controller = controllerWith({
      entity: user({ role: 'task-only' }),
      roleKey: 'task-only',
      role: roleDoc('task-only', [Permission.ISSUE_READ_TASK], 'Task Only'),
    });

    const result = await controller.me(auth, bearerReq(), fakeRes() as any);

    expect(result.roleName).toBe('Task Only');
  });

  it('reports a null role name when the caller’s role no longer exists', async () => {
    const controller = controllerWith({
      entity: user({ role: 'contractor' }),
      roleKey: 'contractor',
      role: null,
    });

    const result = await controller.me(auth, bearerReq(), fakeRes() as any);

    expect(result.roleName).toBeNull();
  });
});

/**
 * An `<img>` can't send the bearer header, so the token also rides as an
 * HttpOnly cookie scoped to `/v1/files`. Every way into a session sets it, and
 * logging out clears it — otherwise the browser keeps reading files after the
 * person has signed out.
 */
describe('AuthController — the file session cookie', () => {
  const user = {
    id: { toString: () => 'u1' },
    tenantId: 't1',
    email: 'a@acme.co',
    name: 'A',
    role: 'admin',
    avatarUrl: null,
    lastActiveAt: null,
    createdAt: new Date('2024-01-01'),
    updatedAt: new Date('2024-01-01'),
  } as unknown as UserEntity;
  const ok = (value: unknown) => ({ execute: jest.fn().mockResolvedValue({ isFailure: false, getValue: () => value }) });
  const resolver = new PermissionResolver(
    { findRoleKey: async () => 'admin' } as any,
    { findByKey: async () => ({ key: 'admin', name: 'Admin', permissions: [] }) } as any,
  );
  const controller = new AuthController(
    ok({ token: TOKEN, user }) as any,
    ok({ token: TOKEN, user }) as any,
    ok(user) as any,
    resolver,
  );
  const req = { headers: { host: 'localhost:3000' }, protocol: 'http', originalUrl: '/v1/auth/login' };

  it('login sets it, scoped to the file route, with the token it returns', async () => {
    const res = fakeRes();
    await controller.login({ email: 'a@acme.co', password: 'x' } as any, req, res as any);
    expect(res.set).toEqual([
      expect.objectContaining({
        name: FILE_SESSION_COOKIE,
        value: TOKEN,
        options: expect.objectContaining({ httpOnly: true, path: '/v1/files', sameSite: 'lax' }),
      }),
    ]);
  });

  it('register sets it too', async () => {
    const res = fakeRes();
    await controller.register({} as any, req, res as any);
    expect(res.set[0]?.name).toBe(FILE_SESSION_COOKIE);
  });

  it('me refreshes it from the bearer token, so a session from before this release gets one', async () => {
    const res = fakeRes();
    await controller.me({ userId: 'u1', tenantId: 't1' } as any, bearerReq(), res as any);
    expect(res.set[0]).toEqual(expect.objectContaining({ name: FILE_SESSION_COOKIE, value: TOKEN }));
  });

  it('logout clears it on the same path', () => {
    const res = fakeRes();
    controller.logout(req, res as any);
    expect(res.cleared).toEqual([
      { name: FILE_SESSION_COOKIE, options: expect.objectContaining({ path: '/v1/files' }) },
    ]);
  });
});

