---
name: module-teams
description: Use when working on Teams — the workspace's unit of ownership over one issue list (bug or task), its ticket ref prefix (`ENG-14`), board columns/labels/custom fields, and cycle rhythm; backend/src/{presentation,application,infrastructure}/teams, frontend/src/features/teams. Read by every Kanban board ([[module-bugs]], [[module-tasks]]), by [[module-issues]] when minting a ref, and by [[module-cycles]] for its rhythm config.
---

# Module: Teams

**Apps/paths:** `backend/src/presentation/teams`, `backend/src/application/teams`, `backend/src/infrastructure/teams`, `frontend/src/features/teams`

## Purpose
A team owns exactly one issue list — bugs or tasks — and everything that list needs: its **ticket prefix** (`refPrefix`, so its issues are numbered `ENG-1`, `QC-14`), its board columns (statuses), its shared item labels, its shared custom fields, and its cycle (sprint) rhythm. Every workspace is seeded with two teams it can never lose: `qc` (bug list, prefix `QC`) and `engineering` (task list, prefix `ENG`); a tenant can add more teams of either issue type. A team can also expose its board as a public read-only link.

## Where it lives
- Backend: `presentation/teams/teams.controller.ts` (CRUD + statuses/labels/custom-fields/share), `presentation/teams/team-cycles.controller.ts` (cycles nested under `/teams/:teamId/cycles`); use-cases in `application/teams/use-cases/team.use-cases.ts`; entity `application/teams/domain/entities/team.entity.ts` (+`.props.ts`); prefix rules `application/teams/domain/team-ref-prefix.ts`; error codes `application/teams/domain/team-error-codes.ts`; enums in `application/teams/domain/enums/{team,custom-field,team-icons}.enums.ts`; Mongoose schema `infrastructure/teams/entities/team.schema.ts`. Sequence store: `backend/src/shared/services/counter.service.ts`.
- Frontend: `features/teams/api.ts` (all team queries/mutations + the status/label/custom-field lookup hooks), `TeamBoardPage.tsx` (resolves `:teamId` and renders `BugsBoardPage` or `MyTasksPage` scoped to it), `TeamIconPicker.tsx`, `TeamShareMenu.tsx`, `CreateTeamDialog.tsx`; the prefix editor is `features/admin/TeamsSection.tsx` (`TeamRow`).
- Ops: `backend/scripts/backfill-team-ref-prefix.ts` (`npm run backfill:team-ref-prefix`).

## Data model & key fields
Mongo collection `teams` (`TeamDoc`), indexes: unique `{tenantId, key}` and unique **partial** `{tenantId, refPrefix}` with `partialFilterExpression: { refPrefix: { $type: 'string' } }`.
`key` (stable per-tenant slug), `refPrefix?` (2–6 chars, uppercase — optional; a team stored before prefixes existed has none), `name`, `issueType` (`bug`|`task`, fixed at creation), `icon`, `color` (nullable), `statuses?: TeamStatusConfig[]` (`{key,label,color}`, undefined = "never configured" → `defaultStatusesFor(issueType)`), `labels?: TaskLabelConfig[]`, `customFields?: CustomFieldConfig[]` (stored `Schema.Types.Mixed` — the config has Mongoose-reserved keys `type`/`required`), `cyclesEnabled`, `cycleMode`, `cycleLengthWeeks`, `cycleCooldownWeeks`, `cycleStartDay`, `cycleStartDate`, `cycleAutoRollover`, `archived`, `order`, `publicEnabled`, `publicToken`.
`TeamResponseDto` is flat (CLAUDE.md convention) and adds `isDefault: boolean`, `refPrefix: string` (`''` when never assigned) and `refPrefixLocked: boolean`.

### Ref prefix rules (`domain/team-ref-prefix.ts`)
- **Shape:** `/^[A-Z][A-Z0-9]{1,5}$/` — 2–6 chars, A–Z/0–9, first char a letter. Message `REF_PREFIX_INVALID`.
- **Reserved:** `RESERVED_REF_PREFIXES` = `DOC_REF_PREFIX` + `ROADMAP_ITEM_REF_PREFIX` + every value of `ISSUE_REF_PREFIX` (the legacy `TSK`/`BUG`). Built from the minting constants, never restated. Message `REF_PREFIX_RESERVED`.
- **Unique per tenant, not global** — the partial index is `{tenantId, refPrefix}`. Archived teams count as taken: a prefix is *never released*, so a ref minted under it can never be minted twice.
- **Derivation:** `deriveRefPrefix(name, taken)` — first 3 Latin letters uppercased, dedupe by appending `2..99` (trimming the base so it still fits 6 chars), fallback `TM` when the name has no Latin letters. Reserved counts as taken, so "Bug Triage" → `BUG2`.
- **Freeze:** a prefix can be changed **only while its counter is still 0** — i.e. until the team mints its first ticket. Deleting every issue does *not* unfreeze it (numbers already printed in commits/comments must never be re-minted).

## API surface
All under `/v1/teams` (RouterModule path `teams`):
- `GET /teams` — list (any authenticated user, drives the nav). Resolves `refPrefixLocked` for the whole list in **one** counter query via `ResolveTeamPrefixLockUseCase.many`.
- `POST /teams` — create (admin/product). Derives `key` *and* `refPrefix`; retries up to `CREATE_TEAM_ATTEMPTS` (3) on `E11000`.
- `PATCH /teams/:id` — rename/archive/icon/color/**refPrefix** (admin/product).
- `PUT /teams/:id/statuses` · `/labels` · `/custom-fields` — replace (admin/product)
- `POST /teams/:id/share` — toggle public read-only link (admin/product)
- `GET|POST|PATCH|DELETE /teams/:teamId/cycles(/:cycleId)`, `GET /teams/:teamId/cycles/:cycleId/burndown`, `PATCH /teams/:teamId/cycle-config` (`team-cycles.controller.ts`)
- `GET /v1/public/teams/:token` (`presentation/public/public-teams.controller.ts`) — resolves `refPrefixLocked` too rather than defaulting it.

**Error codes.** `teamErrorBody(message)` attaches a stable machine-readable `code` next to the English `message`: `TEAM_PREFIX_FROZEN`, `TEAM_PREFIX_TAKEN`, `REF_PREFIX_INVALID`, `REF_PREFIX_RESERVED` (`TeamErrorCode`). The map is keyed *by the message constant*, so the two can't drift. `AllExceptionsFilter` copies `code` onto the envelope; frontend `ApiError.code` reads it and `PREFIX_ERROR_KEYS` in `TeamsSection.tsx` translates it, falling back to `message`.

## Relationships to other modules
- [[module-issues]] — `CreateIssueUseCase` mints the ref from the **landing team's** prefix: `const refPrefix = mintFrom?.refPrefix || ISSUE_REF_PREFIX[kind]`, drawn through `sequentialRef(counters, tenantId, refPrefix, …)`; the issue stores `shortId`/`refPrefix`/`refSeq` and the ID sort index is `{tenantId, refPrefix, refSeq, createdAt, _id}`. The team row is deliberately **re-read** immediately before minting (an admin can move a still-unfrozen prefix between the earlier fetch and the draw).
- [[module-bugs]] / [[module-tasks]] — a team owns exactly one of these lists (`issueType`); `TeamBoardPage` renders `BugsBoardPage` or `MyTasksPage` scoped by `teamId`. Boards read columns from `team.statuses`, never hardcode them.
- [[module-cycles]] — rhythm fields live on the team; `team-cycles.controller.ts` now passes `requesterId`/`requesterName` into `DeleteCycleUseCase` and `UpdateTeamCycleConfigUseCase` so detached issues get history rows attributed to the admin (`AuditActor.USER`) instead of SYSTEM.
- [[module-activity-log]] — those cycle-detach rows are written by `RecordActivityUseCase` via `recordCycleIdChanges(..., automated = true)`.
- [[module-integrations]] — `domain/issue-ref.parser.ts` scans commits/branches/PR titles for `ENG-14`-style refs with `[A-Z][0-9A-Z]{1,5}-…` (case-insensitive, canonicalised to upper case) precisely because team prefixes are minted at runtime and no fixed list can stay correct.
- [[module-search]] — issue hits surface `ref: row.shortId`, and an exact-ref query scores `EXACT_MATCH_SCORE`, so a team's prefix is what makes `ENG-14` jump to the top of the palette.
- [[module-saved-views]] — a view's `scope` may be `team:<teamId>` (`frontend/src/features/saved-views/scope.ts`, `teamScope`/`savedViewPath`), resolving to `/teams/<teamId>`; scope is stored as a key, never a path.
- [[module-labels]] / [[module-custom-fields]] — a team's `labels`/`customFields` are shared by every issue in that team.
- [[module-admin]] — `AdminSettingsPage` → `TeamsSection.tsx` is the one place statuses/labels/custom fields **and the ticket prefix** are edited.
- [[module-roadmaps]] — reuses the `TEAM_COLORS` palette; `ROADMAP_ITEM_REF_PREFIX` is one of the reserved prefixes.
- [[module-docs]] — `DOC_REF_PREFIX` is reserved for the same reason.
- [[module-public]] — `GetPublicTeamUseCase` resolves a `publicToken` into a read-only team.
- [[module-my-team]] — reads `useTeams`/`useTeamStatuses` to bucket people's issues by column.
- [[module-platform]] / [[module-tenants]] — `CreateTenantUseCase` calls `EnsureDefaultTeamsUseCase` right after `tenants.save(tenant)`, seeding `qc`/`engineering` (with their `QC`/`ENG` prefixes) synchronously.
- [[module-mcp]] — `GetMcpContextUseCase` / `McpCreateIssueUseCase` call `GetTeamsUseCase` and feed it to `resolveTeam`/`resolveStatus`.

## Gotchas & conventions
- **`TeamMapper.toResponseDto(team, refPrefixLocked)` requires the flag — no default.** It cannot be derived from the entity (it is a fact about the tenant's counter), so every controller must resolve it with `ResolveTeamPrefixLockUseCase.one`/`.many`. A defaulted `false` would let Settings offer an edit the API then rejects; the required arg turns "forgot to resolve" into a compile error.
- **One expression for the freeze.** `UpdateTeamUseCase` checks the freeze through the *same* `prefixLock.one()` the DTO's `refPrefixLocked` is built from, so the disabled input and the refused write can never disagree.
- **Re-submitting the current prefix is a no-op.** The settings form PATCHes every field it renders; without that guard a frozen team could not even be renamed.
- **Duplicate-key handling differs by path, on purpose.** `CreateTeamUseCase` *retries* (the prefix is derived, so re-deriving against the winner's row yields a free one) and falls back to `TEAM_CREATE_RACE_LOST`; `UpdateTeamUseCase` does **not** retry (the admin named the value) and maps `E11000` → `TEAM_PREFIX_TAKEN`. Both use `isDuplicateKeyError(error)`, which unwraps `cause` and matches `code === 11000` or an `E11000` message.
- **`PATCH /teams/:id` status mapping was inverted and is now fixed:** only `TEAM_NOT_FOUND` is a 404; every other rejection (bad rename, archiving a default team, frozen/taken prefix) is a 400 with `teamErrorBody`.
- **Counter semantics.** `CounterService.next()` consumes a number; `current()` reads it *without* consuming (0 = never drawn) and is what the freeze asks; `currentMany()` batches the whole team list into one `$in` query (ids are `` `${tenantId}:${prefix}` ``, and a tenant id never contains `:`). A team's tasks and bugs share one run of numbers because the prefix is the *team's*, not the kind's.
- **The backfill is optional and staged.** `backfill-team-ref-prefix.ts` is dry-run by default, needs `--apply`, supports `--tenant <id>`, is idempotent (skips teams that already have one), **refuses to write if the unique partial index doesn't exist** (it is only created on app boot), and requires an explicit `MONGODB_URI` under `NODE_ENV=prod`. Not required before deploying — a prefix-less team still mints sortable refs under `TSK`/`BUG`.
- **Default team is the `teamId` fallback target.** `useTeamStatusesLookup`: with no `teamId` it falls back to `teams.find(t => t.issueType === issueType && t.isDefault)`. A board's create action must always pass its own `teamId` (see Kanban board layout rules in CLAUDE.md).
- Built-in status keys (`builtinStatusKeys(issueType)`) can be renamed/recoloured/reordered but `setStatuses` rejects a payload missing any of them — rollups read those keys literally.
- `statuses`/`labels`/`customFields` are `default: undefined` so the boot migration can tell "never configured" from "configured to exactly the defaults".
- `color` may be `null` (inherits); `UpdateTeamDto.color` allows `null` via `ValidateIf`.
- Frontend `TeamRow` holds **its own** `useUpdateTeam()` so a rejected prefix reports under the edited row only; it re-seeds the input when the server value moves, uppercases/strips input client-side, reverts on empty or Escape, and pre-validates with `REF_PREFIX_RE` before PATCHing.
- Per CLAUDE.md: API DTOs are flat; all user-facing strings go through `@/i18n` (`teams.prefix*` keys exist in `en.ts` and `ko.ts`).

## Related skills
[[module-issues]] [[module-bugs]] [[module-tasks]] [[module-cycles]] [[module-labels]] [[module-custom-fields]] [[module-admin]] [[module-roadmaps]] [[module-docs]] [[module-public]] [[module-my-team]] [[module-platform]] [[module-tenants]] [[module-mcp]] [[module-search]] [[module-saved-views]] [[module-integrations]] [[module-activity-log]]
