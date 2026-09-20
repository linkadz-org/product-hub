---
name: product-os-architecture
description: Use when you need the big-picture map of product-os — the 4-app topology, the DDD layer convention, the cross-cutting systems (refs, search, activity log, uploads), how the domain modules connect (issue-centric), and which module-* skill to open for any feature. Start here, then jump to a [[module-x]] skill.
---

# Module: product-os Architecture (master map)

**Apps/paths:** `backend/` · `frontend/` · `saas-admin/` · `collab/` (monorepo root `/Users/lucasngucii/Workspaces/D3/product-hub`)

## Purpose
product-os is a multi-tenant Scrum/JTBD product-management tool: unified issues (tasks + bugs),
test-cases/reports, roadmaps (RICE backlog), OKRs, docs, and cycles. This skill is the **entry
point** — app topology, backend DDD layering, the four cross-cutting systems that now touch
almost every module, the issue-centric relationship map, and an index of every per-module skill.

## 4-app topology
- **backend** — NestJS 11 API, MongoDB via Mongoose. All routes URI-versioned under `/v1/*`.
  Global guards: `JwtAuthGuard` → `PermissionGuard` (workspace JWT). Every route declares its
  own access with `@Requires(...)` (all of, AND), `@RequiresAny(...)` (at least one of, OR),
  `@AuthenticatedOnly()` or `@Public()`; a route that declares **none** of them is denied by
  default, and a boot-time scan throws on any such gap outside production. The vendor console
  under `/v1/platform` uses a **separate** platform-jwt and is unreachable with a workspace token.
- **frontend** — React + Vite workspace app. One folder per feature under
  `frontend/src/features/*`.
- **saas-admin** — React + Vite **vendor operator** console (`saas-admin/src/features/*`).
  Talks only to `/v1/platform`.
- **collab** — standalone Hocuspocus/Yjs WebSocket server (`collab/src`) that CRDT-syncs doc
  page bodies and mirrors them back to Mongo. Not part of the NestJS process — and now a
  **search dependency**, see below.
- **MongoDB** — single datastore; every aggregate carries a `tenantId` for isolation.
- **Storage** — tenant-configured S3/Azure upload pipeline behind `POST /v1/uploads`.

## DDD layer convention (backend)
Each feature is a vertical slice across three layers, mounted in
`presentation/presentation.module.ts` (routes at `/v1/<prefix>`):
- `presentation/<feature>` — controllers, DTOs, guards.
- `application/<feature>` — use-cases / services (business logic).
- `infrastructure/<feature>` — Mongoose entities + repositories.

Thinner slices exist: bugs/tasks/labels/custom-fields have **no dedicated backend module**
(facets of Issues/Teams); favourites/inbox have no infra layer. Cross-cutting code lives in
`core/` and `shared/`.

## Cross-cutting systems (read these before touching a module)

### 1. Sequential refs — `ENG-14`, `RM-3`, `DOC-1`
`shared/utils/sequential-ref.util.ts` + `shared/services/counter.service.ts` mint per-tenant,
per-prefix running numbers. An issue's prefix comes from **its team** (`team.refPrefix`), so a
team's bugs and tasks share one number run; `ISSUE_REF_PREFIX` (`TSK`/`BUG`) is only a fallback
for personal tasks and un-backfilled teams. A prefix **freezes** once its counter advances and
is never released, even by archiving the team or deleting every issue. Roadmap items (`RM-`)
and docs (`DOC-`) share the counter keyspace and are reserved against team prefixes.
Owners: [[module-teams]] (the prefix), [[module-issues]] (the mint).
**The old random-ref backfills `backfill-doc-refs.ts` and `backfill-roadmap-item-refs.ts` are
superseded — do not run them**; they bypass the counter.

### 2. Global search — denormalized, no search collection
`GET /v1/search` fans out over per-collection **denormalized** fields (`searchText`,
docpages' `searchBody`, reports' `casesSearchText[]`, roadmaps' `itemsSearchText[]`), each
written by that module's own repository `toDocument()`. Matching is **regex over pre-lowercased,
diacritic-stripped text** (no Mongo text index, no `i` flag); `ISearchableRepository` behind one
DI token is the documented swap point. Consumer: the ⌘K palette
(`frontend/src/components/CommandPalette`, mounted in `AppLayout.tsx`).
Owner: [[module-search]].
- **Deploy-order hazard:** existing rows have no `searchText` until
  `npm run backfill:search-text -- --apply`. Search degrades silently, never errors.
- **Change a formula → also edit `backend/scripts/backfill-search-text.ts` and re-run.**
- **`collab` writes `docpages.searchBody` with the raw Mongo driver**, bypassing Mongoose. If
  the collab server is down, realtime-typed doc content renders fine but is invisible to search.
  `shared/utils/search-text.util.ts` is copied verbatim into `collab/src/` by
  `collab/scripts/sync-shared.ts` — those copies must stay import-free.

### 3. Activity log — one store, two read surfaces, three confusable names
| name | what | path |
|---|---|---|
| [[module-activity-log]] | system change history (diffs) | `presentation/activity-log` → `/v1/activity`, `features/activity-log` |
| [[module-audit-log]] | the append-only **store + write port** behind it | `application/audit-log`, `infrastructure/audit-log` |
| [[module-activity]] | human **comment threads** — unrelated | `application/activity`, `features/activity` |

Writes go through `RecordActivityUseCase` (which **swallows failures on purpose** — a lost
history row beats a rejected save) from issues, docs, roadmap items, cycles and test-case
results, each with its own pure diff engine and an explicit `TRACKED_FIELDS` list.
**Adding a tracked change touches five places:** diff engine → write-path hook → mapper (if the
DTO grows) → `entryText.ts` → `i18n/{en,ko}.ts`. Adding a field to an entity logs nothing by
itself. `AuditActor.SYSTEM` is reserved for the date-driven cycle rollover; a human-caused
cascade keeps the real actor plus `automated: true`.

### 4. Uploads — one pipeline, one queue, two steps
Everything (browser, editor, MCP) funnels into `UploadMediaUseCase`; MCP re-decides no types
or caps. **Uploading never attaches** — it returns a URL, and the owning entity then stores a
flat `{url,name,contentType,size}` snapshot. Frontend surfaces compose
`useUploadQueue` / `UploadProgressList` / `MediaUploader` / `AttachmentBar` — never a bare
`uploadMedia` + spinner. There is **no retry** anywhere. Owner: [[module-storage]].

## Module relationship map (issue-centric)
**[[module-issues]] is the hub** — the unified record everything foreign-keys into.
- **[[module-bugs]]** and **[[module-tasks]]** are the two `kind` facets of Issues (served via
  `/v1/issues`, not separate APIs). Attachments now apply to both, not just bugs.
- **[[module-teams]]** owns each issue list plus its **ticket ref prefix**, **board
  columns/statuses**, **[[module-labels]]**, **[[module-custom-fields]]**, and
  **[[module-cycles]]** rhythm. Statuses are edited only in Settings ([[module-admin]]).
- **[[module-cycles]]** (sprints) schedule/roll-over issues via `cycleId`.
- **[[module-roadmaps]]** is the RICE backlog/timeline; its columns are **not** team statuses
  and its **sprints are not stored on the item** — they are derived by matching every team's
  cycle *window*. Links to **[[module-milestones]]** (OKRs), shown with them in
  **[[module-planning]]**.
- **[[module-issue-links]]** — typed *peer* relations. Parent/child is the child's `parentId`.
- **[[module-activity]]** — comment engine for issues, docs, roadmap items; feeds
  **[[module-inbox]]** and **[[module-webhooks]]** (Lark/Telegram, outbound only).
- **[[module-activity-log]]** / **[[module-audit-log]]** — change history for the same objects.
- **[[module-search]]** + **[[module-saved-views]]** are the two list-narrowing layers: search
  indexes content, saved views persist a board's URL state (`?sv=` is only a label over
  `filterParams.ts`-serialized params). `/roadmaps` is deliberately not a saved-view scope.
- **[[module-integrations]]** — inbound GitHub webhook; parses refs out of commits/branches/PRs
  and writes `code_links` + CI status. A **leaf writer**: no activity row, no comment, no status
  change. Unrelated to [[module-webhooks]] despite the shared word.
- **[[module-reactions]]**, **[[module-favourites]]** — emoji bar, per-user sidebar pins.
- **[[module-reports]]** (test-cases) live under **[[module-projects]]** organized by
  **[[module-groups]]**; `bug.reportId` links a bug to a test case.
- **[[module-docs]]** — page-tree knowledge base, realtime co-edited via **[[module-collab]]**.
- **[[module-users]]** / **[[module-auth]]** — accounts, roles, JWT; **[[module-account]]** is the
  self-profile page. **[[module-storage]]** backs avatars, attachments, doc uploads.
- **[[module-tenants]]** is the isolation boundary, managed from **[[module-saas-admin]]** via
  the **[[module-platform]]** console API.
- **[[module-app-settings]]** — per-tenant singleton (webhooks, storage creds + size caps,
  GitHub connection). **[[module-api-keys]]** + **[[module-mcp]]** expose programmatic/AI access.
- **[[module-public]]** — token-based read-only sharing. Public viewers see refs, attachments
  and comments; **not** the activity feed or code links.

## Frontend feature → backend module map
| Frontend `features/*` | Backend `/v1/<prefix>` | Skill |
|---|---|---|
| issues, bugs, tasks, my-team | `/v1/issues` (+teams) | [[module-issues]] [[module-bugs]] [[module-tasks]] [[module-my-team]] |
| teams, labels, custom-fields | `/v1/teams` | [[module-teams]] [[module-labels]] [[module-custom-fields]] |
| cycles | `/v1/teams/.../cycles` | [[module-cycles]] |
| roadmaps, milestones, planning | `/v1/roadmaps`, `/v1/milestones` | [[module-roadmaps]] [[module-milestones]] [[module-planning]] |
| saved-views | `/v1/saved-views` | [[module-saved-views]] |
| search (+ `components/CommandPalette`) | `/v1/search` | [[module-search]] |
| activity-log | `/v1/activity` | [[module-activity-log]] [[module-audit-log]] |
| integrations | `/v1/integrations/github/...` | [[module-integrations]] |
| issue-links, reactions, activity, inbox, favourites | resp. prefixes | [[module-issue-links]] [[module-reactions]] [[module-activity]] [[module-inbox]] [[module-favourites]] |
| projects, groups, reports, audit-log | `/v1/projects` (nested) | [[module-projects]] [[module-groups]] [[module-reports]] [[module-audit-log]] |
| docs (+ collab server) | `/v1/docs` + collab WS | [[module-docs]] [[module-collab]] |
| account, users, auth | `/v1/users`, `/v1/auth` | [[module-account]] [[module-users]] [[module-auth]] |
| uploads | `/v1/uploads`, `/v1/mcp/uploads` | [[module-storage]] |
| admin, settings | `/v1/teams`, `/v1/settings`, `/v1/api-keys`, `/v1/mcp` | [[module-admin]] [[module-app-settings]] [[module-api-keys]] [[module-mcp]] |
| public | `/v1/public/*` | [[module-public]] |
| (saas-admin app) | `/v1/platform` | [[module-saas-admin]] [[module-platform]] [[module-tenants]] |
| — | outbound only, no HTTP route | [[module-webhooks]] |

## Roles
`canManageDelivery` (admin/product) gates teams, statuses, webhooks, storage.
`canAccessIntegrations = admin | product | developer` gates **API Keys + MCP** — a Developer
reaches Settings but sees only those two tabs. Admin sees every API key and MCP event in the
tenant; product/developer see only their own, and revoking someone else's key returns the same
`'API key not found'` as a bad id so ids can't be probed.

## Ops conventions
- **Migration scripts are first-class.** `backend/scripts/*` paired with `migrate:*` /
  `migrate:*:apply` npm scripts, **dry-run by default**, idempotent, explicit `MONGODB_URI` in
  prod. **Mongoose never redefines an existing index** — any index-definition change needs a
  drop script (canonical example: `drop-tenant-slug-index.ts`).
- **Partial, not sparse**, for a unique index on an optional field declared `default: null`
  (`tenants.slug`, `teams.{tenantId,refPrefix}`) — sparse still indexes explicit nulls and the
  second row collides.
- **Boot checks are loud, never fatal.** `main.ts` awaits `reportIndexBuildFailures` and
  `reportSearchTextBackfillHazard` and only logs; degrading the API beats a total outage. The
  runbook is "boot, then read the log before opening traffic". `bootstrap()` has no `.catch()`,
  so a new boot check must swallow its own errors. Anything that truly must not run without an
  index checks for itself (`backfill-team-ref-prefix` refuses `--apply`).
- **`ApiError` carries a stable `code`** (`frontend/src/lib/api.ts`) next to the English
  message. A backend rejection the UI must word itself should ship a code, and the frontend maps
  code → i18n key with the message as fallback.

## Gotchas & conventions
- **Kanban boards are shared** — all boards compose `IssueBoardLayout` + `KanbanBoard`; never
  hand-roll board chrome, and creating from a team board must pass its `teamId` (see CLAUDE.md).
- Team statuses/columns are owned **only** by Settings → Teams; a board can't mint a status.
- Bugs/tasks have **no** `/bugs` or `/tasks` API — everything routes through `/v1/issues`.
- An explicit `sort` **drops the stored drag `order`**, so boards and timelines must send none.
- Board state lives in the **URL** (`components/filterParams.ts`), and two `setSearchParams` in
  one tick lose the first — write every param in one `URLSearchParams`.
- Multi-tenancy is pervasive: every aggregate has `tenantId`; platform routes use a separate token.
- API DTOs are **flat** — no nested response interfaces (CLAUDE.md).

## Unowned ground
`frontend/src/layouts/sidebar/{Sidebar,ClassicSidebar,menuConfig,classicMenuConfig,navPrimitives}`
— the nav shell (`NavArea`/`NavSection`/`NavItem`) has **no owning skill**; coverage is split
across [[module-search]] (⌘K + `navSource`), [[module-saved-views]] (the saved-view nav block),
[[module-favourites]] (pins) and [[module-auth]] (role gates).

## Related skills (full index)
[[module-issues]] [[module-bugs]] [[module-tasks]] [[module-cycles]] [[module-milestones]]
[[module-roadmaps]] [[module-projects]] [[module-reports]] [[module-issue-links]] [[module-teams]]
[[module-groups]] [[module-users]] [[module-auth]] [[module-docs]] [[module-inbox]]
[[module-activity]] [[module-activity-log]] [[module-audit-log]] [[module-reactions]]
[[module-favourites]] [[module-mcp]] [[module-api-keys]] [[module-search]] [[module-saved-views]]
[[module-integrations]] [[module-storage]] [[module-app-settings]] [[module-public]]
[[module-webhooks]] [[module-platform]] [[module-tenants]] [[module-custom-fields]]
[[module-labels]] [[module-planning]] [[module-my-team]] [[module-account]] [[module-admin]]
[[module-saas-admin]] [[module-collab]]
