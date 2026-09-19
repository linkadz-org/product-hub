---
name: module-issues
description: Use when working on Issues — the unified task/bug entity (team-scoped sequential refs like ENG-14, board filters/sort/search, change history) in backend/src/{presentation,application,infrastructure}/issues and frontend/src/features/issues, the central record everything else foreign-keys into. Related to module-teams, module-cycles, module-roadmaps, module-search, module-saved-views, module-activity-log.
---

# Module: Issues

**Apps/paths:**
`backend/src/presentation/issues`, `backend/src/application/issues`,
`backend/src/infrastructure/issues`, `frontend/src/features/issues`

## Purpose
Issue is the unified, polymorphic record that replaced the separate Task and Bug
concepts: one Mongo collection (`issues`), one API, one entity, told apart by a
`kind` discriminator (`task` | `bug`). It carries every field either kind ever
needed (a flat union), with a neutral default (`''`/`0`) on the fields that don't
apply to that kind — e.g. a bug's `estimate` is `0`, a task's `severity` is `''`.
Almost every other module in the product (teams, cycles, roadmaps, projects,
reports/test-cases, labels, custom fields) links to an issue by id.

## Where it lives
- Backend:
  - Controller: `presentation/issues/issues.controller.ts` (`@Controller()`, mounted
    at `issues` by `presentation.module.ts` → routes are `/v1/issues`)
  - Use-cases: `application/issues/use-cases/` — `create-issue`, `get-issue(s)`,
    `update-issue`, `set-issue-status`, `delete-issue`, plus `resolve-assignees`
    helper
  - Entity/domain: `application/issues/domain/entities/issue.entity.ts` +
    `issue.props.ts` (the `IssueProps` interface), enums in
    `domain/enums/issue.enums.ts`, change-tracking in `domain/issue-diff.ts`
    (`TRACKED_FIELDS` / `NO_VALUE_FIELDS` / `snapshotIssue` / `diffIssue`)
  - Ref minting (shared, not in this folder): `shared/utils/sequential-ref.util.ts`
    (`sequentialRef`, `MAX_REF_SEQ`) over `shared/services/counter.service.ts`
    (`CounterService.next/current/currentMany/ensureAtLeast`); prefix rules in
    `application/teams/domain/team-ref-prefix.ts`
  - Search text: `shared/utils/search-text.util.ts` (`normalizeSearchText`,
    `buildSearchText`) — the repository writes `searchText` in `toDocument()`
  - Repository interface: `application/issues/repositories/issue.repository.ts`;
    Mongo impl: `infrastructure/issues/repositories/issue.repository.ts`
  - Mongoose schema: `infrastructure/issues/entities/issue.schema.ts` (collection
    `issues`)
  - DTOs: `application/issues/dtos/{create,update,update-issue-status,query}-issue.dto.ts`,
    `issue.response.dto.ts`; mapper: `application/issues/mappers/issue.mapper.ts`
- Frontend: `features/issues/` — `IssuesPage.tsx` (board/list), `IssueDetailPage.tsx`
  / `IssueDetailMain.tsx` / `IssueDetail.tsx` / `IssuePeekDrawer.tsx` (detail views),
  `IssueTimelineView.tsx`, `IssueRelations.tsx` + `useRelationActions.tsx` +
  `relations.api.ts` (issue-links), `BulkActionBar.tsx` + `bulk.api.ts`,
  `PickIssueDialog.tsx`, `issueTree.ts`, `ParentPropField.tsx` + `useParentPicker.tsx`,
  `api.ts` (queries/mutations, `IssueSortField`/`IssueSortDir`),
  `hook-factory.ts` (`makeIssueHooks` — generates the query hooks),
  `useIssueSelection.ts`, `useIssueCrumb.ts`,
  `issueFilters.ts` (`issueSharedFilters`/`issueSharedFilterParams`/`ISSUE_FILTER`
  — the assignee · creator · created-date · solved-date block every board shares),
  `useIssueSort.ts` + `SortMenu.tsx` (list-view ordering, held in `?sort=&dir=`)
  - Filters/search/view/sort all live in the URL via the shared
    `components/filterParams.ts` (`useFilterParams`, `useSearchParam`,
    `useBoardView` + the in-place `applyFilterParams`/`applySearchParam`/
    `applyBoardView`) and `useIssueSort`. **Never call `setSearchParams` twice in
    one tick** — react-router builds the next params from the argument alone, so
    the second call drops the first's change (see `buildKindViewParams` /
    `applyKindViewParams` in `IssuesPage.tsx`, written for that bug).
  - `issueTree.ts` is the client-side hierarchy layer, because `parentId` reads
    return **one level only**: `useIssueDescendants` walks `GET /issues?parentId=…`
    a level at a time (cap `MAX_DEPTH = 5`, per-level `limit` 100 = the
    `PaginationDto` ceiling, a `seen` set breaking any cycle), `toIssueTree` puts a
    flat set into depth-annotated tree order (parent not in the set ⇒ root, so a
    row can't vanish), `subtreeIds` answers both "what comes along if I tick this"
    and "what may this **not** be re-parented under" — the same set — and
    `rootsOf` picks out what a `parentId`-writing host should actually move.
  - `PickIssueDialog` is the single picker for every "link an existing issue"
    flow (relations, sub-tasks, backlog items). `multiple` swaps its rows for
    checkboxes plus a "Link (N)" confirm; matches are shown with their descendants
    nested beneath, and ticking a parent cascades down the subtree (partial
    selection shows the indeterminate dash). `onPick` hands back
    `{ id, parentId }[]` — the `parentId` is what lets a host tell a picked root
    from a picked descendant.
  - Setting an issue's **own** parent is the **Properties row** `ParentPropField`
    (set / change / clear), backed by `useParentPicker` — dialog state, the
    exclude set, the write and the error toast in one hook, so a second surface
    offering the action can't drift from it. Properties is the only place that
    works on surfaces with no page header (peek drawer, Inbox), which is why the
    row owns its own picker rather than taking one down. Hierarchy used to be
    creatable only *downwards* — from the parent's Sub-tasks panel or via MCP —
    so an issue could be shown a breadcrumb it had no way to acquire from its own
    page. The picker excludes itself plus `useIssueDescendants`/`subtreeIds` (a
    parent from below is exactly a cycle; the API refuses one anyway, this just
    stops it being offered) and searches **both kinds**.
  - `BacklogItemPropField` is the neighbouring row and a **different relation**: a
    backlog item lives in `roadmaps.items`, not the `issues` collection, so it can
    never be a `parentId` — an issue has a parent issue *and* a backlog item,
    independently. Both kinds get it (the mapper serves the roadmap fields for
    every issue); options and the four-field write come from
    `features/roadmaps/useBacklogLink.ts`. Searching `RM-…` in an issue picker is
    the obvious wrong guess, so `PickIssueDialog`'s empty state names this field.
  - **The trail is `board › backlog item › parent issue › this issue`**, widest
    first, both middle crumbs optional (`useIssueCrumbParent`). The backlog crumb
    is a *link to a roadmap item*, not hierarchy — it's there because the trail is
    where people look for "what does this sit under", and the answer is often the
    backlog item rather than a parent task. It resolves through
    `useBacklogLink(enabled).itemFor` — which fetches `GET /roadmaps` **only** for
    an issue that has an item, falling back to the stored
    `"<phase> · <title>"` label until it lands.
  - **Crumbs show titles, refs are hover text** — including the page's own last
    crumb (`title={issue.title}`, `subtitle={issue.shortId}`). `RM-7VBD8CR ›
    TSK-MNWG4V2` is a trail only to someone who already memorised both, and the
    ref is already printed above the body heading and sitting in the URL. Each
    crumb's tooltip is `ref · title`, so nothing is lost and a truncated title is
    still readable; a missing title falls back to the ref rather than rendering an
    empty crumb. This also names the browser tab (`usePageTitle` takes the title).
  - **Every `PageCrumb` navigates** — `to` is required. An empty position is never
    held open with a placeholder: a trail entry that acts instead of navigating is
    a control, and controls live in Properties. (A dashed "No parent" crumb that
    opened the picker was tried and removed; the backlog item took that slot.)

## Data model & key fields
Collection `issues`, entity `IssueProps` — flat union of old Task/Bug shapes:
- Identity: `id`, `kind` (`task`|`bug`), `tenantId`, `shortId` — now the **owning
  team's** sequential ref (`ENG-14`, `QC-8`), unique per tenant via partial index
  on `shortId > ''`; `refPrefix?`/`refSeq?` are the denormalized halves used to
  sort by ID on an index instead of parsing the string. Both are **absent** (not
  `''`/`0`) on every pre-sequential row and stay absent — the entity, the schema
  and `toDocument` all pass `undefined` straight through on purpose.
- Linkage: `teamId`, `ownerId` (task-only — private personal task, '' = team
  issue/bug), `parentId` (sub-issue — **both kinds**: a bug nests under a bug or a
  task just as a task does), `projectId`, `cycleId`,
  `carryOverCount`, `roadmapId`/`roadmapItemId`/`roadmapItemLabel` (task-only
  backlog link), `caseId`/`caseLabel`/`reportId` (bug-only, links to a test case)
- People: `assignees: {id,name}[]` (ordered, denormalized name), plus deprecated
  mirrors `assigneeId`/`assigneeName` = `assignees[0]` (kept in sync by the entity,
  never set independently — queries `$or` both because pre-multi-assign rows only
  have the mirror); `createdBy`/`createdByName`; `reporterId`/`reporterName`
  (bug-only, mirrors creator)
- Dates/sizing: `startDate`, `endDate` (the deadline board sorts/flags on),
  `dueDate` (task-only deprecated mirror of `endDate`), `estimate` (task-only,
  Fibonacci-ish scale)
- Bug specifics: `severity`, `type`
- `attachments: BugAttachment[]` — **no longer bug-only**: a task carries files
  too (settable on create via `CreateIssueDto.attachments`, replaced wholesale by
  `UpdateIssueDto.attachments`, `[]` detaches). Rendered by `AttachmentSection`
  in `IssueDetailMain.tsx`; these are files on the ticket, not on a comment.
- Shared meta: `status` (free string — built-in enum key or a team's custom column
  slug), `labelKeys: string[]`, `customFields: Record<string, CustomFieldValue>`,
  `order`, `createdAt`/`updatedAt`, `resolvedAt: Date|null` (stamped/cleared only by
  `IssueEntity.setStatus` crossing the done boundary — never client-settable)
- Schema-only (not on `IssueProps`): `searchText` — `buildSearchText(title,
  shortId)`, diacritics stripped and lower-cased, recomputed on every
  `toDocument()`. It is the main branch of both the board search box and ⌘K.
- `IssueKind`: `TASK`/`BUG`. Status/severity/estimate enums are re-exported from
  the legacy `@application/tasks` and `@application/bugs` enum homes (single
  source of truth during migration). `COMPLETED_STATUS_KEYS` per kind
  (bug: resolved/closed; task: done) drives `isCompletedStatus`.
- Indexes: `{tenantId, shortId}` unique partial, `{tenantId, 'assignees.id'}`,
  `{tenantId, refPrefix, refSeq, createdAt, _id}` (the ID sort is that exact
  four-clause key — a shorter index would leave every ID-sorted query doing a
  blocking in-memory sort), `{tenantId, searchText}`, plus single-field indexes
  on `kind`, `tenantId`, `teamId`, `ownerId`, `parentId`, `roadmapId`,
  `roadmapItemId`, `projectId`, `cycleId`, `assigneeId`, `createdBy`, `caseId`,
  `reportId`, `resolvedAt` (no compound `{tenantId, kind}` index).

## API surface
All under `/v1/issues` (`IssuesController`, no path decorator — prefix supplied by
`RouterModule` in `presentation.module.ts`):
- `GET /v1/issues` — list, filters via `QueryIssueDto` (kind, status, severity,
  assigneeId, **createdBy**, teamId, mine, personal, ids, parentId, roadmapItemId,
  roadmapId, projectId, cycleId incl. `current`/`upcoming`/`none` sentinels,
  caseId, reportId, createdFrom/To, resolvedFrom/To, `search`, inherited from the
  shared `PaginationDto`) plus **`sort`** (`id` | `created` | `updated` |
  `severity`) and **`dir`** (`asc` | `desc`, default `desc`). A team-scoped read
  (`teamId` set) also lazily advances that team's cycles (see Relationships).
  `search` is now `$or` over `searchText` (normalized), raw `description` and
  `_id` — `buildIssueTextFilter`; `title`/`shortId` are covered by `searchText`.
- `POST /v1/issues` — create (roles: ADMIN, TESTER, PRODUCT, DEVELOPER)
- `GET /v1/issues/:id` — get one. **The only read that resolves the parent**:
  `GetIssueUseCase` returns `{ issue, parent }` (parent tenant-scoped and put
  through the same `isVisibleTo`, so a private parent reads as none), and
  `IssueMapper.toResponseDto(issue, parent)` flattens it to `parentShortId` /
  `parentTitle`. A list leaves both `''` — one lookup per row isn't worth it, and
  nothing on a board needs them. Fills the detail breadcrumb (`useIssueCrumbParent`)
  and MCP `get_issue`'s `parent:` line.
- `PATCH /v1/issues/:id` — update. **The one write that can create a hierarchy
  cycle, so it's the one place that guards it**: a non-empty `parentId` goes
  through `UpdateIssueUseCase.parentIsSafe`, which walks *up* from the proposed
  parent (depth of the tree, not size of the subtree) and rejects itself or any of
  its own descendants. A parent that's missing, another tenant's, or invisible to
  the caller fails with the same `Parent issue not found`, so the error is no
  existence oracle. `parentId: ''` detaches and skips the walk. MCP's
  `update_issue { issue, parent }` delegates here, so it inherits all of it.
- `PATCH /v1/issues/:id/status` — move to another status column
- `DELETE /v1/issues/:id` — delete (deleting a *bug* requires ADMIN/PRODUCT;
  enforced by `canDeleteBug` passed from the controller, task delete is broader)

## Relationships to other modules
- [[module-teams]] — `teamId` scopes an issue to a team's board/list; team
  `status` columns (built-in + custom) are what `status` points at. Team also
  supplies `labels` (source of `labelKeys`) and custom-field defs (source of
  `customFields` keys). `CreateIssueUseCase` also reads `ITeamRepository` for
  the tenant's per-kind `DEFAULT_TEAMS` fallback (`qc`/`engineering`).
  **The team also owns the ticket prefix**: `team.refPrefix` is what `shortId`
  is minted under, validated/derived by `validateRefPrefix`/`deriveRefPrefix`
  and frozen once its counter has advanced. `IssueDetailPage.kindFromRef` reads
  the cached `useTeams()` list to turn `ENG-14` into a kind without an API call
  (a team owns exactly one `issueType`).
- [[module-search]] — `IssueSearchRepository`
  (`infrastructure/search/repositories/issue-search.repository.ts`) reads the
  same `searchText` field for ⌘K and reuses this module's `exactRefSearch` to
  boost an exact ref hit. Both search surfaces therefore agree on
  diacritic-insensitive matching.
- [[module-saved-views]] — `IssuesPage` mounts `SavedViewBar`/`useSavedView`
  under `SCOPE_ISSUES` / `SCOPE_ISSUES_ME`; a saved view stores kind, view,
  filters, sort and search and is applied by writing them into the URL params
  (`?sv=<id>` is only a label on a state the URL fully describes).
- [[module-activity-log]] — every write records history via
  `RecordActivityUseCase` (`AuditEntity.ISSUE`): create/delete emit a single
  `created`/`deleted` row, `SetIssueStatusUseCase` emits a `status` row, and
  `UpdateIssueUseCase` snapshots with `snapshotIssue` **before** any mutation and
  emits `diffIssue(before, issue)`. `IIssueRepository.findChildren` exists for
  that module's related-history assembly (unfiltered by owner — the caller runs
  each child through `isVisibleTo`). Also [[module-audit-log]] for the storage.
- [[module-integrations]] — `issue-ref.parser.ts` parses refs out of commit
  messages / branch names / PR titles (`ENG-14`, legacy `TSK-6HCUHKX`, `TSK3`,
  any casing) and `HandleGithubEventUseCase` resolves them with
  `IIssueRepository.findByRef`.
- [[module-cycles]] — `cycleId` commits an issue to a team's auto-sprint;
  `carryOverCount` tracks scheduler rollovers between cycles. `CreateIssueUseCase`
  auto-joins a new issue to its landing team's ACTIVE cycle when the team runs
  cycles and no `cycleId` was given; `GetIssuesUseCase` calls
  `CycleSchedulerService.ensureCyclesCurrent`/`resolveCycleFilter` on every
  team-scoped list read (no cron — reads are what advance the cycle clock).
- [[module-roadmaps]] — `roadmapId`/`roadmapItemId`/`roadmapItemLabel` link a task
  to the backlog item it delivers.
- [[module-projects]] — optional `projectId` grouping.
- [[module-reports]] — a bug's `caseId`/`caseLabel`/`reportId` link back to the
  test case / report section it was filed from.
- [[module-issue-links]] — richer typed relations between issues (blocks/relates
  to/etc.), consumed by `IssueRelations.tsx`/`relations.api.ts` on top of this
  entity.
- [[module-users]] — `assignees`, `createdBy`, `reporterId` reference user ids
  with denormalized names.
- [[module-labels]] / [[module-custom-fields]] — `labelKeys` and `customFields`
  values are validated against the owning team's configured labels/fields.
- [[module-webhooks]] — `CreateIssueUseCase` fires `BUG_CREATED`/`BUG_ASSIGNED`
  notifications (best-effort) when a bug is created.
- [[module-my-team]] / [[module-planning]] — team boards, "assigned to me", and
  personal board views all read/filter this same collection.
- [[module-activity]] — `IssueActivityController` is the one comment thread for
  both kinds (`:issueId` = the issue's id); `IssueDetailMain.tsx` mounts
  `CommentThread`/`ActivityHeader` under the description.
- [[module-favourites]] — `FavouriteKind.Issue` covers both kinds; the detail
  header's `FavouriteButton` toggles it.
- [[module-reactions]] — `ReactionBar` mounts under the Description in
  `IssueDetailMain.tsx` for the fixed-emoji quick-reaction bar.
- [[module-storage]] — `attachments` hold uploaded files; the detail page uses
  the shared `AttachmentSection`/`AttachmentBar` uploader, and the create form
  sends already-uploaded descriptors in `CreateIssueDto.attachments`.
- [[module-docs]] — `LinkedDocsSection` (via `DocLinkRef`/`refId`) shows doc
  pages attached to the issue on its detail view.
- [[module-inbox]] — `GetInboxUseCase` injects `IIssueRepository` as a read-only
  consumer (only calls `findByTenant`, never writes) to compute "assigned bug"
  notifications.
- [[module-mcp]] — `IIssueRepository.bugStats(tenantId, filter, dimensions, trend?)` runs a
  multi-dimension bug distribution in a single `$facet`; only the dimensions asked for are
  built into the pipeline. Cap and empty-bucket rules live in
  `application/mcp/domain/mcp-bug-stats.ts`, not in the repository. Used by `get_bug_stats`.

## Gotchas & conventions
- **A ref names a team, not a kind.** `shortId` is `<team.refPrefix>-<n>`, and a
  team's tasks and bugs share **one** sequence (the counter is keyed
  `<tenantId>:<prefix>`). `ISSUE_REF_PREFIX` (`TSK`/`BUG`) is now only the
  *fallback* — a personal task (no team) or a team whose `refPrefix` backfill
  hasn't run. Never infer a kind from a ref without resolving the team.
- **Minting re-reads the team.** `CreateIssueUseCase` fetches the landing team a
  second time right before drawing (`mintFrom`) because a prefix can be moved
  while the earlier awaits run, and the freeze only bites once the counter has
  advanced. Stamping a stale prefix leaves that counter permanently ahead of a
  prefix no team holds.
- **`sequentialRef` gallops on collision** — each taken ref does
  `ensureAtLeast(seq * 2)` (O(log N) over a legacy block), capped at
  `MAX_REF_SEQ = 10_000_000`, bounded by `MAX_DRAWS = 40`, and throws otherwise
  (the use-case catches it into a `Result.fail`, not a 500). Gaps in the
  sequence are expected and fine.
- **`refPrefix`/`refSeq` must stay absent on legacy rows.** No schema default, no
  `''`/`0` — missing sorts as null in Mongo so those rows group together with
  `createdAt` ordering them inside the block. Writing a default would scatter
  them through every ID-sorted page.
- **An explicit `sort` drops `order`.** `issueSortStage(undefined)` is exactly the
  historical `{order: 1, createdAt: -1}`; any explicit sort replaces it and ends
  in `_id` for a total order (bulk-migrated rows share a `createdAt` to the ms,
  which otherwise duplicates/skips rows across pages). So **the board and
  timeline views must send neither `sort` nor `dir`** — only the list view sorts.
  `severity` sorts by `severityRankExpr` (`$indexOfArray` over `BUG_SEVERITIES`,
  `-1` for every task), and severity/exact-ref ranking is the only reason the
  repository switches from `find()` to an aggregation.
- **Typing a full ref floats that row first** — `exactRefSearch` +
  `shouldRankExactRefFirst`, but only when the user has chosen **no** sort; an
  explicit sort always wins. `findByRef` upper-cases the `shortId` lookup so
  `/issues/eng-14` resolves; the uuid fallback stays exact.
- **`searchText` only exists on written/backfilled rows.** A document that
  predates it has `searchText: ''` and will not match the board search even if
  its `title` contains the term — run `backfill:search-text`. Likewise
  `backfill:team-ref-prefix` (dry-run by default, `--tenant` + `--apply`) is
  optional but is what makes refs team-scoped.
- **History needs the caller's name.** `UpdateIssueUseCase`,
  `SetIssueStatusUseCase` and `DeleteIssueUseCase` all take `requesterName` (and
  an optional `actorType`, which MCP sets to `AuditActor.API`). A new caller that
  forgets it writes anonymous history rows. Adding a field to `IssueEntity` does
  **not** log it — `TRACKED_FIELDS` in `issue-diff.ts` is deliberately explicit,
  and `NO_VALUE_FIELDS` (`description`, `cycleId`, `parentId`, `projectId`) log
  the event with no values.
- **Three caches, one collection.** `makeIssueHooks` is bound three times —
  `issues`/`issue`, `bugs`/`bug`, `tasks`/`task` — and every one is a view of the
  same `issues` documents. A write therefore has to invalidate **every key in
  `ISSUE_CACHE_KEYS`** (`hook-factory.ts`: the six namespaces plus `activity`,
  since every write now produces a history row), not just the namespace it was issued
  through: a Properties field on `BugDetail` mutates via `useUpdateIssue` (the
  `issues` namespace) while the page reads `useBug` (`['bug', id]`), so a
  namespace-local invalidate leaves the server updated and **the control snapping
  back to its old value** — indistinguishable from a save that failed. Only
  *mounted* queries actually refetch, so the broad invalidate is cheap. A fourth
  binding of the factory must add itself to that list.
- **teamId fallback gotcha** (CLAUDE.md): `CreateIssueUseCase` resolves
  `teamId = dto.personal ? '' : dto.teamId || team?.id.toString() || ''`, where
  `team` is the tenant's **default** team for the kind (QC for bugs, Engineering
  for tasks). **A caller that omits `teamId` doesn't fail — the issue silently
  lands in the wrong team's board**, looking like it saved but not showing up
  where the user was looking. Every board/create-flow must pass its own
  `teamId` explicitly (see `IssueBoardLayout`/`KanbanBoard` conventions in
  CLAUDE.md); routes with no team context (`/bugs`, `/tasks`) rely on this
  fallback intentionally.
- Deprecated mirror fields (`assigneeId`/`assigneeName`, `dueDate`) are
  entity-maintained, never set directly — always go through `assignees`/`endDate`
  and let the entity sync the mirror. Repository assignee filters `$or` across
  `assigneeId` and `assignees.id` to cover pre-multi-assign rows.
  Note: `IssueDoc`/schema define `assigneeId`/`assigneeName` similarly.
- `resolvedAt` is owned entirely by `IssueEntity.setStatus`: first move into a
  completed status stamps it, reopening clears it — never set it from a DTO/client.
- `status` has no enum/validation beyond `IsString` — it can be a built-in key or
  any of a team's custom column slugs, spanning both kinds.
- Per project rule: response DTO (`IssueResponseDto`) is a flat interface, no
  nested sub-objects — mirrored on the frontend `IssueDto`.
- A personal task (`ownerId` set) is always `kind=task` — bugs can never be
  personal; team/assigned list views filter `ownerId: ''` to exclude personal
  tasks from team boards.
- **A timeline row carries the same chips as the card and the list row** — ref,
  team, status, severity, labels, assignees. They go in `GanttRow.meta` (the
  shared `<GanttChart>`'s rail slot) and are built from `GanttChip`,
  `LabelChips`, `AssigneeBadge` and `TeamChip`, so all three views of a board
  stay one treatment; add a chip by filling that slot in the adapter
  (`IssueTimelineView`, `RoadmapGantt`), never by styling a pill in a page.
  `TeamChip` appears only when the rows actually **span** teams — on a single
  team's board the page title already says it, and the rail is narrow.
  Lookups (`statusesFor`/`labelsFor`/`teamFor`/`cycleFor`) are injectable so the
  public board supplies its one team and fires no authed `/teams` fetch.
  Timeline rows are **drag-to-reschedule** for anyone with `canWrite` (bars move
  or resize the window, diamonds move their single date), writing ISO days
  through `PATCH /issues/:id` with a local `pending` overlay until the refetch
  agrees; a surface with no authed write path passes `readOnly` (public share).

## Related skills
[[module-teams]] [[module-cycles]] [[module-roadmaps]] [[module-projects]] [[module-reports]] [[module-issue-links]] [[module-labels]] [[module-custom-fields]] [[module-users]] [[module-webhooks]] [[module-activity]] [[module-activity-log]] [[module-audit-log]] [[module-favourites]] [[module-reactions]] [[module-docs]] [[module-inbox]] [[module-mcp]] [[module-search]] [[module-saved-views]] [[module-integrations]] [[module-storage]]
