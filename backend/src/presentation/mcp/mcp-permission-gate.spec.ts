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
import { PermissionResolver } from '@core/presentation/permission-resolver.service';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';
import { ApiKeyScope } from '@application/api-keys/domain/api-key.enums';
import type { McpActor } from '@application/mcp/use-cases';
import { McpServerFactory } from './mcp-server.factory';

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
