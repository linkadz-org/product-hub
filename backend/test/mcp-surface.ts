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
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ApiKeyScope } from '../src/application/api-keys/domain/api-key.enums';
import type { McpActor } from '../src/application/mcp/use-cases';
import { McpController } from '../src/presentation/mcp/mcp.controller';
import { McpPresentationModule } from '../src/presentation/mcp/mcp.module';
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
  /** Which class mounts it — four of them share the `mcp` prefix. */
  controller: string;
}

/** The URL prefix the whole MCP surface lives under. */
const MCP_PREFIX = 'mcp';

type ControllerClass = new (...args: never[]) => unknown;

/** Thrown rather than returning an empty set: a derivation that silently
 *  finds nothing is a green suite over an ungated surface, which is the one
 *  failure mode this file exists to prevent. */
const broken = (why: string): never => {
  throw new Error(
    `mcp-surface derivation failed: ${why}. The framework metadata this reads ` +
      '(Nest @Module/@Controller, the MCP SDK registry) has moved — fix the ' +
      'derivation rather than letting the gate specs pass on an empty set.',
  );
};

/** Nest stores a path as a string or an array of aliases; one segment is
 *  enough to name the route. */
const firstPath = (value: unknown): string =>
  (Array.isArray(value) ? value[0] : (value as string | undefined)) ?? '';

/**
 * Every class the MCP module mounts under the `mcp` prefix.
 *
 * Deriving from `McpController` alone answered "did you gate the routes on
 * this class", not "on this URL prefix" — and four classes carry
 * `@Controller('mcp')`: the REST mirror, the JSON-RPC transport
 * (`McpHttpController`), the ticket upload route (`McpUploadsController`)
 * and the JWT event feed (`McpEventsController`). An eleventh `@Get` added
 * to any of them tomorrow has to be classified, not just one of them.
 */
export function mcpControllers(): ControllerClass[] {
  const declared = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, McpPresentationModule) as
    | ControllerClass[]
    | undefined;
  if (!Array.isArray(declared) || declared.length === 0) {
    broken('McpPresentationModule declares no controllers');
  }
  const mounted = (declared as ControllerClass[]).filter(
    (c) => firstPath(Reflect.getMetadata(PATH_METADATA, c)) === MCP_PREFIX,
  );
  // `McpController` is the surface every gate spec calls into; if the prefix
  // filter no longer finds it, the filter is what broke.
  if (!mounted.includes(McpController as unknown as ControllerClass)) {
    broken(`no @Controller('${MCP_PREFIX}') class matched — McpController was not among them`);
  }
  return mounted;
}

/** Every route one controller declares, read off the decorator metadata Nest
 *  itself routes on. */
function routesOf(controller: ControllerClass): McpRouteRef[] {
  const proto = controller.prototype as unknown as Record<string, unknown>;
  const base = firstPath(Reflect.getMetadata(PATH_METADATA, controller));

  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor')
    .flatMap((handler) => {
      const fn = proto[handler];
      if (typeof fn !== 'function') return [];
      const verb = Reflect.getMetadata(METHOD_METADATA, fn) as number | undefined;
      if (verb === undefined) return [];
      const method = METHOD_NAME[verb] ?? `M${verb}`;
      const path = firstPath(Reflect.getMetadata(PATH_METADATA, fn));
      // A bare `@Get()` stores '/' — joined naively that reads `/mcp//`.
      const segments = [base, path].map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean);
      const signature = `${method} /${segments.join('/')}`;
      return [{ signature, handler, method, controller: controller.name }];
    });
}

/**
 * Every route mounted under `/mcp`, whichever class declares it — so a
 * handler left out of a spec's list is visible here, and one that was
 * renamed cannot quietly drop out.
 */
export function mcpRoutes(): McpRouteRef[] {
  const routes = mcpControllers().flatMap((c) => {
    const found = routesOf(c);
    // A controller with no routes at all means the method metadata moved,
    // not that someone mounted an empty class.
    if (!found.length) broken(`${c.name} declares no routes`);
    return found;
  });
  if (!routes.length) broken('no routes derived from the mcp controllers');
  return routes;
}

/** The read surface — every `@Get` under the prefix, derived. */
export const mcpReadRoutes = (): McpRouteRef[] => mcpRoutes().filter((r) => r.method === 'GET');

/**
 * The `@Get`s under `/mcp` that are **not** part of the API-key REST mirror,
 * with why. The gate specs enumerate `McpController`'s reads and call each
 * one; these two cannot be called that way and are gated elsewhere, so they
 * are classified here — once, for both specs — rather than being invisible
 * to the derivation.
 *
 * Adding a row here is a deliberate act of classification: it says "this URL
 * is not an API-key read, and here is what does gate it".
 */
export const NON_MIRROR_READS: { signature: string; controller: string; why: string }[] = [
  {
    signature: 'GET /mcp',
    controller: 'McpHttpController',
    why:
      'The JSON-RPC transport itself (the SSE stream of an open session). It ' +
      'carries no data of its own — every read it serves goes through a tool, ' +
      'and the tools are gated in mcp-server.factory.ts.',
  },
  {
    signature: 'GET /mcp/events',
    controller: 'McpEventsController',
    why:
      'The MCP history feed, read by the web app over JWT — not an API-key ' +
      'surface. Gated by the global JwtAuthGuard plus @Requires(mcp.read).',
  },
];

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

/**
 * An `McpController` with real gates and stubbed use-cases.
 *
 * Built **by field name**, not by constructor position. A positional list of
 * the twenty-four collaborators had to be kept in step with the constructor
 * by hand, in three files, and a reorder would have misaligned every stub
 * silently — the same class of problem the route derivation above exists to
 * remove. Nest declares each collaborator as a parameter property, so the
 * field names are the contract; assigning them onto the prototype needs no
 * list at all, and a renamed field fails loudly at the call site that names
 * it.
 *
 * The resolver is the caller's — a real `PermissionResolver`, never a
 * boolean stub, so a spec exercises the same resolution production does.
 */
export function mcpControllerWith(
  permissions: unknown,
  stubs: Record<string, unknown>,
): McpController {
  const controller = Object.create(McpController.prototype) as McpController;
  Object.assign(controller, stubs, { permissions });
  // A mistyped stub key would otherwise leave the collaborator `undefined`
  // and the refusal assertions would pass for the wrong reason.
  return new Proxy(controller, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (value === undefined && typeof prop === 'string' && !(prop in McpController.prototype)) {
        // `then` is probed by the runtime when a value is awaited; it is not
        // a missing collaborator.
        if (prop === 'then') return undefined;
        broken(`no stub provided for McpController's '${prop}' collaborator`);
      }
      return value;
    },
  }) as McpController;
}
