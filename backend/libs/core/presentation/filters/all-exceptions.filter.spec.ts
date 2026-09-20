import { ArgumentsHost, ForbiddenException } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { PermissionDenial } from '@core/presentation/guards/permission.guard';

function hostFor(request: Record<string, any>) {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const response = { status };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

/**
 * FIX 2: `PermissionGuard` can't give Nest's own guards pipeline a custom
 * body for the generic `ForbiddenException` it throws when a guard returns
 * `false`, so it hands the denial off via `request.permissionDenial` — this
 * filter is what turns that into an actual response body.
 */
describe('AllExceptionsFilter — permission denial enrichment', () => {
  it('folds a @Requires denial into the body: code + which permission is missing', () => {
    const filter = new AllExceptionsFilter();
    const denial: PermissionDenial = { code: 'PERMISSION_DENIED', permission: 'settings.manage' as any };
    const { host, status, json } = hostFor({ url: '/v1/roles', permissionDenial: denial });

    filter.catch(new ForbiddenException('Forbidden resource'), host);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'PERMISSION_DENIED',
        permission: 'settings.manage',
        message: 'Missing permission: settings.manage',
      }),
    );
  });

  it('leaves the body untouched when there is no permission denial on the request', () => {
    const filter = new AllExceptionsFilter();
    const { host, json } = hostFor({ url: '/v1/roles' });

    filter.catch(new ForbiddenException('Forbidden resource'), host);

    const body = json.mock.calls[0][0];
    expect(body.code).toBeUndefined();
    expect(body.permission).toBeUndefined();
    expect(body.message).toBe('Forbidden resource');
  });

  it('omits the permission field for a denial with no specific permission (e.g. not authenticated)', () => {
    const filter = new AllExceptionsFilter();
    const denial: PermissionDenial = { code: 'NOT_AUTHENTICATED' };
    const { host, json } = hostFor({ url: '/v1/roles', permissionDenial: denial });

    filter.catch(new ForbiddenException('Forbidden resource'), host);

    const body = json.mock.calls[0][0];
    expect(body.code).toBe('NOT_AUTHENTICATED');
    expect(body.permission).toBeUndefined();
  });
});
