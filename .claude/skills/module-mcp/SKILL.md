---
name: module-mcp
description: Use when working on the MCP server — the Model Context Protocol surface at /v1/mcp that lets an AI assistant read workspace context, upload files, and create/update/delete issues, subtasks, comments, backlog items and docs, and read cycle/velocity/bug analytics, authenticated by an API key whose scope (read-only | read-write | read-write-delete) gates every write. Related to module-api-keys, module-issues, module-activity, module-roadmaps, module-docs, module-cycles, module-storage.
---

# Module: MCP Server

**Apps/paths:** `backend/src/presentation/mcp`, `backend/src/application/mcp`, `backend/src/infrastructure/mcp`, `frontend/src/features/mcp`

## Purpose
Exposes Product OS to an AI assistant (Claude Code, etc.) over the Model Context Protocol
(`@modelcontextprotocol/sdk`), so the assistant can list the workspace (teams, statuses,
roadmaps, people), search/read issues, and **create, update, delete** tasks/bugs (incl.
subtasks), comments, roadmap backlog items and docs directly — without a browser session. Tool
calls funnel through the *same* application use-cases the web app uses (`CreateIssueUseCase`,
`UpdateIssueUseCase`, `DeleteIssueUseCase`, `SetIssueStatusUseCase`, the issue-comment
use-cases, `AddRoadmapItemUseCase`, `CreateDocUseCase`/`UpdateDocPageUseCase`, etc.), so a tool
call and a click produce identical records. It can also **put files in the tenant's storage**
(`upload_file` / `create_upload_url`) and attach them to an issue or a comment. Every write is
logged to an append-only MCP event history the workspace can review in Settings, and is stamped
`actorType: AuditActor.API` so the app's own change timeline can tell a bot from a person (see
[[module-activity-log]]).

**Every write is gated by the calling key's scope** (`read-only` | `read-write` |
`read-write-delete`, see [[module-api-keys]]): a read-only key may only read, and only a
`read-write-delete` key may delete. The scope is a ceiling *independent of* the key owner's
role — within what the scope allows, the owner's role/ownership still applies (bug-delete needs
ADMIN/PRODUCT, a personal task stays private to its owner).

## Where it lives
- Backend presentation: `McpHttpController` (`POST/GET/DELETE /v1/mcp`, real Streamable-HTTP
  MCP JSON-RPC endpoint), `McpController` (plain REST mirror of the same use-cases:
  `/mcp/context`, `/mcp/issues`, `/mcp/backlog-items`, `/mcp/docs`, `/mcp/uploads`),
  `McpUploadsController` (`POST /mcp/uploads/ticket/:ticket` — the **only** `@Public()`, key-less
  MCP route; listed FIRST in `mcp.module.ts` so its literal path wins over broader `uploads`
  routes), `McpEventsController` (`GET /mcp/events`, JWT-guarded, powers the Settings history
  view), `McpServerFactory` (builds one `McpServer` per session and registers its tools),
  `McpSessionRegistry` (in-memory Streamable-HTTP session map, 30 min idle timeout, 200-session
  cap, LRU eviction), `mcp-request-url.ts` (`requestBaseUrl` — rebuilds the absolute URL the
  request arrived on, honouring `x-forwarded-proto`/`x-forwarded-host`, so upload tickets need no
  new env var).
- Application: `backend/src/application/mcp/use-cases/mcp.use-cases.ts` —
  `GetMcpContextUseCase`, `McpSearchIssuesUseCase`, `McpGetIssueUseCase`, `McpCreateIssueUseCase`,
  `McpUpdateIssueUseCase`, `McpSetStatusUseCase`, `McpDeleteIssueUseCase`,
  `McpListCommentsUseCase`, `McpAddCommentUseCase`, `McpUpdateCommentUseCase`,
  `McpDeleteCommentUseCase`, `McpCreateBacklogItemUseCase`, `McpListBacklogItemsUseCase`,
  `McpCreateDocUseCase`, `McpUpdateDocUseCase`, `McpLinkIssuesUseCase`, `McpListLinksUseCase`,
  `McpUnlinkIssuesUseCase`, `GetMcpEventsUseCase`, plus `mcpActorName` (exported helper: the key
  OWNER's name, `keyName` only as fallback). The three upload use-cases live in their own files —
  `McpUploadFileUseCase` (`use-cases/mcp-upload.use-case.ts`, base64 → `UploadMediaUseCase`,
  `MCP_UPLOAD_MAX_BYTES = 7MB`) and `McpCreateUploadUrlUseCase` / `McpRedeemUploadTicketUseCase`
  (`use-cases/mcp-upload-ticket.use-case.ts`, `MCP_UPLOAD_TICKET_TTL_SECONDS = 30 min`,
  `MCP_UPLOAD_TICKET_MAX_BYTES = 250MB`, `MCP_UPLOAD_TICKET_SECRET`). The four analytics use-cases —
  `McpListCyclesUseCase`, `McpGetCycleBurndownUseCase`, `McpGetTeamVelocityUseCase`,
  `McpGetBugStatsUseCase` — live in their own file, `use-cases/mcp-analytics.use-cases.ts`, with
  the pure calculation for the last one (dimension folding, trend range/merge, the 10-bucket and
  26-period caps) in `domain/mcp-bug-stats.ts`. Name resolution ("QC", "Next", "Aaron" → real
  ids), `resolveIssueRef` (ref→uuid) and `resolveMentions` (names/emails → userIds) live in
  `domain/mcp-resolve.ts`; Markdown/HTML/Mermaid doc-body conversion lives in
  `domain/mcp-doc-body.ts`. Comment use-cases come from [[module-activity]]
  (`ApplicationActivityModule`, imported by `application/mcp/mcp.module.ts`). `McpEventEntity`
  (immutable, `domain/entities`) is the audit record. **The scope gate** (`assertCanWrite`,
  `assertCanDelete`) lives in `presentation/mcp/mcp-scope.ts` — a tiny SDK-free file both the
  JSON-RPC factory and the REST mirror share.
- Infrastructure: Mongoose `McpEventSchema` (`mcp-event.schema.ts`) + `McpEventRepository`.
- Frontend: `frontend/src/features/mcp/api.ts` (`useMcpEvents` read-only query), consumed by
  `frontend/src/features/admin/McpSection.tsx` (Settings history table).

## Data model & key fields
`McpEventEntity` / Mongo collection for `McpEventSchema` (createdAt only, immutable):
`tenantId`, `keyId`/`keyName` (denormalized — survives key revocation), `userId`/`userName`
(the key's owner, who the write is attributed to), `clientName` (from the `x-mcp-client`
header or the MCP handshake's client info, e.g. `claude-code/2.1.0`), `tool` (free string —
any of the write tools: `create_issue` | `update_issue` | `set_issue_status` | `delete_issue`
| `add_comment` | `update_comment` | `delete_comment` | `create_backlog_item` | `create_doc` |
`update_doc` | `link_issues` | `unlink_issues`, from the `McpTool` enum vocabulary — stored as
a plain string so a new tool needs no migration; the four analytics tools never appear here,
see Gotchas), `entity` (`McpEntity`: `task` | `bug` | `backlog-item` | `doc` | `comment` | `link` —
the issue values are deliberately the same strings as `IssueKind` for icon selection),
`entityId`, `entityRef` (the team's ref, e.g. `ENG-14`/`QC-8`, or `RM-6`; empty for
docs/comments), `entityTitle`,
`contextLabel` (team name, roadmap title, doc tags, or the issue ref for a comment), `link`
(in-app path). Reads (`search_issues`, `get_issue`, `list_comments`) log nothing — and neither do
the two upload tools: storing bytes creates no workspace record, so the event is appended by the
`update_issue`/`add_comment` call that attaches the file. `userId` is what
`GetMcpEventsUseCase` filters on for non-admins.

## API surface
- `GET /v1/mcp` / `POST /v1/mcp` / `DELETE /v1/mcp` — Streamable HTTP MCP JSON-RPC transport
  (`McpHttpController`). Session pinned via `mcp-session-id` header + the API key that opened
  it; `x-api-key` checked via `ApiKeyGuard` on **every** request so revoking a key kills its
  sessions immediately.
- `GET /v1/mcp/members` (`list_members`: who covers what, read before dividing work; needs
  `user.read`, leaves out suspended accounts) · `PATCH /v1/mcp/members/:person`
  (`update_member_profile`: own profile, or anybody's with `user.manage`).
- `GET /v1/mcp/context` — teams/statuses/roadmaps/people this key can file into.
- Issues: `GET /mcp/issues` (search — also `?parent=` lists subtasks) · `POST /mcp/issues`
  (create; `parent` nests a subtask) · `GET /mcp/issues/:issue` (read one, with comments +
  subtasks) · `PATCH /mcp/issues/:issue` (update) · `PATCH /mcp/issues/:issue/status` (move
  column) · `DELETE /mcp/issues/:issue` (delete — refused while subtasks exist).
- Comments: `GET /mcp/issues/:issue/comments` · `POST …/comments` (add; `mentions` by
  name/email) · `PATCH …/comments/:comment` · `DELETE …/comments/:comment`.
- Uploads: `POST /v1/mcp/uploads` (base64 body → stored file + URL, write scope) ·
  `POST /v1/mcp/uploads/url` (mint a ticket URL, write scope) ·
  `POST /v1/mcp/uploads/ticket/:ticket` — **`@Public()`, no `x-api-key`**: multipart
  (`AnyFilesInterceptor`, exactly one file) redeemed against the signed ticket, which carries the
  tenant.
- `POST /v1/mcp/backlog-items` — add a roadmap backlog item · `GET /v1/mcp/backlog-items` —
  browse the backlog (ref, RICE, status).
- Links: `GET /v1/mcp/issues/:issue/links` (list an issue's relations) · `POST /v1/mcp/links`
  (create a typed relation) · `DELETE /v1/mcp/links/:link` (remove one — write scope only, no
  delete needed, since it detaches rather than destroys anything).
- `POST /v1/mcp/docs` — write a new doc · `PATCH /v1/mcp/docs/:doc` — edit an existing doc
  (title/tags, a page's content, or append a page).
- `GET /v1/mcp/cycles` — a team's sprint history · `GET /v1/mcp/cycles/:cycle/burndown` — one
  sprint's burn-up series + breakdowns · `GET /v1/mcp/velocity` — a team's velocity across
  recent completed sprints · `GET /v1/mcp/bug-stats` — bug distribution by dimension plus
  opened/closed flow.
- `GET /v1/mcp/events` — JWT-guarded (not API key), `@Requires(Permission.MCP_READ)`, history
  of everything MCP has done. **ADMIN sees the whole tenant; every other role sees only events
  whose `userId` is their own** (`GetMcpEventsUseCase` passes `scopeUserId` into
  `IMcpEventRepository.findByTenant(tenantId, query, userId?)`), mirroring the API-key list
  scoping in [[module-api-keys]]. No API key can read this route at all.

Writes (`POST`/`PATCH`) require a key scope ≥ `read-write`; `DELETE` requires
`read-write-delete` — enforced in the REST mirror by `guardWrite`/`guardDelete` and in the
JSON-RPC tools by `gated`/`gatedDelete`. Reads are ungated.

The **24 MCP tools** registered by `McpServerFactory` (same use-cases as the REST routes):
`list_workspace`, `upload_file`, `create_upload_url`,
`search_issues`, `get_issue`, `create_issue`, `update_issue`,
`set_issue_status`, `delete_issue`, `list_comments`, `add_comment`, `update_comment`,
`delete_comment`, `create_backlog_item`, `list_backlog_items`, `create_doc`, `update_doc`,
`link_issues`, `list_links`, `unlink_issues`, `list_cycles`, `get_cycle_burndown`,
`get_team_velocity`, `get_bug_stats`. (Subtasks have **no dedicated tool** — a subtask is an
issue with a `parent`, so it is created via `create_issue` + `parent`, listed via
`search_issues` + `parent`, and edited/deleted/commented with the ordinary issue/comment tools
on the subtask's ref. `link_issues` is **peer relations only** — `blocks`, `blocked-by`,
`related-to`, `duplicate-of`. A parent/child word there fails with a message naming
`update_issue { parent }`, because hierarchy is the child's one `parentId`, never a link;
see [[module-issue-links]].)

## Uploading a file over MCP (two steps, always)
Storing bytes and attaching them are **separate calls** — exactly like the web app. Nothing is
attached by uploading; the tool descriptions say so because an assistant that uploads and stops
has produced a file nobody will find.
1. **Get a URL.** Either `upload_file` (bytes base64 in `data`, or a `data:<type>;base64,…` URL —
   capped at `MCP_UPLOAD_MAX_BYTES` 7MB because the whole payload rides in the JSON-RPC body under
   the API's 10MB `MAX_REQUEST_BODY_SIZE`), **or** the preferred `create_upload_url`, which mints a
   *ticket* — a JWT signed with `MCP_UPLOAD_TICKET_SECRET`, valid 30 min — and returns
   `{ uploadUrl, expiresInSeconds, maxBytes, curl }` where `curl` is a ready-to-run
   `curl -sS -F "file=@<name>" <uploadUrl>`. The assistant runs it; bytes go disk → storage
   without passing through model context.
2. **Attach the returned `url`.** `create_issue`/`update_issue` `attachments[]`
   (`McpAttachmentDto { url, name, contentType?, size? }`) for a bug, or `add_comment`/
   `update_comment` `images[]` (plain URL strings) for a comment.

The ticket is **bearer-style and tenant-scoped only** (`{ pur: 'mcp-upload', tnt }`): whoever holds
the URL can store a file in that tenant's bucket until it expires — it cannot read, change or
attach anything. Both paths go through `UploadMediaUseCase` ([[module-storage]]), so the tenant's
configured provider, accepted types and per-type caps apply; the redeem route is deliberately NOT
a presigned S3 PUT, which would bypass all of that and not work for Azure tenants.

## Relationships to other modules
- [[module-issues]] — `create_issue`/`update_issue`/`set_issue_status`/`delete_issue` call
  `CreateIssueUseCase`/`UpdateIssueUseCase`/`SetIssueStatusUseCase`/`DeleteIssueUseCase`;
  `search_issues`/`get_issue` read via `GetIssuesUseCase`/`GetIssueUseCase`. Subtasks are just
  issues with a `parentId` (the `parent` field on create/search). `get_issue` reports the
  hierarchy **both ways** — `subtasks`/`subtaskCount` down, and `parentShortId`/`parentTitle`
  up (a `parent: BUG-… · title` line above the description). Before that it only pointed down,
  so reading a subtask gave no hint it was part of anything. `delete_issue` counts children
  with `IIssueRepository.countChildren` (owner-blind) and refuses while any exist, so it can
  never orphan a subtask. `search_issues`/subtask reads pass `userId: ''` so a key can never
  read anyone's private board.
- [[module-activity]] — the four comment tools call `CreateIssueCommentUseCase` /
  `GetIssueCommentsUseCase` / `UpdateIssueCommentUseCase` / `DeleteIssueCommentUseCase`.
  `add_comment`/`update_comment` resolve `mentions` (names/emails → userIds) before the DTO so
  the @mention webhook reaches the right person; edit/delete are gated by the use-case's
  author-or-ADMIN/PRODUCT rule using the key owner's resolved role.
- [[module-roadmaps]] — `create_backlog_item` calls `AddRoadmapItemUseCase`; `create_issue`
  can link a new issue to a roadmap backlog item via `backlogItemId` (ref or uuid resolved by
  `findRoadmapItem`).
- [[module-teams]] — team/status names ("QC", "In progress") are resolved against
  `GetTeamsUseCase`'s output; an unresolvable name fails with the valid choices
  (`didYouMean`) rather than a silent fallback.
- [[module-cycles]] — `list_cycles`/`get_cycle_burndown`/`get_team_velocity` call
  `GetTeamCyclesUseCase`/`GetCycleBurndownUseCase` directly; a team with `cyclesEnabled: false`
  fails with a "does not run sprints" message rather than an empty list. `get_bug_stats` does
  not touch cycles at all.
- [[module-docs]] — `create_doc` calls `CreateDocUseCase` then `UpdateDocPageUseCase` to write
  the body into the doc's first page; Markdown/HTML and ```mermaid fences are converted via
  `docBodyToHtml`.
- [[module-storage]] — `upload_file` and the ticket-redeem route both call `UploadMediaUseCase`
  (`ApplicationStorageModule` is imported by `application/mcp/mcp.module.ts`), so MCP uploads obey
  the tenant's Settings → Storage provider, accepted types and size caps; there is no MCP-only
  shortcut into the bucket.
- [[module-activity-log]] / [[module-audit-log]] — every MCP write passes
  `actorType: AuditActor.API` and `requesterName`/`createdByName` = `mcpActorName(actor, user)`,
  so the app-side timeline shows one bot actor with the key owner's name, not the key's name.
- [[module-users]] — assignee names/emails resolved via `IUserRepository`; the calling key's
  owner (`actor.userId`) is who every created record is attributed to.
- [[module-api-keys]] — `ApiKeyGuard` / `ApiAuth` from `presentation/api-keys` authenticates
  every `/v1/mcp*` route except `/mcp/events`, which uses JWT. `ApiAuth` now carries the key's
  `scope` (`ApiKeyScope`), which `actorOf` puts on the `McpActor`; the scope gate reads it.
  Keys created before the scope field are grandfathered to `read-write-delete` in the
  repository's `toDomain`, so existing integrations keep working; **new** keys default to
  `read-only`.
- [[module-admin]] — `McpSection.tsx` (Settings → MCP tab, visible to `canAccessIntegrations` =
  ADMIN/PRODUCT/DEVELOPER) is the only frontend consumer of `useMcpEvents`; it also drives
  `useGenerateApiKey`. Step 2 has a **client picker** (`McpClient` = `'claude-code' |
  'antigravity'`, remembered in `localStorage['ph_mcp_client']`): Claude Code gets the
  `claude mcp add --transport http … --header "x-api-key: …"` command, Antigravity gets a
  `mcpServers` JSON block using **`serverUrl`** (not `url`) plus a `headers` object, because it has
  no CLI and reads a shared config file. The endpoint itself is remembered in
  `localStorage['ph_mcp_endpoint']`. The key-name field now prefills with the signed-in user's
  name (`useAuth()`), since a key is per-person now.

## Gotchas & conventions
- Session state is in-memory only (`McpSessionRegistry`) — does not survive a backend restart
  or span replicas behind a load balancer; a client with an unknown session id just
  reconnects, so this is a designed-for failure mode, not a bug.
- Claude Desktop's custom connectors expect OAuth; this server only supports a static
  `x-api-key` header, so it works with Claude Code and other header-capable clients, not
  Desktop's connector UI.
- Tool registration bypasses the SDK's Zod-derived TypeScript inference
  (`registerTool<TArgs>` wrapper in `mcp-server.factory.ts`) because that inference exceeds
  TS's instantiation depth under this backend's `strictNullChecks: false` — runtime validation
  is unaffected, only compile-time typing is manual per tool.
- References (team, status, assignee, roadmap, phase) are always resolved by name *or* id,
  never id-only — because that's what an assistant has to work with.
- **Resolve ref → uuid before every issue write.** `UpdateIssueUseCase`/`SetIssueStatusUseCase`/
  `DeleteIssueUseCase` (and the comment use-cases' `issueId`) take a **uuid via `findById`** —
  only `GetIssueUseCase` accepts a ref. So the write wrappers call `resolveIssueRef` first and
  pass `issue.id`, never the raw `TSK-7`. Skip this and every write 400s with "not found".
- **`create_upload_url` is `readOnlyHint: true` but still write-gated.** It is wrapped in
  `gated(...)` in the factory and `guardWrite` in the REST mirror, because the ticket it hands out
  authorises a write; the hint only tells a client it doesn't mutate a record. A `read-only` key
  cannot mint one.
- **`update_issue.attachments` and `update_comment.images` REPLACE the whole set** (`[]` clears
  it), same rule as `assignee`/`labels`. That is why `get_issue` now returns `attachments[]` —
  read them first and send the existing ones back alongside the new file, or you silently delete
  everyone else's files.
- **The ticket secret is derived, not `JWT_SECRET`.** `MCP_UPLOAD_TICKET_SECRET =
  HMAC-SHA256(jwtConstants.secret, 'mcp-upload/v1')`, registered via `JwtModule.register` inside
  `application/mcp/mcp.module.ts`. The redeem route is unauthenticated, so signing tickets with
  the login secret would make every ticket a token minted with the login key. Don't "simplify"
  this to reuse `JWT_SECRET`.
- **The redeem route accepts any multipart field name** (`AnyFilesInterceptor`, not
  `FileInterceptor('file')`) — multer rejects an unexpected field before the handler runs, and
  "Unexpected field - image" never tells the assistant what the right name was. More than one file
  is refused explicitly rather than silently keeping the first. `curl`'s
  `application/octet-stream` placeholder is overridden by `contentTypeFromName(originalName)`.
- **Never hardcode the API host for upload URLs.** `requestBaseUrl` derives it from the request
  (`x-forwarded-proto` / `x-forwarded-host` first, since the API terminates plain HTTP behind a
  proxy). `APP_BASE_URL` names the *web app*, not the API — using it hands out a broken URL.
  `McpHttpController` puts it on `McpActorHolder.apiUrl` at session open; `McpController.uploadUrl`
  derives it per request and strips its own `/uploads/url` tail.
- **All five issue/backlog write wrappers must use `mcpActorName(actor, user)`** — the key
  OWNER's name, `actor.keyName` only when the owner is gone. `mcp-actor-name.spec.ts` drives
  `McpCreateIssueUseCase`/`McpUpdateIssueUseCase`/`McpSetStatusUseCase`/`McpDeleteIssueUseCase`/
  `McpCreateBacklogItemUseCase` with one actor and fails if any site regresses to `keyName`: a bot
  that files an issue and then closes it must read as one person, and `actorId` already points at
  the owner. What marks it as a robot is `actorType: AuditActor.API`, not the name.
- **Issue refs are per-team now** (`ENG-14`, `QC-103`), not the old kind-wide `TSK-n`/`BUG-n` —
  see [[module-teams]]. `mcp.e2e-spec.ts` seeds its team from `DEFAULT_TEAMS` and asserts against
  that team's `refPrefix` rather than a literal, because `create_issue` finds the landing team by
  its `key` and mints from its prefix; a hand-written key makes tasks land team-less.
- **`update_issue` has no `status` and no `team`.** `UpdateIssueDto` can't change either, so
  those fields would be silent no-ops — status moves go through `set_issue_status`. `assignee`
  and `labels` on `update_issue` **REPLACE** the whole set (not additive); the tool descriptions
  say so, because an AI told to "add label X" would otherwise wipe the rest.
- **The key owner's role, not the actor, decides ownership.** Each write wrapper resolves
  `roleOf(users.findById(actor.userId))` fresh → `isAdmin` (personal-task edits) and
  `canDeleteBug` (ADMIN/PRODUCT). Scope caps *what* a key can do; role caps *whose* records it
  can touch. `add_comment` only checks tenant (matches the web app) — a write path deliberately
  laxer than the read path; see the spec's open question if that matters.
- **Read replies are bounded.** `get_issue` inlines the latest ~20 comments + total count;
  `list_comments` returns the most recent ~100 — so one hot issue can't flood the assistant's
  context.
- `McpEventDto`/`McpEventEntity` fields are intentionally denormalized (`keyName`, `userName`)
  so history stays readable after a key is revoked or a user is removed.
- **Analytics is read-only, and logs nothing.** `list_cycles`, `get_cycle_burndown`,
  `get_team_velocity`, `get_bug_stats` all run with a `read-only` key scope and are NOT wrapped
  in `gated()` — same convention as every other read tool, no `McpEvent` is appended.
- **`list_cycles` is a read with a write side effect.** `GetTeamCyclesUseCase` runs the same
  lazy scheduler every cycle-touching read in the app runs, so listing sprints can create a new
  cycle and freeze rollups for one that just expired — this is not unique to MCP, see
  [[module-cycles]].
- **`get_bug_stats` does not inherit the 100-user ceiling.** Other MCP tools cap people lookups
  via `ALL_USERS = { page: 1, limit: 100 }`, but assignee names here come from
  `assignees[].name`, denormalized directly on the issue document — no user-list call at all.
- **The "closed" counts in `get_bug_stats`'s trend are not immutable.** Reopening a bug clears
  its `resolvedAt`, so a past period's closed count can change on a later call. The tool's
  description warns about this so an assistant doesn't quote it as a fixed historical fact.
- **MCP resolves `current`/`next`/`last` itself, on the already-fetched cycle list**
  (`resolveCycleRef` in `mcp-analytics.use-cases.ts`), instead of calling
  `CycleSchedulerService.resolveCycleFilter` — calling that a second time within one request
  would re-run the lazy scheduler needlessly. `last` (the most recently completed sprint by
  `endDate`) is an MCP-only sentinel; the app's own filters have no equivalent.

## Related skills
[[module-issues]] [[module-activity]] [[module-roadmaps]] [[module-teams]] [[module-docs]] [[module-users]] [[module-api-keys]] [[module-admin]] [[module-cycles]] [[module-storage]] [[module-activity-log]] [[module-audit-log]]
