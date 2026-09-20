import { Permission } from '@core/interfaces';
import { PermissionGuard } from './permission.guard';

const ctx = (user: any) => ({
  switchToHttp: () => ({ getRequest: () => ({ user }) }),
  getHandler: () => 'h', getClass: () => 'c',
}) as any;

// Records the targets the guard asks for, so we can assert it reads class-level
// decorators too — several controllers only decorate the class.
const seen: any[][] = [];
const reflectorFor = (meta: Record<string, any>) => ({
  getAllAndOverride: (key: string, targets: any[]) => {
    seen.push(targets);
    return meta[key];
  },
}) as any;

describe('PermissionGuard', () => {
  const resolver = { can: jest.fn(async () => true) } as any;
  const user = { userId: 'u1', tenantId: 't1', role: 'tester' };

  beforeEach(() => { resolver.can.mockClear(); seen.length = 0; });

  it('allows a @Public route without consulting the resolver', async () => {
    const g = new PermissionGuard(reflectorFor({ isPublic: true }), resolver);
    await expect(g.canActivate(ctx(undefined))).resolves.toBe(true);
    expect(resolver.can).not.toHaveBeenCalled();
  });

  it('allows @Public even when @Requires is also present', async () => {
    const g = new PermissionGuard(
      reflectorFor({ isPublic: true, requires: [Permission.SETTINGS_MANAGE] }), resolver);
    await expect(g.canActivate(ctx(undefined))).resolves.toBe(true);
  });

  it('reads metadata from the handler AND the class', async () => {
    const g = new PermissionGuard(reflectorFor({ requires: [Permission.ISSUE_WRITE] }), resolver);
    await g.canActivate(ctx(user));
    expect(seen.every((t) => t.length === 2)).toBe(true);
  });

  it('allows when @Requires is satisfied', async () => {
    const g = new PermissionGuard(reflectorFor({ requires: [Permission.ISSUE_WRITE] }), resolver);
    await expect(g.canActivate(ctx(user))).resolves.toBe(true);
    expect(resolver.can).toHaveBeenCalledWith('t1', 'u1', Permission.ISSUE_WRITE, undefined);
  });

  it('denies when any one of several @Requires permissions is missing (AND)', async () => {
    resolver.can.mockImplementation(async (_t, _u, p) => p === Permission.ISSUE_WRITE);
    const g = new PermissionGuard(
      reflectorFor({ requires: [Permission.ISSUE_WRITE, Permission.ISSUE_DELETE] }), resolver);
    await expect(g.canActivate(ctx(user))).resolves.toBe(false);
  });

  it('falls back to legacy @Roles when @Requires is absent', async () => {
    const g = new PermissionGuard(reflectorFor({ roles: ['admin'] }), resolver);
    await expect(g.canActivate(ctx(user))).resolves.toBe(false);
    await expect(g.canActivate(ctx({ ...user, role: 'admin' }))).resolves.toBe(true);
    expect(resolver.can).not.toHaveBeenCalled();
  });

  it('prefers @Requires over @Roles when both are present', async () => {
    const g = new PermissionGuard(
      reflectorFor({ requires: [Permission.ISSUE_WRITE], roles: ['admin'] }), resolver);
    await expect(g.canActivate(ctx(user))).resolves.toBe(true);
  });

  it('DENIES when no access is declared at all (deny by default)', async () => {
    const g = new PermissionGuard(reflectorFor({}), resolver);
    await expect(g.canActivate(ctx(user))).resolves.toBe(false);
    expect(resolver.can).not.toHaveBeenCalled();
  });

  it('denies an undeclared route for an unauthenticated caller too', async () => {
    const g = new PermissionGuard(reflectorFor({}), resolver);
    await expect(g.canActivate(ctx(undefined))).resolves.toBe(false);
  });

  it('treats a decorator called with no arguments as undeclared, not as a grant', async () => {
    const g = new PermissionGuard(reflectorFor({ requires: [], requiresAny: [], roles: [] }), resolver);
    await expect(g.canActivate(ctx(user))).resolves.toBe(false);
    expect(resolver.can).not.toHaveBeenCalled();
  });

  it('still allows @Public after the flip — the first step runs before the fallback', async () => {
    const g = new PermissionGuard(reflectorFor({ isPublic: true }), resolver);
    await expect(g.canActivate(ctx(undefined))).resolves.toBe(true);
  });

  it('denies when there is no authenticated user', async () => {
    const g = new PermissionGuard(reflectorFor({ requires: [Permission.ISSUE_WRITE] }), resolver);
    await expect(g.canActivate(ctx(undefined))).resolves.toBe(false);
  });

  it('allows an @AuthenticatedOnly route when a user is present', async () => {
    const g = new PermissionGuard(reflectorFor({ authenticatedOnly: true }), resolver);
    await expect(g.canActivate(ctx(user))).resolves.toBe(true);
    expect(resolver.can).not.toHaveBeenCalled();
  });

  it('denies an @AuthenticatedOnly route when there is no user', async () => {
    const g = new PermissionGuard(reflectorFor({ authenticatedOnly: true }), resolver);
    await expect(g.canActivate(ctx(undefined))).resolves.toBe(false);
  });

  it('lets @Requires win when both it and @AuthenticatedOnly are present', async () => {
    resolver.can.mockResolvedValue(false);
    const g = new PermissionGuard(
      reflectorFor({ authenticatedOnly: true, requires: [Permission.ISSUE_WRITE] }),
      resolver,
    );
    await expect(g.canActivate(ctx(user))).resolves.toBe(false);
    expect(resolver.can).toHaveBeenCalled();
  });

  it('lets @Public win over @AuthenticatedOnly', async () => {
    const g = new PermissionGuard(
      reflectorFor({ isPublic: true, authenticatedOnly: true }), resolver);
    await expect(g.canActivate(ctx(undefined))).resolves.toBe(true);
  });

  it('reads @AuthenticatedOnly from the handler AND the class', async () => {
    const g = new PermissionGuard(reflectorFor({ authenticatedOnly: true }), resolver);
    await g.canActivate(ctx(user));
    expect(seen.every((t) => t.length === 2)).toBe(true);
  });
});
