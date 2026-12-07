import { Result } from '@shared/logic/result';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { ApiKeyScope } from '@application/api-keys/domain/api-key.enums';
import type { McpActor } from '@application/mcp/use-cases';

/**
 * The slice of an API-key caller these gates actually read. `McpActor`
 * satisfies it structurally, and so does `ApiAuth` from `ApiKeyGuard` — which
 * is the point: the public test-case route authenticates with the same header
 * and must clear the same two ceilings, so it shares these helpers rather than
 * keeping a second, weaker copy of the rule.
 */
export interface KeyActor {
  tenantId: string;
  userId: string;
  scope: ApiKeyScope;
}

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
export function assertCanWrite(actor: KeyActor): Result<void> {
  return actor.scope === ApiKeyScope.READ_ONLY
    ? Result.fail('This key is read-only — regenerate it with write access in Settings')
    : Result.ok();
}

export function assertCanDelete(actor: KeyActor): Result<void> {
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
/**
 * A key whose owner resolves to *no* permissions — suspended, removed, or on
 * a role that was deleted. Telling the assistant "needs mcp.read" there sent
 * an admin looking for a missing permission on an account that is switched
 * off (QA 18/10, R11).
 */
export const KEY_OWNER_NO_ACCESS =
  "This key's owner no longer has access to this workspace (suspended, removed, " +
  'or their role was deleted). Ask a workspace admin.';

export async function assertHasPermission(
  actor: KeyActor,
  permission: Permission,
  permissions: PermissionResolver,
): Promise<Result<void>> {
  if (await permissions.can(actor.tenantId, actor.userId, permission)) return Result.ok();
  const held = await permissions.permissionsFor(actor.tenantId, actor.userId);
  return held.size === 0
    ? Result.fail(KEY_OWNER_NO_ACCESS)
    : Result.fail(
        `This key's owner does not have "${permission}", which this action requires — ` +
          'the API refuses it for the same reason. Ask a workspace admin to grant it.',
      );
}

/** Scope first, then the owner's permission. Both must pass for a write. */
export async function assertMayWrite(
  actor: KeyActor,
  permission: Permission,
  permissions: PermissionResolver,
): Promise<Result<void>> {
  const scope = assertCanWrite(actor);
  return scope.isFailure ? scope : assertHasPermission(actor, permission, permissions);
}

/**
 * One thing a read must clear: a single permission (all-of) or a list of
 * alternatives (any-of, the `@RequiresAny` shape).
 */
export type ReadRequirement = Permission | readonly Permission[];

/**
 * The `@RequiresAny(issue.read.task, issue.read.bug)` pair, as one
 * requirement. Tasks and bugs are one collection but two permissions, so an
 * issue read admits a caller holding *either* and then narrows the rows to
 * the kinds they may actually see (`readableIssueKinds`) — exactly what
 * `issues.controller.ts` and `issue-links.controller.ts` do.
 */
export const ISSUE_READS: readonly Permission[] = [
  Permission.ISSUE_READ_TASK,
  Permission.ISSUE_READ_BUG,
];

/**
 * What an issue read that returns `teamName` must clear: the kind pair,
 * **and** `team.read`.
 *
 * `McpIssueResponseDto` and `McpIssueDetailResponseDto` both carry `teamName`
 * on every issue. Their HTTP twins carry none — the app reads names from
 * `GET /teams`, which is `@Requires(team.read)` — so these two reads hand
 * back the team directory one issue at a time, to someone the app refuses it.
 * `search_issues`' `didYouMean('team', …)` enumeration is the visible half of
 * the same thing; narrowing the message alone would have left the data path
 * open, so the gate holds both.
 *
 * All three seeded roles that can reach MCP (`admin`, `product`, `developer`)
 * hold `team.read` — it is in `OPEN_READS_GRANTED` — and `tester`/`guest`
 * hold no `mcp.read`, so no seeded role changes.
 *
 * `list_comments` and `list_links` are not here: neither reply names a team.
 */
export const ISSUE_READS_WITH_TEAM_NAME: readonly ReadRequirement[] = [
  ISSUE_READS,
  Permission.TEAM_READ,
];

/** Any one of `anyOf` admits the caller. Names them all when none does, so an
 *  admin can grant whichever fits rather than guess. */
export async function assertHasAnyPermission(
  actor: McpActor,
  anyOf: readonly Permission[],
  permissions: PermissionResolver,
): Promise<Result<void>> {
  const held = await permissions.permissionsFor(actor.tenantId, actor.userId);
  if (held.size === 0) return Result.fail(KEY_OWNER_NO_ACCESS);
  return anyOf.some((p) => held.has(p))
    ? Result.ok()
    : Result.fail(
        `This key's owner has none of ${anyOf.map((p) => `"${p}"`).join(' or ')}, one of which ` +
          'this action requires — the API refuses it for the same reason. ' +
          'Ask a workspace admin to grant it.',
      );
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
 *
 * `mcp.read` answers "may this key read over MCP **at all**" — it is not a
 * licence to read every domain. Task 11b adds the second question: each read
 * also states the **domain** permission its HTTP twin declares with
 * `@Requires` / `@RequiresAny`, passed here as `requires`. Without them a
 * custom role holding `apikey.manage` + `mcp.read` and nothing else could
 * mint a key and read teams, roadmaps, issues, cycles and bug stats that the
 * same person is refused in the app.
 *
 * A tool returning several independently-gated blocks (`list_workspace`)
 * passes none of them here and gates *per block* in its use-case instead: a
 * caller without `team.read` gets no teams, not an error.
 */
export async function assertMayRead(
  actor: McpActor,
  permissions: PermissionResolver,
  ...requires: ReadRequirement[]
): Promise<Result<void>> {
  const mcp = await assertHasPermission(actor, Permission.MCP_READ, permissions);
  if (mcp.isFailure) return mcp;

  for (const requirement of requires) {
    const gate = Array.isArray(requirement)
      ? await assertHasAnyPermission(actor, requirement, permissions)
      : await assertHasPermission(actor, requirement as Permission, permissions);
    if (gate.isFailure) return gate;
  }
  return Result.ok();
}

/**
 * What `get_bug_stats` / `GET /mcp/bug-stats` must clear. The subject is bugs
 * (`issue.read.bug`), but the reply carries other domains' *names* depending
 * on what was asked for, and each of those has its own HTTP permission:
 *
 *  - `groupBy: ['project']` → project titles (`projects.controller.ts`
 *    `@Requires(project.read)`).
 *  - `groupBy: ['team']` → team names, and `groupBy: ['label']` → label
 *    names, both read straight off the team list (`team.read`).
 *  - `team` set → the team is *resolved by name*, so the answer echoes
 *    `teamName` and an unresolvable name is answered with `didYouMean`,
 *    which lists every non-archived team. The error message is as much a
 *    read of the team directory as the data path is (`team.read`).
 *
 * Each is required exactly when the caller asks for it, rather than demanding
 * all of them of every stats call.
 */
export function bugStatsReads(
  groupBy: readonly string[] | undefined,
  team?: string,
): ReadRequirement[] {
  const requires: ReadRequirement[] = [Permission.ISSUE_READ_BUG];
  if (groupBy?.includes('project')) requires.push(Permission.PROJECT_READ);
  if (team || groupBy?.includes('team') || groupBy?.includes('label')) {
    requires.push(Permission.TEAM_READ);
  }
  return requires;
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
