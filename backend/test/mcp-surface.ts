/**
 * The MCP attack surface, **derived from the code** rather than typed out.
 *
 * Task 11b, Item B. `mcp-permission-gate.spec.ts` and `mcp-read-gate.spec.ts`
 * enumerate the surfaces they test as hand-maintained arrays, guarded by a
 * hardcoded `expect(READ_ROUTES).toHaveLength(10)`. That is the exact failure
 * mode those files exist to defend against: add an eleventh `@Get` to
 * `McpController` tomorrow and every test still passes with the new route
 * ungated, because nothing ties the list to the controller.
 *
 * So the sets come from the framework's own metadata — Nest's
 * `METHOD_METADATA` / `PATH_METADATA` for the REST mirror, the MCP SDK's
 * registry for the tools — and each spec asserts its enumeration *equals*
 * the derived set. A new surface then fails the build until someone
 * classifies it, which is the point: the failure names the route or tool, so
 * the person adding it has to say what gates it.
 *
 * Lives under `test/` so it never reaches `dist` (excluded by
 * `tsconfig.build.json`), and is imported only by specs.
 */
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ApiKeyScope } from '../src/application/api-keys/domain/api-key.enums';
import type { McpActor } from '../src/application/mcp/use-cases';
import { McpController } from '../src/presentation/mcp/mcp.controller';
import { McpServerFactory } from '../src/presentation/mcp/mcp-server.factory';

const METHOD_NAME: Record<number, string> = {
  [RequestMethod.GET]: 'GET',
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.DELETE]: 'DELETE',
  [RequestMethod.PATCH]: 'PATCH',
};

export interface McpRouteRef {
  /** `GET /mcp/issues/:issue` — how the specs name a route. */
  signature: string;
  /** The controller method, so a spec can call the handler it found. */
  handler: string;
  method: string;
}

/** Nest stores a path as a string or an array of aliases; one segment is
 *  enough to name the route. */
const firstPath = (value: unknown): string =>
  (Array.isArray(value) ? value[0] : (value as string | undefined)) ?? '';

/**
 * Every route `McpController` declares, read off the decorator metadata Nest
 * itself routes on — so a handler that exists but was left out of a spec's
 * list is visible here, and one that was renamed cannot quietly drop out.
 */
export function mcpRoutes(): McpRouteRef[] {
  const proto = McpController.prototype as unknown as Record<string, unknown>;
  const base = firstPath(Reflect.getMetadata(PATH_METADATA, McpController));

  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor')
    .flatMap((handler) => {
      const fn = proto[handler];
      if (typeof fn !== 'function') return [];
      const verb = Reflect.getMetadata(METHOD_METADATA, fn) as number | undefined;
      if (verb === undefined) return [];
      const method = METHOD_NAME[verb] ?? `M${verb}`;
      const path = firstPath(Reflect.getMetadata(PATH_METADATA, fn));
      const signature = `${method} /${[base, path].filter(Boolean).join('/')}`;
      return [{ signature, handler, method }];
    });
}

/** The REST mirror's read surface — every `@Get`, derived. */
export const mcpReadRoutes = (): McpRouteRef[] => mcpRoutes().filter((r) => r.method === 'GET');

export interface McpToolRef {
  name: string;
  /** `readOnlyHint` is what the tool tells its client it is; a read gate that
   *  disagrees with it is itself a bug worth failing on. */
  readOnly: boolean;
  destructive: boolean;
}

/**
 * Every tool `McpServerFactory` registers, read back out of the SDK's own
 * registry — the same list a connected client is shown. `create()` only
 * *reads* its injected use-cases inside the tool callbacks, so registration
 * needs the prototype alone, not twenty collaborators.
 */
export function mcpTools(): McpToolRef[] {
  const actor: McpActor = {
    tenantId: 't1',
    keyId: 'k1',
    keyName: 'CI',
    userId: 'u1',
    scope: ApiKeyScope.READ_ONLY,
    clientName: 'ci/1.0',
  };
  const factory = Object.create(McpServerFactory.prototype) as McpServerFactory;
  const server = factory.create({ actor, apiUrl: 'https://api.example.com/v1/mcp' });
  const registered = (
    server as unknown as {
      _registeredTools: Record<
        string,
        { annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }
      >;
    }
  )._registeredTools;

  return Object.entries(registered).map(([name, tool]) => ({
    name,
    readOnly: tool.annotations?.readOnlyHint === true,
    destructive: tool.annotations?.destructiveHint === true,
  }));
}

/** The JSON-RPC read surface — every tool that declares `readOnlyHint`. */
export const mcpReadTools = (): string[] =>
  mcpTools()
    .filter((t) => t.readOnly)
    .map((t) => t.name);

/** `McpController`'s collaborators, in constructor order. */
export const MCP_CONTROLLER_DEPS = [
  'getContext', 'createIssue', 'getIssue', 'updateIssue', 'setStatus', 'deleteIssue',
  'listComments', 'addComment', 'updateComment', 'deleteComment', 'createBacklogItem',
  'createDoc', 'updateDoc', 'searchIssues', 'listBacklogItems', 'linkIssues', 'listLinks',
  'unlinkIssues', 'listCycles', 'cycleBurndown', 'velocity', 'bugStats', 'uploadFile',
  'createUploadUrl',
] as const;

export type McpDepName = (typeof MCP_CONTROLLER_DEPS)[number];

/**
 * An `McpController` with real gates and stubbed use-cases. The resolver is
 * the caller's — a real `PermissionResolver`, never a boolean stub, so a
 * spec exercises the same resolution production does.
 */
export function mcpControllerWith(
  permissions: unknown,
  stubs: Partial<Record<McpDepName, unknown>>,
): McpController {
  const args = MCP_CONTROLLER_DEPS.map((d) => stubs[d] ?? { execute: jest.fn() });
  return new (McpController as unknown as new (...a: unknown[]) => McpController)(
    ...args,
    permissions,
  );
}
