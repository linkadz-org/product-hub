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
import { IUserRepository } from '@application/users/repositories/user.repository';
import { UserEntity } from '@application/users/domain/entities/user.entity';
import { ITeamRepository } from '@application/teams/repositories/team.repository';
import { TeamEntity } from '@application/teams/domain/entities/team.entity';
import { DEFAULT_TEAMS, TeamIssueType } from '@application/teams/domain/enums/team.enums';
import { DEFAULT_TASK_STATUSES } from '@application/tasks/domain/enums/task.enums';
import { jwtConstants } from '@application/auth/constants';
import { EnsureDefaultRolesUseCase } from '@application/roles/use-cases/ensure-default-roles.use-case';

/**
 * Gate 2 — the real-stack seed-parity check.
 *
 * Gate 1 (`permissions-parity.spec.ts`) is exhaustive but metadata-only: it
 * never boots an HTTP server, never touches MongoDB, and never runs
 * `PermissionResolver`'s actual `roles`-collection lookup. This suite is the
 * opposite trade: a *representative* route from each converted area (not all
 * 199 — Gate 1 already has that coverage), driven through the real Nest HTTP
 * stack, real `PermissionGuard`, real `PermissionResolver` reading real
 * `roles` documents out of a real MongoDB. It is what proves the real stack
 * agrees with Gate 1's table, not just that the table is internally
 * consistent.
 *
 * Every expected verdict here is copied from the same e162e97 audit that
 * produced Gate 1's `EXPECTED_VERDICTS` (see that file's header for how the
 * audit was produced) — never from today's decorators.
 *
 * Only the 403-or-not distinction is asserted, per the task brief: a route
 * can legitimately answer 200, 400, 404, or 409 to a minimal/reused-fixture
 * body, and none of that is an authorization outcome. Nest runs guards
 * before pipes, so even a garbage body still reaches `PermissionGuard`
 * first — a `deny` row needs no valid body at all, and an `allow` row's body
 * only needs to be plausible enough that a human reading the test believes
 * it, not perfectly valid.
 */
describe('Permission seed parity (Gate 2 — real HTTP, real Mongo, real guard)', () => {
  let app: INestApplication;
  let base: string;

  const TENANT = 'e2e-permissions-parity-tenant';
  const tokens: Record<RoleKey, string> = {} as Record<RoleKey, string>;
  const ids: Record<string, string> = {};

  type RoleKey = 'admin' | 'product' | 'tester' | 'developer' | 'guest';
  const ROLE_KEYS: RoleKey[] = ['admin', 'product', 'tester', 'developer', 'guest'];

  type Verdict = 'allow' | 'deny';
  interface Row {
    method: 'get' | 'post' | 'patch' | 'put' | 'delete';
    path: string;
    body?: unknown;
    expect: Record<RoleKey, Verdict>;
  }

  /** One HTTP call. Returns status + parsed body (json or text), `.data` unwrapped. */
  async function call(
    method: string,
    path: string,
    body: unknown,
    token: string,
  ): Promise<{ status: number; body: any }> {
    const hasBody = !['GET', 'HEAD'].includes(method.toUpperCase());
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(hasBody ? { 'content-type': 'application/json' } : {}),
        authorization: `Bearer ${token}`,
      },
      ...(hasBody ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* keep raw text */
    }
    const payload =
      parsed && typeof parsed === 'object' && 'data' in parsed ? parsed.data : parsed;
    return { status: res.status, body: payload };
  }

  const tokenFor = (role: RoleKey) => tokens[role];

  /** Substitutes fixture ids into a `:param` path template. Throws on an
   * unknown template rather than silently leaving a literal `:id` in the
   * URL — that would 404 for every role and the row would pass for the
   * wrong reason. */
  const PARAM_FIXTURE: Record<string, () => string> = {
    '/v1/roadmaps/:id': () => ids.roadmap,
    '/v1/projects/:id/audit-log': () => ids.project,
    '/v1/teams/:teamId/cycles': () => ids.team,
  };
  const resolve = (path: string): string => {
    if (!path.includes(':')) return path;
    const base_ = Object.keys(PARAM_FIXTURE).find((t) => {
      const re = new RegExp(`^${t.replace(/:[a-zA-Z]+/g, '[^/]+')}$`);
      return re.test(path);
    });
    if (!base_) throw new Error(`No fixture for ${path} — add one to PARAM_FIXTURE`);
    return path.replace(/:[a-zA-Z]+/, PARAM_FIXTURE[base_]());
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: 'v1', prefix: '' });
    await app.listen(0, '127.0.0.1');
    const port = (app.getHttpServer().address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;

    // Clean slate: the mongo volume persists between runs.
    const conn = app.get<Connection>(getConnectionToken());
    await conn.dropDatabase();

    // Real seeding, the same as `RegisterUseCase` would do for a new tenant.
    await app.get(EnsureDefaultRolesUseCase).execute(TENANT);

    const teams = app.get<ITeamRepository>(ITeamRepository);
    const engineering = DEFAULT_TEAMS.find((t) => t.issueType === TeamIssueType.TASK)!;
    const team = TeamEntity.create({
      tenantId: TENANT,
      key: engineering.key,
      name: engineering.name,
      issueType: TeamIssueType.TASK,
      refPrefix: engineering.refPrefix,
      statuses: DEFAULT_TASK_STATUSES,
    }).getValue();
    await teams.save(team);
    ids.team = team.id.toString();

    const users = app.get<IUserRepository>(IUserRepository);
    // NOT `app.get(JwtService)` — see saved-views.e2e-spec.ts for why: two
    // independently-secreted JwtModules bind the same class token.
    const jwt = new JwtService({
      secret: jwtConstants.secret,
      signOptions: { expiresIn: jwtConstants.expiresIn as JwtSignOptions['expiresIn'] },
    });

    for (const role of ROLE_KEYS) {
      const user = UserEntity.create({
        tenantId: TENANT,
        email: `${role}@parity.test`,
        name: `Parity ${role}`,
        passwordHash: 'x',
        role,
      }).getValue();
      // eslint-disable-next-line no-await-in-loop
      await users.save(user);
      tokens[role] = jwt.sign({
        userId: user.id.toString(),
        tenantId: TENANT,
        email: user.email,
        name: user.name,
        role: user.role,
      });
    }

    // Fixtures the `:id`/`:teamId`/`:projectId` rows below point at, created
    // once as admin through the real HTTP API.
    const issue = await call('POST', '/v1/issues', { kind: 'task', title: 'Parity fixture issue' }, tokens.admin);
    ids.issue = issue.body.id;

    const roadmap = await call('POST', '/v1/roadmaps', { title: 'Parity fixture roadmap' }, tokens.admin);
    ids.roadmap = roadmap.body.id;

    const project = await call('POST', '/v1/projects', { title: 'Parity fixture project' }, tokens.admin);
    ids.project = project.body.id;
  }, 60000);

  afterAll(async () => {
    await app?.close();
  });

  // One row per area touched in Tasks 10–15, including the three controllers
  // this review added (api-keys, project-stats, projects/:projectId/audit-log)
  // and the new /v1/roles API from Task 4b. Gate 1 covers all 199 routes
  // exhaustively; this is a representative sample proving the real stack
  // agrees with it.
  const ROWS: Row[] = [
    { method: 'post', path: '/v1/teams', body: { name: 'Design X', issueType: 'task' },
      expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } },
    { method: 'delete', path: '/v1/roadmaps/:id',
      expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } },
    { method: 'get', path: '/v1/issues',
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'get', path: '/v1/docs',
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'post', path: '/v1/docs', body: { title: 'Doc X' },
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } },
    { method: 'get', path: '/v1/projects',
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'post', path: '/v1/projects', body: { title: 'Proj X' },
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } },
    { method: 'get', path: '/v1/projects/:id/audit-log',
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'get', path: '/v1/project-stats',
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'get', path: '/v1/api-keys',
      expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'allow', guest: 'deny' } },
    { method: 'post', path: '/v1/api-keys', body: { name: 'CI pipeline' },
      expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'allow', guest: 'deny' } },
    { method: 'get', path: '/v1/milestones',
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'get', path: '/v1/users',
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } },
    { method: 'post', path: '/v1/users', body: { name: 'New Hire', email: 'new-hire@parity.test', password: 'secret123' },
      expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } },
    { method: 'get', path: '/v1/saved-views',
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'post', path: '/v1/reactions/toggle',
      body: { targetType: 'issue', targetId: 'placeholder', emoji: '👍' },
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'post', path: '/v1/issue-links',
      body: { issueType: 'task', sourceId: 'placeholder', targetId: 'placeholder', relationType: 'related_to' },
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'get', path: '/v1/favourites',
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'get', path: '/v1/inbox',
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'get', path: '/v1/settings',
      expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } },
    { method: 'get', path: '/v1/teams/:teamId/cycles',
      expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } },
    { method: 'post', path: '/v1/uploads/test-connection',
      expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } },
    { method: 'get', path: '/v1/code-links/github',
      expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } },
    { method: 'get', path: '/v1/roles',
      expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } },
    { method: 'post', path: '/v1/roles', body: { key: 'x-role-parity', name: 'Parity Test Role' },
      expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } },
  ];

  describe.each(ROWS)('$method $path', (row) => {
    it.each(ROLE_KEYS)('role %s → %s', async (role) => {
      let body = row.body;
      if (body && typeof body === 'object') {
        // Fixtures aren't known until `beforeAll` runs, so `targetId`/
        // `sourceId`/`targetId` placeholders above are patched in here.
        body = JSON.parse(
          JSON.stringify(body).replace(/"placeholder"/g, `"${ids.issue}"`),
        );
      }
      const res = await call(row.method.toUpperCase(), resolve(row.path), body, tokenFor(role));
      if (row.expect[role] === 'deny') {
        expect(res.status).toBe(403);
      } else {
        expect(res.status).not.toBe(403);
      }
    });
  });
});
