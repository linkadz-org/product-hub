/**
 * Task 11b, Item A — an MCP read is gated on the **domain** permission its
 * HTTP twin declares, not only on `mcp.read`.
 *
 * Task 11 asked "is this read gated at all" and answered it with `mcp.read`
 * (plus `user.read` for the `people` block of `list_workspace`). That leaves
 * the second question open: gated on the *right* permission. A custom role
 * holding `apikey.manage` + `mcp.read` and nothing else could mint a key and
 * then read teams, roadmaps, issues, comments, links, backlog items, cycles,
 * burndowns, velocity and bug stats — every one of which the HTTP API
 * refuses that same person. The Roles UI ships today, so that role is one
 * admin click away.
 *
 * Both surfaces are enumerated, because there are two and a list of one has
 * been wrong here before: the JSON-RPC tools of `McpServerFactory` and the
 * `@Get` mirror of `McpController`.
 */
import { ValidationException } from '@core/exceptions';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { Result } from '@shared/logic/result';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';
import { ApiKeyScope } from '@application/api-keys/domain/api-key.enums';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { GetMcpContextUseCase } from '@application/mcp/use-cases';
import type { McpActor } from '@application/mcp/use-cases';
import { McpController } from './mcp.controller';
import { McpServerFactory } from './mcp-server.factory';
import {
  NON_MIRROR_READS,
  mcpControllerWith,
  mcpReadRoutes,
  mcpReadTools,
} from '../../../test/mcp-surface';

/** The role at the heart of this task: mints keys, may use MCP, holds not one
 *  domain read. Built from the real catalogue, resolved by the real resolver. */
const KEY_MINTER_ONLY: Permission[] = [Permission.APIKEY_MANAGE, Permission.MCP_READ];

function resolverForPermissions(permissions: Permission[]): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => 'key-minter' } as never,
    { findByKey: async () => ({ permissions }) } as never,
  );
}

function resolverForRole(roleKey: string): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => roleKey } as never,
    {
      findByKey: async (_tenantId: string, key: string) =>
        DEFAULT_ROLES.find((r) => r.key === key) ?? null,
    } as never,
  );
}

/* ── The REST mirror ──────────────────────────────────────────────────────── */

type DepName = string;

const controllerWith = (
  resolver: PermissionResolver,
  stubs: Record<DepName, unknown>,
): McpController => mcpControllerWith(resolver, stubs);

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
 * Every read route that reads a *domain* the HTTP API gates, with the
 * permission its HTTP twin declares. `GET /mcp/context` is not here: it is
 * one route returning several blocks and is gated per block below, the way
 * `people` already was.
 */
const DOMAIN_READ_ROUTES: [
  route: string,
  dep: DepName,
  permission: string,
  call: (c: McpController) => Promise<unknown>,
][] = [
  ['GET /mcp/backlog-items', 'listBacklogItems', 'roadmap.read', (c) => c.backlogItems(req, {} as never)],
  ['GET /mcp/backlog-items/:item', 'getBacklogItem', 'roadmap.read', (c) => c.backlogItem(req, 'RM-1')],
  ['GET /mcp/backlog-items/:item/comments', 'listBacklogItemComments', 'roadmap.read', (c) => c.backlogItemComments(req, 'RM-1')],
  ['GET /mcp/members', 'listMembers', 'user.read', (c) => c.members(req)],
  ['GET /mcp/cycles', 'listCycles', 'cycle.read', (c) => c.cycles(req, {} as never)],
  ['GET /mcp/cycles/:cycle/burndown', 'cycleBurndown', 'cycle.read', (c) => c.cycleBurndownRoute(req, 'C1', 'Eng')],
  ['GET /mcp/velocity', 'velocity', 'cycle.read', (c) => c.velocityRoute(req, {} as never)],
  ['GET /mcp/bug-stats', 'bugStats', 'issue.read.bug', (c) => c.bugStatsRoute(req, {} as never)],
  ['GET /mcp/issues', 'searchIssues', 'issue.read', (c) => c.search(req, {} as never)],
  ['GET /mcp/issues/:issue', 'getIssue', 'issue.read', (c) => c.getOne(req, 'ENG-1')],
  ['GET /mcp/issues/:issue/comments', 'listComments', 'issue.read', (c) => c.comments(req, 'ENG-1')],
  ['GET /mcp/issues/:issue/links', 'listLinks', 'issue.read', (c) => c.links(req, 'ENG-1')],
];

/** The reads gated per block inside their use-case instead of at the gate —
 *  the whole list, so the derivation below stays exhaustive. */
const PER_BLOCK_ROUTES = ['GET /mcp/context'];
const PER_BLOCK_TOOLS = ['list_workspace'];

describe('MCP reads — every one is classified', () => {
  it('every @Get under /mcp is domain-gated here, gated per block, or a classified exception', () => {
    const derived = mcpReadRoutes().map((r) => r.signature).sort();
    const classified = [
      ...DOMAIN_READ_ROUTES.map(([r]) => r),
      ...PER_BLOCK_ROUTES,
      // Not API-key reads at all — the transport and the JWT event feed.
      // Classified once in `mcp-surface`, where the reason lives.
      ...NON_MIRROR_READS.map((r) => r.signature),
    ].sort();

    // An eleventh read route — on ANY @Controller('mcp') class, not just the
    // REST mirror — fails here naming itself, until someone says which
    // domain permission it needs.
    expect(classified).toEqual(derived);
  });

  it('every read tool is either domain-gated here or gated per block', () => {
    const classified = [...DOMAIN_READ_TOOLS.map(([t]) => t), ...PER_BLOCK_TOOLS].sort();
    expect(classified).toEqual(mcpReadTools().sort());
  });
});

describe('MCP REST mirror — a read needs the domain permission, not just mcp.read', () => {
  it.each(DOMAIN_READ_ROUTES)(
    '%s is refused for apikey.manage + mcp.read alone',
    async (_route, dep, permission, call) => {
      const stub = { execute: jest.fn() };
      const c = controllerWith(resolverForPermissions(KEY_MINTER_ONLY), { [dep]: stub });

      const err = await call(c).catch((e: Error) => e);
      expect(err).toBeInstanceOf(ValidationException);
      // Refused before any row was read, and naming what is missing so an
      // admin can grant it rather than an assistant guessing at arguments.
      expect(stub.execute).not.toHaveBeenCalled();
      expect((err as Error).message).toContain(permission);
    },
  );

  it.each(['admin', 'product', 'developer'])(
    'seeded %s keeps every REST read it has today',
    async (roleKey) => {
      for (const [, dep, , call] of DOMAIN_READ_ROUTES) {
        const stub = { execute: jest.fn().mockResolvedValue(Result.ok({})) };
        const c = controllerWith(resolverForRole(roleKey), { [dep]: stub });
        await call(c);
        expect(stub.execute).toHaveBeenCalled();
      }
    },
  );

  it('bug-stats grouped by project additionally needs project.read', async () => {
    const stub = { execute: jest.fn() };
    const c = controllerWith(
      resolverForPermissions([...KEY_MINTER_ONLY, Permission.ISSUE_READ_BUG]),
      { bugStats: stub },
    );

    const err = await c.bugStatsRoute(req, { groupBy: ['project'] } as never).catch((e: Error) => e);
    expect((err as Error).message).toContain('project.read');
    expect(stub.execute).not.toHaveBeenCalled();
  });

  it('bug-stats without the project dimension does not demand project.read', async () => {
    const stub = { execute: jest.fn().mockResolvedValue(Result.ok({})) };
    const c = controllerWith(
      resolverForPermissions([...KEY_MINTER_ONLY, Permission.ISSUE_READ_BUG]),
      { bugStats: stub },
    );

    await c.bugStatsRoute(req, { groupBy: ['status'] } as never);
    expect(stub.execute).toHaveBeenCalled();
  });

  /**
   * Task 11b fix — the *error message* is a read of its own.
   *
   * `didYouMean('team', …)` answers an unresolvable name with the complete
   * list of non-archived team names. A caller holding `cycle.read` but not
   * `team.read` could therefore pass a bogus team to the burndown and get
   * back the workspace's team directory: data the HTTP API refuses them,
   * leaked through the helpfulness of the failure rather than the data path.
   * The gate has to hold the *enumeration*, not just the rows.
   */
  describe('the “did you mean” list is itself a read', () => {
    const cycleOnly = () => resolverForPermissions([...KEY_MINTER_ONLY, Permission.CYCLE_READ]);
    const bugsOnly = () =>
      resolverForPermissions([...KEY_MINTER_ONLY, Permission.ISSUE_READ_BUG]);

    it('burndown with a bogus team name hands back no team directory', async () => {
      const stub = { execute: jest.fn() };
      const c = controllerWith(cycleOnly(), { cycleBurndown: stub });

      const err = await c.cycleBurndownRoute(req, 'C1', 'no-such-team').catch((e: Error) => e);

      expect(stub.execute).not.toHaveBeenCalled();
      expect((err as Error).message).toContain('team.read');
      // `didYouMean` phrases every enumeration this way.
      expect((err as Error).message).not.toContain('Available:');
    });

    it('bug-stats filtered by a bogus team hands back no team directory', async () => {
      const stub = { execute: jest.fn() };
      const c = controllerWith(bugsOnly(), { bugStats: stub });

      const err = await c
        .bugStatsRoute(req, { team: 'no-such-team' } as never)
        .catch((e: Error) => e);

      expect(stub.execute).not.toHaveBeenCalled();
      expect((err as Error).message).toContain('team.read');
      expect((err as Error).message).not.toContain('Available:');
    });

    it.each(['team', 'label'])(
      'bug-stats grouped by %s needs team.read — the names come off the teams',
      async (dimension) => {
        const stub = { execute: jest.fn() };
        const c = controllerWith(bugsOnly(), { bugStats: stub });

        const err = await c
          .bugStatsRoute(req, { groupBy: [dimension] } as never)
          .catch((e: Error) => e);

        expect(stub.execute).not.toHaveBeenCalled();
        expect((err as Error).message).toContain('team.read');
      },
    );

    it('bug-stats without a team dimension or filter does not demand team.read', async () => {
      const stub = { execute: jest.fn().mockResolvedValue(Result.ok({})) };
      const c = controllerWith(bugsOnly(), { bugStats: stub });

      await c.bugStatsRoute(req, { groupBy: ['status', 'severity'] } as never);
      expect(stub.execute).toHaveBeenCalled();
    });

    it.each(['admin', 'product', 'developer'])(
      'seeded %s still reads a team-shaped bug-stats and a burndown',
      async (roleKey) => {
        for (const call of [
          (c: McpController) => c.bugStatsRoute(req, { team: 'Eng', groupBy: ['team', 'label'] } as never),
          (c: McpController) => c.cycleBurndownRoute(req, 'C1', 'Eng'),
        ]) {
          const stub = { execute: jest.fn().mockResolvedValue(Result.ok({})) };
          const c = controllerWith(resolverForRole(roleKey), {
            bugStats: stub,
            cycleBurndown: stub,
          });
          await call(c);
          expect(stub.execute).toHaveBeenCalled();
        }
      },
    );
  });

  /**
   * Task 12, Fix 3 — an MCP issue read is **richer than its HTTP twin**.
   *
   * `McpIssueResponseDto` and `McpIssueDetailResponseDto` both carry
   * `teamName` on every issue they return. The HTTP twin returns no
   * `teamName` at all: the app reads names from `GET /teams`, which is
   * `@Requires(team.read)`. So MCP's issue reads hand back the team directory
   * one issue at a time, and `search_issues`' `didYouMean('team', …)` is only
   * the visible half of it — narrowing the error alone would have left the
   * data path open. Both reads declare `team.read`.
   *
   * The four-way comparison a narrowed read owes: an existing team, a name
   * matching nothing, an archived team and another workspace's team must all
   * answer the same. They do, because the gate runs before a single team is
   * looked up — the message cannot vary with what exists.
   */
  describe('an issue read carries teamName, so it needs team.read', () => {
    const issuesOnly = () =>
      resolverForPermissions([
        ...KEY_MINTER_ONLY,
        Permission.ISSUE_READ_TASK,
        Permission.ISSUE_READ_BUG,
      ]);

    const FOUR_WAY: [label: string, team: string][] = [
      ['an existing team', 'Engineering'],
      ['a name matching nothing', 'no-such-team'],
      ['an archived team', 'Retired Squad'],
      ["another workspace's team", 'Acme Platform'],
    ];

    it.each(FOUR_WAY)(
      'search_issues filtered by %s is refused, enumerating no team',
      async (_label, team) => {
        const stub = { execute: jest.fn() };
        const c = controllerWith(issuesOnly(), { searchIssues: stub });

        const err = await c.search(req, { team } as never).catch((e: Error) => e);

        expect(stub.execute).not.toHaveBeenCalled();
        expect((err as Error).message).toContain('team.read');
        expect((err as Error).message).not.toContain('Available:');
      },
    );

    it('answers all four the same — nothing in the refusal varies with what exists', async () => {
      const messages = new Set<string>();
      for (const [, team] of FOUR_WAY) {
        const c = controllerWith(issuesOnly(), { searchIssues: { execute: jest.fn() } });
        const err = await c.search(req, { team } as never).catch((e: Error) => e);
        messages.add((err as Error).message);
      }
      expect(messages.size).toBe(1);
    });

    it('refuses an unfiltered search too — every row it returns carries teamName', async () => {
      const stub = { execute: jest.fn() };
      const c = controllerWith(issuesOnly(), { searchIssues: stub });

      const err = await c.search(req, {} as never).catch((e: Error) => e);

      expect(stub.execute).not.toHaveBeenCalled();
      expect((err as Error).message).toContain('team.read');
    });

    it('refuses get_issue for the same reason — the detail DTO carries teamName', async () => {
      const stub = { execute: jest.fn() };
      const c = controllerWith(issuesOnly(), { getIssue: stub });

      const err = await c.getOne(req, 'ENG-1').catch((e: Error) => e);

      expect(stub.execute).not.toHaveBeenCalled();
      expect((err as Error).message).toContain('team.read');
    });

    it.each(['listComments', 'listLinks'])(
      'does not demand team.read of %s — neither reply carries a team name',
      async (dep) => {
        const stub = { execute: jest.fn().mockResolvedValue(Result.ok({})) };
        const c = controllerWith(issuesOnly(), { [dep]: stub });

        await (dep === 'listComments' ? c.comments(req, 'ENG-1') : c.links(req, 'ENG-1'));
        expect(stub.execute).toHaveBeenCalled();
      },
    );

    it.each(['admin', 'product', 'developer'])(
      'seeded %s still reads issues — all three hold team.read',
      async (roleKey) => {
        for (const call of [
          (c: McpController) => c.search(req, { team: 'Engineering' } as never),
          (c: McpController) => c.getOne(req, 'ENG-1'),
        ]) {
          const stub = { execute: jest.fn().mockResolvedValue(Result.ok({})) };
          const c = controllerWith(resolverForRole(roleKey), {
            searchIssues: stub,
            getIssue: stub,
          });
          await call(c);
          expect(stub.execute).toHaveBeenCalled();
        }
      },
    );
  });

  it('either issue read admits an issue read — the two kinds are separate permissions', async () => {
    const stub = { execute: jest.fn().mockResolvedValue(Result.ok({})) };
    const c = controllerWith(
      // `team.read` alongside, because an issue read also returns `teamName`
      // (Task 12, Fix 3); this case is about the *kind* pair being an any-of.
      resolverForPermissions([...KEY_MINTER_ONLY, Permission.ISSUE_READ_BUG, Permission.TEAM_READ]),
      { searchIssues: stub },
    );

    await c.search(req, {} as never);
    expect(stub.execute).toHaveBeenCalled();
  });
});

/* ── The JSON-RPC tools ───────────────────────────────────────────────────── */

const actorAt = (scope: ApiKeyScope): McpActor => ({
  tenantId: 't1',
  keyId: 'k1',
  keyName: 'Claude Code',
  userId: 'u1',
  scope,
  clientName: 'claude-code/1.0',
});

interface ToolReply {
  isError?: boolean;
  content: { type: 'text'; text: string }[];
}

async function callTool(
  resolver: PermissionResolver,
  tool: string,
  args: unknown,
  useCases: Record<string, unknown>,
): Promise<ToolReply> {
  const f = Object.create(McpServerFactory.prototype) as McpServerFactory;
  Object.assign(f, { appUrl: 'https://app.example.com', permissions: resolver }, useCases);
  const server = f.create({
    actor: actorAt(ApiKeyScope.READ_ONLY),
    apiUrl: 'https://api.example.com/v1/mcp',
  });
  const registered = (server as unknown as {
    _registeredTools: Record<string, { handler: (a: unknown, e: unknown) => Promise<ToolReply> }>;
  })._registeredTools;
  return registered[tool].handler(args, {});
}

/** Every read tool whose subject is a gated domain. `list_workspace` is gated
 *  per block instead — see the `GetMcpContextUseCase` suite below. */
const DOMAIN_READ_TOOLS: [tool: string, useCase: string, permission: string, args: unknown][] = [
  ['search_issues', 'searchIssues', 'issue.read', { search: 'login' }],
  ['get_issue', 'getIssue', 'issue.read', { issue: 'ENG-1' }],
  ['list_comments', 'listComments', 'issue.read', { issue: 'ENG-1' }],
  ['list_links', 'listLinks', 'issue.read', { issue: 'ENG-1' }],
  ['list_backlog_items', 'listBacklogItems', 'roadmap.read', {}],
  ['get_backlog_item', 'getBacklogItem', 'roadmap.read', { item: 'RM-1' }],
  ['list_backlog_item_comments', 'listBacklogItemComments', 'roadmap.read', { item: 'RM-1' }],
  ['list_cycles', 'listCycles', 'cycle.read', { team: 'Eng' }],
  ['get_cycle_burndown', 'cycleBurndown', 'cycle.read', { team: 'Eng', cycle: 'C1' }],
  ['get_team_velocity', 'velocity', 'cycle.read', { team: 'Eng' }],
  ['get_bug_stats', 'bugStats', 'issue.read.bug', {}],
  ['list_members', 'listMembers', 'user.read', {}],
];

describe('MCP tools — a read needs the domain permission, not just mcp.read', () => {
  it.each(DOMAIN_READ_TOOLS)(
    '%s is refused for apikey.manage + mcp.read alone',
    async (tool, useCase, permission, args) => {
      const stub = { execute: jest.fn() };
      const reply = await callTool(resolverForPermissions(KEY_MINTER_ONLY), tool, args, {
        [useCase]: stub,
      });

      expect(stub.execute).not.toHaveBeenCalled();
      expect(reply.isError).toBe(true);
      expect(reply.content[0].text).toContain(permission);
    },
  );

  it('get_cycle_burndown refuses to enumerate teams for a cycle.read-only caller', async () => {
    const stub = { execute: jest.fn() };
    const reply = await callTool(
      resolverForPermissions([...KEY_MINTER_ONLY, Permission.CYCLE_READ]),
      'get_cycle_burndown',
      { team: 'no-such-team', cycle: 'C1' },
      { cycleBurndown: stub },
    );

    expect(stub.execute).not.toHaveBeenCalled();
    expect(reply.content[0].text).toContain('team.read');
    expect(reply.content[0].text).not.toContain('Available:');
  });

  it('get_bug_stats refuses to enumerate teams for an issue.read.bug-only caller', async () => {
    const stub = { execute: jest.fn() };
    const reply = await callTool(
      resolverForPermissions([...KEY_MINTER_ONLY, Permission.ISSUE_READ_BUG]),
      'get_bug_stats',
      { team: 'no-such-team' },
      { bugStats: stub },
    );

    expect(stub.execute).not.toHaveBeenCalled();
    expect(reply.content[0].text).toContain('team.read');
    expect(reply.content[0].text).not.toContain('Available:');
  });

  it.each(['admin', 'product', 'developer'])(
    'seeded %s keeps every MCP read tool it has today',
    async (roleKey) => {
      for (const [tool, useCase, , args] of DOMAIN_READ_TOOLS) {
        const stub = { execute: jest.fn().mockResolvedValue(Result.fail('stop here')) };
        await callTool(resolverForRole(roleKey), tool, args, { [useCase]: stub });
        expect(stub.execute).toHaveBeenCalled();
      }
    },
  );
});

/* ── list_workspace, block by block ───────────────────────────────────────── */

describe('GetMcpContextUseCase — each block needs its own read permission', () => {
  const actor = actorAt(ApiKeyScope.READ_ONLY);

  function useCaseFor(permissions: Permission[]) {
    const getTeams = jest.fn().mockResolvedValue(
      Result.ok([
        {
          id: { toString: () => 'team-1' },
          name: 'Eng',
          issueType: 'task',
          isDefault: true,
          archived: false,
          statuses: [{ key: 'todo', name: 'To do' }],
        },
      ]),
    );
    const getRoadmaps = jest.fn().mockResolvedValue(
      Result.ok([{ id: { toString: () => 'rm-1' }, title: 'H1', items: [], columns: [] }]),
    );
    const findByTenant = jest.fn().mockResolvedValue({
      data: [{ id: { toString: () => 'u2' }, name: 'Ada', email: 'ada@example.com' }],
    });
    const uc = new GetMcpContextUseCase(
      { execute: getTeams } as never,
      { execute: getRoadmaps } as never,
      { findByTenant, findById: async () => ({ name: 'Me', email: 'me@example.com' }) } as never,
      resolverForPermissions(permissions),
    );
    return { uc, getTeams, getRoadmaps, findByTenant };
  }

  it('drops teams — and never queries them — without team.read', async () => {
    const { uc, getTeams } = useCaseFor(KEY_MINTER_ONLY);
    const ctx = (await uc.execute({ actor })).getValue();

    expect(ctx.teams).toEqual([]);
    expect(ctx.teamsRestricted).toBe(true);
    expect(getTeams).not.toHaveBeenCalled();
  });

  it('drops roadmaps — and never queries them — without roadmap.read', async () => {
    const { uc, getRoadmaps } = useCaseFor(KEY_MINTER_ONLY);
    const ctx = (await uc.execute({ actor })).getValue();

    expect(ctx.roadmaps).toEqual([]);
    expect(ctx.roadmapsRestricted).toBe(true);
    expect(getRoadmaps).not.toHaveBeenCalled();
  });

  it('is a partial answer, not an error — a caller with one read still gets that block', async () => {
    const { uc } = useCaseFor([...KEY_MINTER_ONLY, Permission.TEAM_READ]);
    const ctx = (await uc.execute({ actor })).getValue();

    expect(ctx.teams).toHaveLength(1);
    expect(ctx.teamsRestricted).toBe(false);
    expect(ctx.roadmapsRestricted).toBe(true);
    expect(ctx.peopleRestricted).toBe(true);
  });

  it.each(DEFAULT_ROLES.filter((r) => r.permissions.includes(Permission.MCP_READ)))(
    'seeded role "$key" still sees every block',
    async (role) => {
      const { uc } = useCaseFor(role.permissions);
      const ctx = (await uc.execute({ actor })).getValue();

      expect(ctx.teamsRestricted).toBe(false);
      expect(ctx.roadmapsRestricted).toBe(false);
      expect(ctx.peopleRestricted).toBe(false);
    },
  );
});

/* ── The kinds an issue read may actually see ─────────────────────────────── */

describe('MCP issue reads narrow by the owner’s readable kinds', () => {
  it('search_issues passes only the kinds the owner may read', async () => {
    const getIssues = jest.fn().mockResolvedValue(Result.ok({ data: [] }));
    const { McpSearchIssuesUseCase } = await import('@application/mcp/use-cases');
    const uc = new McpSearchIssuesUseCase(
      { execute: async () => Result.ok([]) } as never,
      { execute: getIssues } as never,
      { execute: async () => Result.ok([]) } as never,
      {} as never,
      {} as never, // users — read only for an `assignee` filter
      resolverForPermissions([Permission.MCP_READ, Permission.ISSUE_READ_BUG]),
    );

    await uc.execute({ actor: actorAt(ApiKeyScope.READ_ONLY), dto: {} as never });

    expect(getIssues).toHaveBeenCalledWith(
      expect.objectContaining({ readableKinds: [IssueKind.BUG] }),
    );
  });
});
