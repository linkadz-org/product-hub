import { ArgumentsHost } from '@nestjs/common';
import { AllExceptionsFilter } from '@core/presentation/filters/all-exceptions.filter';
import {
  ROLE_SYSTEM_LOCKED_MESSAGE,
  ROLE_LAST_ADMIN_ON_UPDATE,
  RoleErrorCode,
  RoleUseCaseError,
} from '@application/roles/domain/role-error-codes';
import { RoleResponseDto } from '@application/roles/dtos/role.response.dto';
import { RolesController } from './roles.controller';

/**
 * A real MongoDB is not reachable in this environment (see `roles.e2e-spec.ts`'s
 * own header comment), so this test proves the same wiring an e2e run would,
 * without one: it drives the *real* `RolesController` methods with the four
 * use-cases mocked, and — for every coded rejection — runs what the handler
 * throws through the *real* `AllExceptionsFilter` (the one wired as
 * `APP_FILTER` in `app.module.ts`), asserting on the JSON body it writes.
 * Same shape as `users/users-role-not-found.filter.spec.ts`.
 */
describe('RolesController wiring (Mongo-free)', () => {
  const auth = {
    userId: 'admin1',
    tenantId: 't1',
    email: 'admin@acme.co',
    name: 'Admin',
    role: 'admin',
  } as any;

  function mockHost() {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const response = { status };
    const request = { url: '/v1/roles' };
    const host = {
      switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }),
    } as unknown as ArgumentsHost;
    return { host, json, status };
  }

  function controllerWith(overrides: {
    listRoles?: any;
    createRole?: any;
    updateRole?: any;
    deleteRole?: any;
  }): RolesController {
    const unused = { execute: jest.fn() };
    return new RolesController(
      overrides.listRoles ?? unused,
      overrides.createRole ?? unused,
      overrides.updateRole ?? unused,
      overrides.deleteRole ?? unused,
    );
  }

  async function thrownBy(fn: () => Promise<unknown>): Promise<unknown> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    throw new Error('expected the handler to throw');
  }

  function role(overrides: Partial<RoleResponseDto> = {}): RoleResponseDto {
    return {
      id: 'r1',
      key: 'tester',
      name: 'Tester',
      description: '',
      permissions: ['issue.write'],
      isSystem: true,
      order: 2,
      userCount: 3,
      isDeletable: false,
      ...overrides,
    };
  }

  it('GET /roles: a successful list returns the mapped DTOs, scoped by tenantId from auth', async () => {
    const roles = [role({ key: 'admin' }), role({ key: 'tester' })];
    const listRoles = { execute: jest.fn().mockResolvedValue(roles) };
    const controller = controllerWith({ listRoles });

    const result = await controller.list(auth);

    expect(result).toBe(roles);
    expect(listRoles.execute).toHaveBeenCalledWith({ tenantId: 't1' });
  });

  it('DELETE /roles/:key: ROLE_SYSTEM_LOCKED reaches the client as a 409 with code ROLE_SYSTEM_LOCKED', async () => {
    const deleteRole = {
      execute: jest
        .fn()
        .mockRejectedValue(new RoleUseCaseError(RoleErrorCode.SYSTEM_LOCKED, ROLE_SYSTEM_LOCKED_MESSAGE)),
    };
    const controller = controllerWith({ deleteRole });

    const thrown = await thrownBy(() => controller.remove(auth, 'guest', {}));
    expect(deleteRole.execute).toHaveBeenCalledWith({
      tenantId: 't1',
      actorUserId: 'admin1',
      actorName: 'Admin',
      key: 'guest',
      dto: {},
    });

    const { host, json, status } = mockHost();
    new AllExceptionsFilter().catch(thrown, host);

    expect(status).toHaveBeenCalledWith(409);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 409,
        message: ROLE_SYSTEM_LOCKED_MESSAGE,
        code: 'ROLE_SYSTEM_LOCKED',
      }),
    );
  });

  it('POST /roles: UNKNOWN_PERMISSION reaches the client as a 400 with code UNKNOWN_PERMISSION', async () => {
    const createRole = {
      execute: jest
        .fn()
        .mockRejectedValue(new RoleUseCaseError(RoleErrorCode.UNKNOWN_PERMISSION)),
    };
    const controller = controllerWith({ createRole });

    const dto = { key: 'bad', name: 'Bad', permissions: ['issue.destroy'] } as any;
    const thrown = await thrownBy(() => controller.create(auth, dto));
    // `actorUserId` is what the escalation invariant resolves the caller's own
    // permissions from, so the controller must pass it through.
    expect(createRole.execute).toHaveBeenCalledWith({
      tenantId: 't1',
      actorUserId: 'admin1',
      actorName: 'Admin',
      dto,
    });

    const { host, json, status } = mockHost();
    new AllExceptionsFilter().catch(thrown, host);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        message: RoleErrorCode.UNKNOWN_PERMISSION,
        code: 'UNKNOWN_PERMISSION',
      }),
    );
  });

  it('PATCH /roles/:key: ROLE_LAST_ADMIN reaches the client as a 409 with code ROLE_LAST_ADMIN', async () => {
    const updateRole = {
      execute: jest
        .fn()
        .mockRejectedValue(new RoleUseCaseError(RoleErrorCode.LAST_ADMIN, ROLE_LAST_ADMIN_ON_UPDATE)),
    };
    const controller = controllerWith({ updateRole });

    const dto = { permissions: ['issue.write'] } as any;
    const thrown = await thrownBy(() => controller.update(auth, 'admin', dto));
    expect(updateRole.execute).toHaveBeenCalledWith({
      tenantId: 't1',
      actorUserId: 'admin1',
      actorName: 'Admin',
      key: 'admin',
      dto,
    });

    const { host, json, status } = mockHost();
    new AllExceptionsFilter().catch(thrown, host);

    expect(status).toHaveBeenCalledWith(409);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 409,
        message: ROLE_LAST_ADMIN_ON_UPDATE,
        code: 'ROLE_LAST_ADMIN',
      }),
    );
  });

  it('a non-RoleUseCaseError from a use-case is rethrown unchanged (not swallowed as a coded error)', async () => {
    const boom = new Error('boom');
    const createRole = { execute: jest.fn().mockRejectedValue(boom) };
    const controller = controllerWith({ createRole });

    const thrown = await thrownBy(() =>
      controller.create(auth, { key: 'x', name: 'X' } as any),
    );
    expect(thrown).toBe(boom);
  });
});
