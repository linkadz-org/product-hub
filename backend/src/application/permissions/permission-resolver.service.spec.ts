import { Permission } from '@core/interfaces';
import { PermissionResolver, PERMISSION_CACHE_TTL_MS } from './permission-resolver.service';

const roleDoc = (key: string, permissions: Permission[]) =>
  ({ key, permissions, has: (p: Permission) => permissions.includes(p) });

describe('PermissionResolver', () => {
  let users: any, roles: any, resolver: PermissionResolver;

  beforeEach(() => {
    jest.useFakeTimers();
    users = { findRoleKey: jest.fn(async () => 'tester') };
    roles = {
      findByKey: jest.fn(async () =>
        roleDoc('tester', [Permission.ISSUE_WRITE])),
    };
    resolver = new PermissionResolver(users, roles);
  });
  afterEach(() => jest.useRealTimers());

  it('resolves the role key from the database, not a token', async () => {
    await resolver.permissionsFor('t1', 'u1');
    expect(users.findRoleKey).toHaveBeenCalledWith('t1', 'u1');
  });

  it('answers can() from the resolved set', async () => {
    expect(await resolver.can('t1', 'u1', Permission.ISSUE_WRITE)).toBe(true);
    expect(await resolver.can('t1', 'u1', Permission.SETTINGS_MANAGE)).toBe(false);
  });

  it('caches — a second call inside the TTL does not hit the repositories', async () => {
    await resolver.permissionsFor('t1', 'u1');
    roles.findByKey.mockClear();
    await resolver.permissionsFor('t1', 'u1');
    expect(roles.findByKey).not.toHaveBeenCalled();
  });

  it('re-reads after the TTL expires', async () => {
    await resolver.permissionsFor('t1', 'u1');
    roles.findByKey.mockClear();
    jest.advanceTimersByTime(PERMISSION_CACHE_TTL_MS + 1);
    await resolver.permissionsFor('t1', 'u1');
    expect(roles.findByKey).toHaveBeenCalled();
  });

  it('invalidateUser forces a re-read', async () => {
    await resolver.permissionsFor('t1', 'u1');
    roles.findByKey.mockClear();
    resolver.invalidateUser('t1', 'u1');
    await resolver.permissionsFor('t1', 'u1');
    expect(roles.findByKey).toHaveBeenCalled();
  });

  it('invalidateTenant drops every user of that tenant only', async () => {
    await resolver.permissionsFor('t1', 'u1');
    await resolver.permissionsFor('t2', 'u2');
    roles.findByKey.mockClear();
    resolver.invalidateTenant('t1');
    await resolver.permissionsFor('t2', 'u2');
    expect(roles.findByKey).not.toHaveBeenCalled();
    await resolver.permissionsFor('t1', 'u1');
    expect(roles.findByKey).toHaveBeenCalledTimes(1);
  });

  it('fails closed when the role key has no matching role document', async () => {
    roles.findByKey.mockResolvedValue(null);
    const set = await resolver.permissionsFor('t1', 'u1');
    expect(set.size).toBe(0);
    expect(await resolver.can('t1', 'u1', Permission.ISSUE_WRITE)).toBe(false);
  });

  it('fails closed when the user no longer exists', async () => {
    users.findRoleKey.mockResolvedValue(null);
    expect((await resolver.permissionsFor('t1', 'u1')).size).toBe(0);
  });

  it('accepts a scope argument and ignores it for now', async () => {
    expect(await resolver.can('t1', 'u1', Permission.ISSUE_WRITE, 'team:x')).toBe(true);
  });

  it('fails closed when the user lookup throws', async () => {
    users.findRoleKey.mockRejectedValue(new Error('db down'));
    const set = await resolver.permissionsFor('t1', 'u1');
    expect(set.size).toBe(0);
  });

  it('fails closed when the role repository throws', async () => {
    roles.findByKey.mockRejectedValue(new Error('malformed role document'));
    const set = await resolver.permissionsFor('t1', 'u1');
    expect(set.size).toBe(0);
  });

  it('fails closed when tenantId is missing', async () => {
    const set = await resolver.permissionsFor('', 'u1');
    expect(set.size).toBe(0);
    expect(users.findRoleKey).not.toHaveBeenCalled();
  });

  it('fails closed when userId is missing', async () => {
    const set = await resolver.permissionsFor('t1', '');
    expect(set.size).toBe(0);
    expect(users.findRoleKey).not.toHaveBeenCalled();
  });

  it('returns a fresh empty set on every fail-closed path, not a shared instance', async () => {
    const a = await resolver.permissionsFor('', 'u1');
    const b = await resolver.permissionsFor('t1', '');
    expect(a).not.toBe(b);
    expect(a.size).toBe(0);
    expect(b.size).toBe(0);
  });

  it('mutating a returned fail-closed set does not affect a subsequent resolution', async () => {
    const a = await resolver.permissionsFor('', 'u1');
    a.add(Permission.ISSUE_WRITE);
    expect(a.has(Permission.ISSUE_WRITE)).toBe(true);

    const b = await resolver.permissionsFor('t1', '');
    expect(b.has(Permission.ISSUE_WRITE)).toBe(false);
    expect(b.size).toBe(0);
  });
});
