import { Logger } from '@nestjs/common';
import { Permission } from '@core/interfaces';
import { PermissionGuard, PermissionDenial } from './permission.guard';

/**
 * FIX 2 (adversarial pre-merge review): a bare `false` return leaves no log
 * line and no forbidden-response detail behind, so a 403 names no user, no
 * route, and no permission. This is a separate spec file — rather than
 * editing `permission.guard.spec.ts` — so the pre-existing behaviour it
 * pins (the guard resolves `false`/`true`, never throws) stays provably
 * unedited.
 */
const ctx = (user: any, request: Record<string, any> = {}) => ({
  switchToHttp: () => ({ getRequest: () => ({ user, method: 'GET', originalUrl: '/v1/issues', ...request }) }),
  getHandler: () => 'h',
  getClass: () => 'c',
}) as any;

const reflectorFor = (meta: Record<string, any>) => ({
  getAllAndOverride: (key: string) => meta[key],
}) as any;

describe('PermissionGuard denial logging + response detail', () => {
  const resolver = { can: jest.fn(async () => false) } as any;
  const user = { userId: 'u1', tenantId: 't1', role: 'developer' };
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    resolver.can.mockClear();
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('logs a warn line naming user, tenant, permission, method and path on a @Requires denial', async () => {
    const g = new PermissionGuard(
      reflectorFor({ requires: [Permission.SETTINGS_MANAGE] }),
      resolver,
    );
    await expect(g.canActivate(ctx(user))).resolves.toBe(false);

    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        tenantId: 't1',
        permission: Permission.SETTINGS_MANAGE,
        method: 'GET',
        path: '/v1/issues',
      }),
    );
  });

  it('attaches the missing permission to the request for the exception filter to read', async () => {
    const request: Record<string, any> = { user, method: 'GET', originalUrl: '/v1/issues' };
    const g = new PermissionGuard(
      reflectorFor({ requires: [Permission.SETTINGS_MANAGE] }),
      resolver,
    );
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => 'h',
      getClass: () => 'c',
    } as any;

    await g.canActivate(context);

    const denial: PermissionDenial = request.permissionDenial;
    expect(denial).toEqual({ code: 'PERMISSION_DENIED', permission: Permission.SETTINGS_MANAGE });
  });

  it('never logs on a @Public short-circuit', async () => {
    const g = new PermissionGuard(reflectorFor({ isPublic: true }), resolver);
    await g.canActivate(ctx(undefined));
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('names the route when it denies an undeclared one, and says so at error level', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const request: Record<string, any> = { user, method: 'GET', originalUrl: '/v1/issues' };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => 'h',
      getClass: () => 'c',
    } as any;
    const g = new PermissionGuard(reflectorFor({}), resolver);
    await expect(g.canActivate(context)).resolves.toBe(false);
    // `error`, not `warn`: an undeclared route is a wiring bug to fix with a
    // decorator, not a caller who lacks a permission.
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'GET', path: '/v1/issues' }),
    );
    expect(request['permissionDenial']).toEqual({ code: 'PERMISSION_DENIED' });
    errorSpy.mockRestore();
  });

  it('logs (without a permission key) when @Requires is present but there is no user', async () => {
    const g = new PermissionGuard(
      reflectorFor({ requires: [Permission.SETTINGS_MANAGE] }),
      resolver,
    );
    await expect(g.canActivate(ctx(undefined))).resolves.toBe(false);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({ permission: undefined, userId: undefined }),
    );
  });

  it('logs on a legacy @Roles denial', async () => {
    const g = new PermissionGuard(reflectorFor({ roles: ['admin'] }), resolver);
    await expect(g.canActivate(ctx(user))).resolves.toBe(false);
    expect(warnSpy).toHaveBeenCalled();
  });
});
