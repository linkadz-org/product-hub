import { Permission } from '@core/interfaces';
import { RoleEntity } from '@application/roles/domain/entities/role.entity';
import { UserEntity } from '../domain/entities/user.entity';
import { SetUserActiveUseCase } from './set-user-active.use-case';

/**
 * Suspension, and the two ways it can go wrong.
 *
 * It is the third offboarding option, next to a hard delete that orphans
 * everything the person authored and a demotion to Guest that still reads the
 * whole workspace. The mechanism is one field and one adapter filter — see
 * `permission-user.adapter.spec.ts` — so what is left to get right is who may
 * be suspended:
 *
 *  - not the last person who can reach Settings, or the workspace is locked
 *    out of its own permissions with no way back in;
 *  - not yourself, which takes effect immediately and needs someone else to
 *    undo.
 */
function user(overrides: Partial<{ id: string; role: string; isActive: boolean }> = {}) {
  return UserEntity.create(
    {
      tenantId: 't1',
      email: 'a@b.c',
      name: 'Ada',
      passwordHash: 'x',
      role: overrides.role ?? 'admin',
      isActive: overrides.isActive,
    },
    { toString: () => overrides.id ?? 'u1' } as never,
  ).getValue();
}

function role(key: string, permissions: Permission[]) {
  return RoleEntity.create({
    tenantId: 't1',
    key,
    name: key,
    description: '',
    permissions,
    isSystem: false,
    order: 0,
  });
}

describe('SetUserActiveUseCase', () => {
  const ROLES = [
    role('admin', [Permission.SETTINGS_MANAGE]),
    role('guest', []),
  ];

  function harness(opts: { target?: UserEntity; adminHolders?: number } = {}) {
    const target = opts.target ?? user({ id: 'u1', role: 'admin' });
    const saved: UserEntity[] = [];
    const users = {
      findById: jest.fn(async () => target),
      update: jest.fn(async (u: UserEntity) => {
        saved.push(u);
        return u;
      }),
    };
    const roles = {
      findByTenant: jest.fn(async () => ROLES),
      findByKey: jest.fn(async (_t: string, key: string) => ROLES.find((r) => r.key === key) ?? null),
    };
    const permissionUsers = {
      findRoleKey: jest.fn(async () => 'admin'),
      countByRoleKey: jest.fn(async (_t: string, key: string) =>
        key === 'admin' ? (opts.adminHolders ?? 2) : 0,
      ),
      countAllByRoleKey: jest.fn(async (_t: string, key: string) =>
        key === 'admin' ? (opts.adminHolders ?? 2) : 0,
      ),
      reassignRole: jest.fn(async () => undefined),
    };
    // An actor holding every permission; reach has its own spec (user-reach.spec.ts).
    const resolver = {
      invalidateUser: jest.fn(),
      invalidateTenant: jest.fn(),
      permissionsFor: jest.fn(async () => new Set(Object.values(Permission))),
    };
    const activity = { execute: jest.fn(async () => undefined) };
    const subject = new SetUserActiveUseCase(
      users as never,
      roles as never,
      permissionUsers as never,
      resolver as never,
      activity as never,
    );
    return { subject, target, saved, users, resolver, activity };
  }

  const req = (over: Record<string, unknown> = {}) => ({
    id: 'u1',
    tenantId: 't1',
    active: false,
    actingUserId: 'admin-2',
    actor: { id: 'admin-2', name: 'Grace' },
    ...over,
  });

  it('suspends an account', async () => {
    const { subject, saved } = harness();
    const result = await subject.execute(req());
    expect(result.isSuccess).toBe(true);
    expect(saved[0]?.isActive).toBe(false);
  });

  it('reactivates an account', async () => {
    const target = user({ id: 'u1', role: 'admin', isActive: false });
    const { subject, saved } = harness({ target });
    await subject.execute(req({ active: true }));
    expect(saved[0]?.isActive).toBe(true);
  });

  it('refuses to suspend the last person who can reach Settings', async () => {
    const { subject, saved } = harness({ adminHolders: 1 });
    const result = await subject.execute(req());
    expect(result.isFailure).toBe(true);
    expect(saved).toHaveLength(0);
  });

  it('refuses to suspend your own account', async () => {
    const { subject, saved } = harness();
    const result = await subject.execute(req({ actingUserId: 'u1' }));
    expect(result.isFailure).toBe(true);
    expect(result.error).toMatch(/your own/i);
    expect(saved).toHaveLength(0);
  });

  /** Reactivating adds a holder, so it can never cause a lockout. */
  it('does not run the lockout check when reactivating', async () => {
    const target = user({ id: 'u1', role: 'admin', isActive: false });
    const { subject } = harness({ target, adminHolders: 0 });
    await expect(subject.execute(req({ active: true }))).resolves.toMatchObject({
      isSuccess: true,
    });
  });

  it('refuses a user from another tenant as not found', async () => {
    const { subject } = harness();
    const result = await subject.execute(req({ tenantId: 'other' }));
    expect(result.isFailure).toBe(true);
    expect(result.error).toMatch(/not found/i);
  });

  /**
   * The permission cache is process-local with a 30s TTL, so without this a
   * suspended user keeps working for up to 30 more seconds on the instance
   * that already cached them — the one window where suspension has to be
   * immediate.
   */
  it('invalidates the suspended user’s cached permissions at once', async () => {
    const { subject, resolver } = harness();
    await subject.execute(req());
    expect(resolver.invalidateUser).toHaveBeenCalledWith('t1', 'u1');
  });

  it('records who suspended whom', async () => {
    const { subject, activity } = harness();
    await subject.execute(req());
    expect(activity.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 't1',
        entityId: 'u1',
        actor: expect.objectContaining({ id: 'admin-2', name: 'Grace' }),
        changes: [expect.objectContaining({ field: 'isActive', newValue: 'false' })],
      }),
    );
  });

  it('does not fail the suspension when the audit write throws', async () => {
    const { subject, activity } = harness();
    activity.execute.mockRejectedValue(new Error('mongo down'));
    await expect(subject.execute(req())).resolves.toMatchObject({ isSuccess: true });
  });

  it('writes nothing when the account is already in the requested state', async () => {
    const { subject, saved, activity } = harness();
    const result = await subject.execute(req({ active: true }));
    expect(result.isSuccess).toBe(true);
    expect(saved).toHaveLength(0);
    expect(activity.execute).not.toHaveBeenCalled();
  });
});
