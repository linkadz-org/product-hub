import { Result } from '@shared/logic/result';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@core/presentation/permission-resolver.service';
import { ApiKeyScope } from '@application/api-keys/domain/api-key.enums';
import type { McpActor } from '@application/mcp/use-cases';

/**
 * The write/delete gate for MCP. A key's `scope` is a ceiling independent of its
 * owner's role: `read-only` may not write, and only `read-write-delete` may
 * delete. A blocked call comes back as guidance ("regenerate with write
 * access"), not a "not found" that would send an assistant chasing the wrong
 * problem.
 *
 * Kept in its own file — no MCP-SDK imports — so both the JSON-RPC factory and
 * the REST mirror can share it, and so it is unit-testable on its own.
 */
export function assertCanWrite(actor: McpActor): Result<void> {
  return actor.scope === ApiKeyScope.READ_ONLY
    ? Result.fail('This key is read-only — regenerate it with write access in Settings')
    : Result.ok();
}

export function assertCanDelete(actor: McpActor): Result<void> {
  return actor.scope === ApiKeyScope.READ_WRITE_DELETE
    ? Result.ok()
    : Result.fail('This key cannot delete — regenerate it with delete access in Settings');
}

/**
 * The *inner* gate: what the key OWNER may do, resolved from the database on
 * every call.
 *
 * A key's `scope` has three tiers and the permission catalogue has 44 entries,
 * so no scope — however it was capped at mint time — can express "may write
 * issues but not docs". Gating MCP on scope alone is what let a seeded
 * `developer` (holds `apikey.manage` and `issue.write`, holds neither
 * `doc.write` nor `roadmap.write`) mint a key and then create docs and roadmap
 * backlog items that `docs.controller.ts` / `roadmaps.controller.ts` answer
 * with a 403 over HTTP. The two surfaces now ask the same question.
 *
 * Resolved per call, never captured: `PermissionResolver` reads the owner's
 * current role, so revoking a permission shrinks a key that is already out
 * there — which the mint-time snapshot could never do. It fails closed on a
 * deleted owner or an unknown role key.
 *
 * The message names the permission on purpose. An assistant that is told
 * "needs doc.write" relays something an admin can act on in Settings; a bare
 * "forbidden" sends it round the loop guessing at arguments.
 */
export async function assertHasPermission(
  actor: McpActor,
  permission: Permission,
  permissions: PermissionResolver,
): Promise<Result<void>> {
  const allowed = await permissions.can(actor.tenantId, actor.userId, permission);
  return allowed
    ? Result.ok()
    : Result.fail(
        `This key's owner does not have "${permission}", which this action requires — ` +
          'the API refuses it for the same reason. Ask a workspace admin to grant it.',
      );
}

/** Scope first, then the owner's permission. Both must pass for a write. */
export async function assertMayWrite(
  actor: McpActor,
  permission: Permission,
  permissions: PermissionResolver,
): Promise<Result<void>> {
  const scope = assertCanWrite(actor);
  return scope.isFailure ? scope : assertHasPermission(actor, permission, permissions);
}

/**
 * The read counterpart. **No scope check** — every scope tier, `read-only`
 * included, is allowed to read; what a read has to clear is the owner's
 * `mcp.read`, which `OPEN_READS_DENIED` deliberately withholds from the
 * seeded `tester` and `guest`.
 *
 * Task 5b closed the write escalation and left the read side alone, which
 * left two holes: no MCP read checked `mcp.read` at all, and
 * `list_workspace` / `GET /mcp/context` returned `people` — over HTTP that is
 * `users.controller.ts` `@Requires(user.read)`. The second is enforced inside
 * `GetMcpContextUseCase`, because both surfaces share it.
 *
 * Neither is reachable by a seeded role today (`tester` and `guest` hold no
 * `apikey.manage`, so they cannot mint a key). It becomes reachable two ways:
 * a key minted before a demotion, and a custom role given `apikey.manage`
 * without `mcp.read`.
 */
export async function assertMayRead(
  actor: McpActor,
  permissions: PermissionResolver,
): Promise<Result<void>> {
  return assertHasPermission(actor, Permission.MCP_READ, permissions);
}

/** As {@link assertMayWrite}, for a destructive tool: the delete scope is a
 *  strictly higher bar than write, and the owner still needs the permission. */
export async function assertMayDelete(
  actor: McpActor,
  permission: Permission,
  permissions: PermissionResolver,
): Promise<Result<void>> {
  const scope = assertCanDelete(actor);
  return scope.isFailure ? scope : assertHasPermission(actor, permission, permissions);
}
