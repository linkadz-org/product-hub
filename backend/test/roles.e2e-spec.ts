// Point the app at the throwaway e2e database BEFORE AppModule's ConfigModule
// reads it. process.env wins over any .env file, so this is authoritative.
// Honour an externally-supplied MONGODB_URI (CI, a different local setup);
// otherwise default to this repo's own docker-compose Mongo, which runs
// with root credentials and authSource=admin (docker-compose.yml) — a bare
// `mongodb://localhost:27017/...` fails auth against that stack.
process.env.MONGODB_URI = process.env.MONGODB_URI
  || 'mongodb://producthub:producthub@localhost:27017/producthub_e2e?authSource=admin';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'e2e-test-secret';

import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import type { Connection } from 'mongoose';
import type { AddressInfo } from 'net';
import { AppModule } from '../src/app.module';
import { Role } from '@core/interfaces';
import { IUserRepository } from '@application/users/repositories/user.repository';
import { UserEntity } from '@application/users/domain/entities/user.entity';
import { jwtConstants } from '@application/auth/constants';
import { EnsureDefaultRolesUseCase } from '@application/roles/use-cases/ensure-default-roles.use-case';

/**
 * End-to-end test of `/v1/roles` against a real MongoDB. Boots the *real*
 * Nest application, seeds an admin and a tester user on the same tenant, and
 * drives the HTTP endpoints with hand-signed JWTs (the seeded users'
 * `passwordHash` isn't a real hash, so login via HTTP isn't possible here).
 *
 * `beforeAll` is `saved-views.e2e-spec.ts`'s harness verbatim (same app
 * bootstrap, same JwtService construction, same seeding approach via
 * `IUserRepository`), with one addition: it also seeds the tenant's five
 * default roles via `EnsureDefaultRolesUseCase`, since this harness (unlike
 * `saved-views.e2e-spec.ts`) never goes through `RegisterUseCase`, which is
 * the only place that normally happens.
 */
describe('/v1/roles (e2e)', () => {
  let app: INestApplication;
  let base: string;
  let adminToken: string;
  let testerToken: string;

  const TENANT = 'e2e-roles-tenant';

  /** One HTTP call. Returns status + parsed body (json or text), `.data` unwrapped. */
  async function call(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<{ status: number; body: any }> {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* keep raw text */
    }
    // Success responses are wrapped by TransformInterceptor as `{ statusCode, data }`;
    // errors come straight from the exception filter as `{ statusCode, message }`.
    const payload =
      parsed && typeof parsed === 'object' && 'data' in parsed ? parsed.data : parsed;
    return { status: res.status, body: payload };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    // Mirror main.ts's global setup that lives outside the module.
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: 'v1', prefix: '' });
    await app.listen(0, '127.0.0.1');
    const port = (app.getHttpServer().address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;

    // Clean slate: the mongo volume persists between runs, so drop the throwaway
    // db before seeding or the second run trips the unique-email index.
    const conn = app.get<Connection>(getConnectionToken());
    await conn.dropDatabase();

    const users = app.get<IUserRepository>(IUserRepository);
    // NOT `app.get(JwtService)`: the app registers two independently-secreted
    // JwtModules (this tenant one, and a separate one for the platform console
    // — see src/application/platform/platform.module.ts). Both bind the same
    // `JwtService` class token, and `app.get`/`app.select(...).get` resolves
    // the ambiguity by module compile order rather than by which module you
    // asked; in this app it silently hands back the platform's JwtService
    // (measured directly — signed tokens failed signature verification against
    // the tenant secret). Constructing a JwtService from the exact constants
    // LoginUseCase signs with sidesteps the ambiguity entirely.
    const jwt = new JwtService({
      secret: jwtConstants.secret,
      signOptions: { expiresIn: jwtConstants.expiresIn as JwtSignOptions['expiresIn'] },
    });

    const admin = UserEntity.create({
      tenantId: TENANT,
      email: 'admin@e2e-roles.test',
      name: 'E2E Admin',
      passwordHash: 'x',
      role: Role.ADMIN,
    }).getValue();
    await users.save(admin);

    const tester = UserEntity.create({
      tenantId: TENANT,
      email: 'tester@e2e-roles.test',
      name: 'E2E Tester',
      passwordHash: 'x',
      role: Role.TESTER,
    }).getValue();
    await users.save(tester);

    // Normally seeded on registration (`RegisterUseCase`) or tenant creation
    // (the platform console) — neither of which this harness goes through,
    // since it seeds users directly against the repository.
    const ensureRoles = app.get(EnsureDefaultRolesUseCase);
    await ensureRoles.execute(TENANT);

    // Payload shape copied from LoginUseCase (`userId`, not `sub` — the brief's
    // sketch used `sub`, but JwtStrategy.validate reads `payload.userId`).
    const sign = (u: typeof admin) =>
      jwt.sign({ userId: u.id.toString(), tenantId: TENANT, email: u.email, name: u.name, role: u.role });
    adminToken = sign(admin);
    testerToken = sign(tester);
  }, 60000);

  afterAll(async () => {
    await app?.close();
  });

  it('lists the five seeded roles for an admin', async () => {
    const res = await call('GET', '/v1/roles', undefined, {
      authorization: `Bearer ${adminToken}`,
    });
    expect(res.status).toBe(200);
    expect(res.body.map((r: any) => r.key).sort()).toEqual([
      'admin',
      'developer',
      'guest',
      'product',
      'tester',
    ]);
  });

  it('marks seeded roles as system and undeletable', async () => {
    const res = await call('GET', '/v1/roles', undefined, {
      authorization: `Bearer ${adminToken}`,
    });
    const guest = res.body.find((r: any) => r.key === 'guest');
    expect(guest).toMatchObject({ isSystem: true, isDeletable: false });
  });

  it('refuses a non-admin', async () => {
    const res = await call('GET', '/v1/roles', undefined, {
      authorization: `Bearer ${testerToken}`,
    });
    expect(res.status).toBe(403);
  });

  it('creates a custom role, deletable and unused', async () => {
    const res = await call(
      'POST',
      '/v1/roles',
      { key: 'qa-lead', name: 'QA Lead', permissions: ['issue.write'] },
      { authorization: `Bearer ${adminToken}` },
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      key: 'qa-lead',
      isSystem: false,
      isDeletable: true,
      userCount: 0,
    });
  });

  it('rejects an unknown permission', async () => {
    const res = await call(
      'POST',
      '/v1/roles',
      { key: 'bad', name: 'Bad', permissions: ['issue.destroy'] },
      { authorization: `Bearer ${adminToken}` },
    );
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('UNKNOWN_PERMISSION');
  });

  it('rejects a duplicate key', async () => {
    const res = await call(
      'POST',
      '/v1/roles',
      { key: 'tester', name: 'Dup', permissions: [] },
      { authorization: `Bearer ${adminToken}` },
    );
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ROLE_KEY_TAKEN');
  });

  it('refuses to delete a system role', async () => {
    const res = await call('DELETE', '/v1/roles/guest', undefined, {
      authorization: `Bearer ${adminToken}`,
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ROLE_SYSTEM_LOCKED');
  });

  it('refuses to strip settings.manage from the last admin role', async () => {
    const res = await call(
      'PATCH',
      '/v1/roles/admin',
      { permissions: ['issue.write'] },
      { authorization: `Bearer ${adminToken}` },
    );
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ROLE_LAST_ADMIN');
  });
});
