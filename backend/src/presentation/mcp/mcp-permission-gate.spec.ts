/**
 * The MCP write tools resolve the KEY OWNER's permission, not just the key's
 * scope.
 *
 * Why this file exists: a key's `scope` has three tiers (read / read-write /
 * read-write-delete) and the tools were gated on that alone. Three tiers
 * cannot express a 44-permission catalogue, so the scope gate let a seeded
 * `developer` — who holds `apikey.manage` but neither `doc.write` nor
 * `roadmap.write` — mint a key in Settings, point an MCP client at it, and
 * create docs and roadmap backlog items the HTTP API answers with a 403.
 *
 * Scope stays the coarse outer gate; the owner's permission is the inner one.
 * Both must pass, and the permission is resolved fresh on every call through
 * the real `PermissionResolver` (so revoking a role shrinks a live key).
 */
import { Result } from '@shared/logic/result';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';
import { ApiKeyScope } from '@application/api-keys/domain/api-key.enums';
import type { McpActor } from '@application/mcp/use-cases';
import { McpServerFactory } from './mcp-server.factory';
import { mcpControllerWith, mcpReadTools, mcpTools } from '../../../test/mcp-surface';

/** A real resolver over the seeded catalogue — never a boolean stub. */
function resolverFor(roleKey: string): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => roleKey } as never,
    {
      findByKey: async (_tenantId: string, key: string) =>
        DEFAULT_ROLES.find((r) => r.key === key) ?? (key === NO_LINKS.key ? NO_LINKS : null),
    } as never,
  );
}

/** A live custom role that reads issues over MCP but holds no `issuelink.write`.
 *  (An *unknown* key would resolve to nothing at all, which now answers "no
 *  longer has access" — a different refusal from the one under test.) */
const NO_LINKS = {
  key: 'no-links',
  permissions: [Permission.MCP_READ, Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG, Permission.TEAM_READ],
};

const actorAt = (scope: ApiKeyScope): McpActor => ({
  tenantId: 't1',
  keyId: 'k1',
  keyName: 'Claude Code',
  userId: 'u-dev',
  scope,
  clientName: 'claude-code/1.0',
});

interface ToolReply {
  isError?: boolean;
  content: { type: 'text'; text: string }[];
}

/** Calls one registered tool on a factory whose only real collaborators are
 *  the resolver and the single use-case under test. */
async function callTool(
  roleKey: string,
  tool: string,
  args: unknown,
  useCases: Record<string, unknown>,
  scope: ApiKeyScope = ApiKeyScope.READ_WRITE_DELETE,
): Promise<ToolReply> {
  const f = Object.create(McpServerFactory.prototype) as McpServerFactory;
  Object.assign(f, { appUrl: 'https://app.example.com', permissions: resolverFor(roleKey) }, useCases);
  const server = f.create({ actor: actorAt(scope), apiUrl: 'https://api.example.com/v1/mcp' });
  const registered = (server as unknown as {
    _registeredTools: Record<string, { handler: (a: unknown, e: unknown) => Promise<ToolReply> }>;
  })._registeredTools;
  return registered[tool].handler(args, {});
}

/** Every read tool the factory registers, with a use-case stub name and
 *  arguments good enough to reach the gate. Asserted against the factory's
 *  own registry above, so it cannot fall behind `create()`. */
const READ_TOOLS: [tool: string, useCase: string, args: unknown][] = [
  ['list_workspace', 'getContext', {}],
  ['list_members', 'listMembers', {}],
  ['search_issues', 'searchIssues', { q: 'login' }],
  ['get_issue', 'getIssue', { issue: 'ENG-1' }],
  ['list_comments', 'listComments', { issue: 'ENG-1' }],
  ['list_backlog_items', 'listBacklogItems', {}],
  ['get_backlog_item', 'getBacklogItem', { item: 'RM-1' }],
  ['list_backlog_item_comments', 'listBacklogItemComments', { item: 'RM-1' }],
  ['list_links', 'listLinks', { issue: 'ENG-1' }],
  ['list_cycles', 'listCycles', { team: 'Eng' }],
  ['get_cycle_burndown', 'cycleBurndown', { team: 'Eng', cycle: 'C1' }],
  ['get_team_velocity', 'velocity', { team: 'Eng' }],
  ['get_bug_stats', 'bugStats', {}],
];

/**
 * Every tool, classified by the gate it goes through. Hand-written — only a
 * person can say which gate a tool *should* have — but checked against the
 * factory's own registry below, so a new tool cannot slip in unclassified.
 */
const WRITE_TOOLS: [tool: string, useCase: string][] = [
  ['upload_file', 'uploadFile'],
  ['create_upload_url', 'createUploadUrl'],
  ['create_issue', 'createIssue'],
  ['update_issue', 'updateIssue'],
  ['set_issue_status', 'setStatus'],
  ['add_comment', 'addComment'],
  ['update_comment', 'updateComment'],
  ['create_backlog_item', 'createBacklogItem'],
  ['update_backlog_item', 'updateBacklogItem'],
  ['add_backlog_item_comment', 'addBacklogItemComment'],
  ['update_backlog_item_comment', 'updateBacklogItemComment'],
  ['create_doc', 'createDoc'],
  ['update_doc', 'updateDoc'],
  ['link_issues', 'linkIssues'],
  ['update_member_profile', 'updateMemberProfile'],
];

/**
 * Tools behind `gatedDelete` — the delete scope on top of the permission.
 *
 * `unlink_issues` is here (Task 11b, Item C). Removing a relation destroys no
 * issue, which is why it was a write, but it *is* an outright removal that
 * leaves no record of the two issues it joined — the link row is hard-deleted
 * with no activity-log entry, and the MCP event stores only the opaque link
 * id. Nobody can put it back who did not already know it was there. A
 * `read-write` key is one whose holder explicitly declined delete access, and
 * "this key removes nothing" has to hold for it to mean anything.
 */
const DELETE_TOOLS: [tool: string, useCase: string][] = [
  ['delete_issue', 'deleteIssue'],
  ['delete_comment', 'deleteComment'],
  ['delete_backlog_item', 'deleteBacklogItem'],
  ['delete_backlog_item_comment', 'deleteBacklogItemComment'],
  ['unlink_issues', 'unlinkIssues'],
];

describe('MCP tools — the classification is the whole tool surface', () => {
  it('every registered tool is classified as a read, a write or a delete', () => {
    const derived = mcpTools().map((t) => t.name).sort();
    const classified = [
      ...READ_TOOLS.map(([t]) => t),
      ...WRITE_TOOLS.map(([t]) => t),
      ...DELETE_TOOLS.map(([t]) => t),
    ].sort();

    // Equality both ways: a tool added to the factory and forgotten here
    // fails the build naming itself, and a tool left here after the factory
    // dropped it fails too. A hardcoded count catches neither.
    expect(classified).toEqual(derived);
  });

  it('the read enumeration matches the tools that declare readOnlyHint', () => {
    // The annotation is what a connected client is shown. A tool that says
    // it is read-only but is gated as a write (or the reverse) is a bug in
    // one of the two, and this is where it surfaces.
    expect(READ_TOOLS.map(([t]) => t).sort()).toEqual(mcpReadTools().sort());
  });

  it('the derivation actually ran — an empty registry must not read as clean', () => {
    expect(mcpTools().length).toBeGreaterThan(20);
  });
});

/**
 * Classification is not gating.
 *
 * The read side is exercised exhaustively (`it.each(READ_TOOLS)` below), so
 * a read tool that forgot its gate fails. The write side was spot-checked:
 * adding a tool to `WRITE_TOOLS` and forgetting to wrap it in `gated` /
 * `gatedDelete` left every test green, because nothing asserted that each
 * classified write actually goes through a gate. These two `it.each`
 * blocks close that — the scope tier is the one gate every write shares, so
 * it is the one a missing wrapper cannot fake.
 */
describe('MCP write tools — every classified write really is gated', () => {
  it.each(WRITE_TOOLS)(
    '%s is refused for a read-only key, before the use-case runs',
    async (tool, useCase) => {
      const stub = { execute: jest.fn() };
      // `admin` holds every permission, so the ONLY thing that can refuse
      // here is the scope gate — i.e. the wrapper being present at all.
      const reply = await callTool('admin', tool, {}, { [useCase]: stub }, ApiKeyScope.READ_ONLY);

      expect(stub.execute).not.toHaveBeenCalled();
      expect(reply.isError).toBe(true);
      expect(reply.content[0].text).toContain('read-only');
    },
  );

  it.each(DELETE_TOOLS)(
    '%s is refused for a read-write key — a delete needs the higher tier',
    async (tool, useCase) => {
      const stub = { execute: jest.fn() };
      const reply = await callTool('admin', tool, {}, { [useCase]: stub }, ApiKeyScope.READ_WRITE);

      expect(stub.execute).not.toHaveBeenCalled();
      expect(reply.isError).toBe(true);
      expect(reply.content[0].text).toContain('delete');
    },
  );

  it.each([...WRITE_TOOLS, ...DELETE_TOOLS])(
    '%s still runs for an admin on a read-write-delete key',
    async (tool, useCase) => {
      // Without this the refusals above would also pass for a tool that
      // refuses everyone.
      const stub = { execute: jest.fn().mockResolvedValue(Result.fail('stop here')) };
      await callTool('admin', tool, {}, { [useCase]: stub });
      expect(stub.execute).toHaveBeenCalled();
    },
  );
});

describe('MCP write tools — key owner permission', () => {
  describe('a seeded developer (apikey.manage, no doc.write, no roadmap.write)', () => {
    it('cannot create a doc through MCP, the way POST /docs refuses them', async () => {
      const createDoc = { execute: jest.fn() };
      const reply = await callTool('developer', 'create_doc', { title: 'PRD' }, { createDoc });

      expect(createDoc.execute).not.toHaveBeenCalled();
      expect(reply.isError).toBe(true);
      expect(reply.content[0].text).toContain('doc.write');
    });

    it('cannot edit a doc page through MCP', async () => {
      const updateDoc = { execute: jest.fn() };
      const reply = await callTool(
        'developer',
        'update_doc',
        { doc: 'DOC-1', content: '<p>hi</p>' },
        { updateDoc },
      );

      expect(updateDoc.execute).not.toHaveBeenCalled();
      expect(reply.isError).toBe(true);
      expect(reply.content[0].text).toContain('doc.write');
    });

    it('cannot create a roadmap backlog item through MCP', async () => {
      const createBacklogItem = { execute: jest.fn() };
      const reply = await callTool(
        'developer',
        'create_backlog_item',
        { title: 'Idea' },
        { createBacklogItem },
      );

      expect(createBacklogItem.execute).not.toHaveBeenCalled();
      expect(reply.isError).toBe(true);
      expect(reply.content[0].text).toContain('roadmap.write');
    });

    it('keeps the issue writes it genuinely holds', async () => {
      const createIssue = {
        execute: jest.fn().mockResolvedValue(
          Result.ok({ shortId: 'ENG-1', title: 'Bug', kind: 'bug', teamName: 'Eng', status: 'todo', assigneeNames: [], link: '/i/1' }),
        ),
      };
      const reply = await callTool('developer', 'create_issue', { title: 'Bug' }, { createIssue });

      expect(createIssue.execute).toHaveBeenCalled();
      expect(reply.isError).toBeFalsy();
    });
  });

  describe('a seeded admin', () => {
    it('still writes docs through MCP', async () => {
      const createDoc = {
        execute: jest.fn().mockResolvedValue(Result.ok({ title: 'PRD', tags: [], link: '/docs/1' })),
      };
      const reply = await callTool('admin', 'create_doc', { title: 'PRD' }, { createDoc });

      expect(createDoc.execute).toHaveBeenCalled();
      expect(reply.isError).toBeFalsy();
    });
  });

  describe('unlinking is destructive — it needs the delete scope (Item C)', () => {
    const unlinkIssues = () => ({ execute: jest.fn().mockResolvedValue(Result.ok({ linkId: 'l1' })) });

    it('a read-write key may not unlink, the way it may not delete an issue', async () => {
      const stub = unlinkIssues();
      const reply = await callTool(
        'admin',
        'unlink_issues',
        { link: 'l1' },
        { unlinkIssues: stub },
        ApiKeyScope.READ_WRITE,
      );

      expect(stub.execute).not.toHaveBeenCalled();
      expect(reply.isError).toBe(true);
      expect(reply.content[0].text).toContain('delete');
    });

    it('a read-write-delete key still unlinks', async () => {
      const stub = unlinkIssues();
      await callTool('admin', 'unlink_issues', { link: 'l1' }, { unlinkIssues: stub });
      expect(stub.execute).toHaveBeenCalled();
    });

    it('the permission is unchanged — issuelink.write, as DELETE /issue-links declares', async () => {
      // Only the key's scope tier moved. A role that may link may still unlink,
      // so no seeded role's capability changed; `guest` holds `issuelink.write`
      // through COMMON_SIX and keeps it.
      const stub = unlinkIssues();
      const reply = await callTool('guest', 'unlink_issues', { link: 'l1' }, { unlinkIssues: stub });

      expect(reply.content[0].text).not.toContain('issuelink.write');
      expect(stub.execute).toHaveBeenCalled();
    });

    it('the REST mirror moved with it — DELETE /mcp/links/:link needs the same scope', async () => {
      // Both MCP surfaces or neither: gating only the tool leaves the hole one
      // `curl` away, which is how the REST mirror was missed in Task 5b.
      const stub = unlinkIssues();
      const req = {
        apiAuth: {
          tenantId: 't1',
          name: 'Claude Code',
          keyId: 'k1',
          userId: 'u1',
          scope: ApiKeyScope.READ_WRITE,
        },
        headers: {},
      } as never;
      const c = mcpControllerWith(resolverFor('admin'), { unlinkIssues: stub });

      await expect(c.unlink(req, 'l1')).rejects.toThrow(/delete/);
      expect(stub.execute).not.toHaveBeenCalled();
    });

    it('a role without issuelink.write is still refused by name', async () => {
      const stub = unlinkIssues();
      const reply = await callTool(
        'no-links',
        'unlink_issues',
        { link: 'l1' },
        { unlinkIssues: stub },
      );

      expect(stub.execute).not.toHaveBeenCalled();
      expect(reply.content[0].text).toContain('issuelink.write');
    });
  });

  describe('scope is still the outer gate', () => {
    it('refuses a read-only key held by an admin before it ever resolves a permission', async () => {
      const createDoc = { execute: jest.fn() };
      const reply = await callTool(
        'admin',
        'create_doc',
        { title: 'PRD' },
        { createDoc },
        ApiKeyScope.READ_ONLY,
      );

      expect(createDoc.execute).not.toHaveBeenCalled();
      expect(reply.content[0].text).toContain('read-only');
    });
  });
});

/**
 * The read side (Task 11, Item C). Task 5b closed the write escalation and
 * deliberately left reads alone, so **no MCP read checked `mcp.read` at all**
 * — the permission `OPEN_READS_DENIED` explicitly withholds from `tester` and
 * `guest`. Every read tool registered by the factory is enumerated here by
 * hand rather than trusted from a list; that enumeration is the only thing
 * that catches a tool nobody remembered to gate.
 */
describe('MCP read tools — key owner mcp.read', () => {
  it.each(READ_TOOLS)(
    '%s is refused for an owner without mcp.read, before the use-case runs',
    async (tool, useCase, args) => {
      const stub = { execute: jest.fn() };
      // `guest` holds no `mcp.read` (OPEN_READS_DENIED) — the shape a custom
      // role with `apikey.manage` and no `mcp.read` would have.
      const reply = await callTool('guest', tool, args, { [useCase]: stub });

      expect(stub.execute).not.toHaveBeenCalled();
      expect(reply.isError).toBe(true);
      expect(reply.content[0].text).toContain('mcp.read');
    },
  );

  it.each(READ_TOOLS)('%s still runs for a seeded developer (holds mcp.read)', async (tool, useCase, args) => {
    const stub = { execute: jest.fn().mockResolvedValue(Result.fail('stop here')) };
    const reply = await callTool('developer', tool, args, { [useCase]: stub });

    // Past the gate: the use-case was reached. Its own failure is not this
    // test's business, only that `mcp.read` did not stand in the way.
    expect(stub.execute).toHaveBeenCalled();
    expect(reply.content[0].text).not.toContain('mcp.read');
  });

  it('a read-only key is NOT refused — scope is a write gate, not a read one', async () => {
    const getContext = { execute: jest.fn().mockResolvedValue(Result.fail('stop here')) };
    await callTool('admin', 'list_workspace', {}, { getContext }, ApiKeyScope.READ_ONLY);
    expect(getContext.execute).toHaveBeenCalled();
  });

  it.each(['admin', 'product', 'developer'])(
    'seeded %s keeps every MCP read it has today',
    async (roleKey) => {
      for (const [tool, useCase, args] of READ_TOOLS) {
        const stub = { execute: jest.fn().mockResolvedValue(Result.fail('stop here')) };
        await callTool(roleKey, tool, args, { [useCase]: stub });
        expect(stub.execute).toHaveBeenCalled();
      }
    },
  );
});
