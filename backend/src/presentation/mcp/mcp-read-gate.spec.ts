/**
 * The MCP **read** side, both surfaces (Task 11, Item C).
 *
 * Task 5b resolved the key owner's permission at every *write* tool and left
 * reads alone. That left two holes:
 *
 *  1. `list_workspace` / `GET /mcp/context` returned `people` — the workspace
 *     user directory, which over HTTP is `users.controller.ts` GET /users,
 *     `@Requires(user.read)`, a permission the seeded `guest` does not hold.
 *  2. No MCP read checked `mcp.read` at all — the permission
 *     `OPEN_READS_DENIED` explicitly withholds from `tester` and `guest`.
 *
 * There are **two** MCP surfaces and task 5b found the second one only by
 * enumerating rather than trusting a list. `mcp-permission-gate.spec.ts`
 * enumerates the JSON-RPC tools; this file enumerates the ten `@Get` routes
 * of the REST mirror, plus the `people` rule that lives in the shared
 * use-case.
 */
import { ValidationException } from '@core/exceptions';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { Result } from '@shared/logic/result';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';
import { ApiKeyScope } from '@application/api-keys/domain/api-key.enums';
import { GetMcpContextUseCase } from '@application/mcp/use-cases';
import { McpController } from './mcp.controller';
import {
  NON_MIRROR_READS,
  mcpControllerWith,
  mcpControllers,
  mcpReadRoutes,
  mcpRoutes,
} from '../../../test/mcp-surface';

/** A real resolver over the seeded catalogue — never a boolean stub. */
function resolverFor(roleKey: string): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => roleKey } as never,
    {
      findByKey: async (_tenantId: string, key: string) =>
        DEFAULT_ROLES.find((r) => r.key === key) ?? null,
    } as never,
  );
}

type DepName = string;

const controllerFor = (roleKey: string, stubs: Record<DepName, unknown>): McpController =>
  mcpControllerWith(resolverFor(roleKey), stubs);

const req = {
  apiAuth: {
    tenantId: 't1',
    name: 'Claude Code',
    keyId: 'k1',
    userId: 'u1',
    scope: ApiKeyScope.READ_ONLY,
  },
  headers: {},
  protocol: 'https',
  originalUrl: '/v1/mcp/context',
} as never;

/**
 * Every read route on the REST mirror, with a call that reaches the gate.
 *
 * Hand-written on purpose — a list nobody typed cannot say *how* to call a
 * route — but no longer trusted: the suite below asserts this list equals
 * the routes derived from `McpController`'s own Nest metadata, so an
 * eleventh `@Get` fails the build here until someone classifies it. A
 * `toHaveLength(10)` could never do that; it passes happily while the new
 * route goes ungated.
 */
const READ_ROUTES: [route: string, dep: DepName, call: (c: McpController) => Promise<unknown>][] = [
  ['GET /mcp/context', 'getContext', (c) => c.context(req)],
  ['GET /mcp/backlog-items', 'listBacklogItems', (c) => c.backlogItems(req, {} as never)],
  ['GET /mcp/backlog-items/:item', 'getBacklogItem', (c) => c.backlogItem(req, 'RM-1')],
  ['GET /mcp/backlog-items/:item/comments', 'listBacklogItemComments', (c) => c.backlogItemComments(req, 'RM-1')],
  ['GET /mcp/members', 'listMembers', (c) => c.members(req)],
  ['GET /mcp/cycles', 'listCycles', (c) => c.cycles(req, {} as never)],
  ['GET /mcp/cycles/:cycle/burndown', 'cycleBurndown', (c) => c.cycleBurndownRoute(req, 'C1', 'Eng')],
  ['GET /mcp/velocity', 'velocity', (c) => c.velocityRoute(req, {} as never)],
  ['GET /mcp/bug-stats', 'bugStats', (c) => c.bugStatsRoute(req, {} as never)],
  ['GET /mcp/issues', 'searchIssues', (c) => c.search(req, {} as never)],
  ['GET /mcp/issues/:issue', 'getIssue', (c) => c.getOne(req, 'ENG-1')],
  ['GET /mcp/issues/:issue/comments', 'listComments', (c) => c.comments(req, 'ENG-1')],
  ['GET /mcp/issues/:issue/links', 'listLinks', (c) => c.links(req, 'ENG-1')],
];

describe('MCP REST mirror — the enumeration is the whole read surface', () => {
  it('covers every @Get under the /mcp prefix — derived, not counted', () => {
    const derived = mcpReadRoutes().map((r) => r.signature).sort();
    const enumerated = [
      ...READ_ROUTES.map(([route]) => route),
      ...NON_MIRROR_READS.map((r) => r.signature),
    ].sort();

    // Equality both ways: a route added to ANY @Controller('mcp') class and
    // forgotten here fails, and so does a route left here after the
    // controller dropped it. The prefix is the unit, not one class — a
    // @Get added to McpHttpController used to slip past entirely.
    expect(enumerated).toEqual(derived);
  });

  it('walks the module, not a single class — several controllers share the prefix', () => {
    // If this ever collapses to one, the derivation has silently narrowed
    // back to `McpController` and a @Get elsewhere under /mcp is invisible.
    expect(mcpControllers().length).toBeGreaterThan(1);
    expect(new Set(mcpRoutes().map((r) => r.controller)).size).toBeGreaterThan(1);
  });

  it('names a handler for each, so the derivation cannot be satisfied by an empty scan', () => {
    expect(mcpReadRoutes().length).toBeGreaterThan(0);
    expect(mcpReadRoutes().every((r) => typeof r.handler === 'string' && r.handler)).toBe(true);
  });

  it('the classified exceptions are real routes, and none of them is the REST mirror', () => {
    const derived = mcpReadRoutes();
    for (const { signature, controller } of NON_MIRROR_READS) {
      const route = derived.find((r) => r.signature === signature);
      // A stale exception would otherwise excuse a route that no longer
      // exists — and quietly excuse a future one that reuses its URL.
      expect(route).toBeDefined();
      expect(route?.controller).toBe(controller);
      expect(route?.controller).not.toBe('McpController');
    }
  });

  it('every route the enumeration DOES call belongs to McpController', () => {
    const mirror = mcpReadRoutes().filter((r) => r.controller === 'McpController');
    expect(mirror.map((r) => r.signature).sort()).toEqual(READ_ROUTES.map(([r]) => r).sort());
  });
});

describe('MCP REST mirror — every read route checks the owner’s mcp.read', () => {

  it.each(READ_ROUTES)('%s is refused for an owner without mcp.read', async (_name, dep, call) => {
    const stub = { execute: jest.fn() };
    const c = controllerFor('guest', { [dep]: stub });

    await expect(call(c)).rejects.toBeInstanceOf(ValidationException);
    // Refused before the use-case ran, not after its rows were fetched.
    expect(stub.execute).not.toHaveBeenCalled();
  });

  it.each(READ_ROUTES)('%s names the missing permission so an admin can act', async (_n, dep, call) => {
    const c = controllerFor('guest', { [dep]: { execute: jest.fn() } });
    const err = await call(c).catch((e: Error) => e);
    expect((err as Error).message).toContain('mcp.read');
  });

  it.each(['admin', 'product', 'developer'])(
    'seeded %s keeps every REST read it has today',
    async (roleKey) => {
      for (const [, dep, call] of READ_ROUTES) {
        const stub = { execute: jest.fn().mockResolvedValue(Result.ok({})) };
        const c = controllerFor(roleKey, { [dep]: stub });
        await call(c);
        expect(stub.execute).toHaveBeenCalled();
      }
    },
  );
});

describe('GetMcpContextUseCase — people needs the owner’s user.read', () => {
  const actor = {
    tenantId: 't1',
    keyId: 'k1',
    keyName: 'Claude Code',
    userId: 'u1',
    scope: ApiKeyScope.READ_ONLY,
    clientName: 'claude-code/1.0',
  } as never;

  function useCaseFor(permissions: Permission[]) {
    const findByTenant = jest.fn().mockResolvedValue({
      data: [{ id: { toString: () => 'u2' }, name: 'Ada', email: 'ada@example.com' }],
    });
    const resolver = new PermissionResolver(
      { findRoleKey: async () => 'custom' } as never,
      { findByKey: async () => ({ permissions }) } as never,
    );
    const uc = new GetMcpContextUseCase(
      { execute: async () => Result.ok([]) } as never,
      { execute: async () => Result.ok([]) } as never,
      { findByTenant, findById: async () => ({ name: 'Me', email: 'me@example.com' }) } as never,
      resolver,
    );
    return { uc, findByTenant };
  }

  it('omits people — and never even queries them — without user.read', async () => {
    const { uc, findByTenant } = useCaseFor([Permission.MCP_READ]);
    const result = await uc.execute({ actor });

    expect(result.isSuccess).toBe(true);
    expect(result.getValue().people).toEqual([]);
    expect(findByTenant).not.toHaveBeenCalled();
  });

  it('says WHY the list is empty, so an assistant does not read it as "no members"', async () => {
    const { uc } = useCaseFor([Permission.MCP_READ]);
    expect((await uc.execute({ actor })).getValue().peopleRestricted).toBe(true);
  });

  it('returns people with user.read, flagged as unrestricted', async () => {
    const { uc, findByTenant } = useCaseFor([Permission.MCP_READ, Permission.USER_READ]);
    const ctx = (await uc.execute({ actor })).getValue();

    expect(findByTenant).toHaveBeenCalled();
    expect(ctx.people).toHaveLength(1);
    expect(ctx.peopleRestricted).toBe(false);
  });

  it.each(DEFAULT_ROLES.filter((r) => r.permissions.includes(Permission.APIKEY_MANAGE)))(
    'seeded role "$key" can mint a key and still sees people — it holds user.read',
    async (role) => {
      const { uc } = useCaseFor(role.permissions);
      expect((await uc.execute({ actor })).getValue().peopleRestricted).toBe(false);
    },
  );
});
