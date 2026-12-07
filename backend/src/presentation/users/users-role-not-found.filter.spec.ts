import { ArgumentsHost, BadRequestException } from '@nestjs/common';
import { AllExceptionsFilter } from '@core/presentation/filters/all-exceptions.filter';
import { Result } from '@shared/logic/result';
import { ROLE_NOT_FOUND } from '@application/roles/domain/role-error-codes';
import { UsersController } from './users.controller';

/**
 * Proves the stable `code` for a rejected role key actually reaches the
 * client — not just that `roleErrorBody` produces the right shape in
 * isolation (a unit test that hand-builds the rejection gives false
 * assurance: the controller has to actually throw the right exception type,
 * and the real `AllExceptionsFilter` has to actually read `code` off it).
 *
 * So this drives the real `UsersController.create`/`update` handlers to the
 * point they throw, catches what they throw, and runs *that* through the
 * real `AllExceptionsFilter` (the one wired as `APP_FILTER` in
 * `app.module.ts`) — asserting on the JSON body it writes.
 */
describe('UsersController role-not-found reaches the client with a code', () => {
  const auth = { userId: 'admin1', tenantId: 't1', email: 'a@acme.co', name: 'Admin', role: 'admin' } as any;

  function mockHost() {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const response = { status };
    const request = { url: '/v1/users' };
    const host = {
      switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }),
    } as unknown as ArgumentsHost;
    return { host, json, status };
  }

  /** Only `createUser`/`updateUser` matter here; the rest are never called. */
  function controllerWith(overrides: { createUser?: any; updateUser?: any }): UsersController {
    const unused = { execute: jest.fn() };
    const Ctor = UsersController as unknown as new (...args: any[]) => UsersController;
    return new Ctor(
      overrides.createUser ?? unused,
      unused,
      unused,
      overrides.updateUser ?? unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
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

  it('POST /users: a rejected role key is a 400 whose body carries code ROLE_NOT_FOUND', async () => {
    const createUser = { execute: jest.fn().mockResolvedValue(Result.fail(ROLE_NOT_FOUND)) };
    const controller = controllerWith({ createUser });

    const thrown = await thrownBy(() =>
      controller.create(auth, {
        name: 'A',
        email: 'a@b.co',
        password: 'secret123',
        role: 'nope',
      } as any),
    );

    expect(thrown).toBeInstanceOf(BadRequestException);

    const { host, json, status } = mockHost();
    new AllExceptionsFilter().catch(thrown, host);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400, message: ROLE_NOT_FOUND, code: 'ROLE_NOT_FOUND' }),
    );
  });

  it('PATCH /users/:id: a rejected role key is a 400 whose body carries code ROLE_NOT_FOUND', async () => {
    const updateUser = { execute: jest.fn().mockResolvedValue(Result.fail(ROLE_NOT_FOUND)) };
    const controller = controllerWith({ updateUser });

    const thrown = await thrownBy(() => controller.update(auth, 'u1', { role: 'nope' } as any));

    expect(thrown).toBeInstanceOf(BadRequestException);

    const { host, json, status } = mockHost();
    new AllExceptionsFilter().catch(thrown, host);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400, message: ROLE_NOT_FOUND, code: 'ROLE_NOT_FOUND' }),
    );
  });

  it('PATCH /users/:id: a genuinely missing user still 404s, with no code', async () => {
    const updateUser = { execute: jest.fn().mockResolvedValue(Result.fail('User not found')) };
    const controller = controllerWith({ updateUser });

    const thrown = await thrownBy(() => controller.update(auth, 'ghost', {} as any));

    const { host, json, status } = mockHost();
    new AllExceptionsFilter().catch(thrown, host);

    expect(status).toHaveBeenCalledWith(404);
    const body = json.mock.calls[0][0];
    expect(body).toMatchObject({ statusCode: 404, message: 'User not found' });
    expect(body.code).toBeUndefined();
  });
});
