---
name: module-saved-views
description: Use when working on Saved Views — a user's saved combination of board kind/view/filters/sort/search, optionally shared with the whole workspace, at backend/src/{presentation,application,infrastructure}/saved-views and frontend/src/features/saved-views. Related to [[module-issues]], [[module-teams]], [[module-bugs]], [[module-tasks]].
---

# Module: Saved Views

**Apps/paths:** `backend/src/presentation/saved-views` · `backend/src/application/saved-views` · `backend/src/infrastructure/saved-views` · `frontend/src/features/saved-views` · `frontend/src/components/filterParams.ts`

## Purpose
A saved view is a named snapshot of one issue board's *narrowing* state — `kind`, `view` (board/list/timeline), `filters`, `sort`, `search` — plus the board it was taken on (`scope`). Opening one navigates to that board with `?sv=<id>`, and the view's fields are written into the URL as ordinary params. `sv` is only a **label on the URL**: the raw params beside it are the truth, which is what makes "Modified / Save / Save as new" a plain diff and lets a tweaked view be shared without saving.

Views are **per user**. There is no team-level or workspace-level ownership — the only sharing axis is a boolean `shared`, which makes one user's view readable by everyone in the tenant.

## Where it lives
- Backend controller: `presentation/saved-views/saved-views.controller.ts` (`@Controller('saved-views')` → `/v1/saved-views`, registered in `presentation.module.ts` with **no** RouterModule prefix).
- Use-cases (all in one file `application/saved-views/use-cases/saved-view.use-cases.ts`): `CreateSavedViewUseCase`, `ListSavedViewsUseCase`, `UpdateSavedViewUseCase`, `DeleteSavedViewUseCase`, `ReorderSavedViewsUseCase`, plus the two pure helpers `canMutateSavedView` and `sortSavedViews` (tested in `saved-view.permissions.spec.ts`).
- Entity `application/saved-views/domain/entities/saved-view.entity.ts`; constants/type `domain/saved-view.types.ts`; request DTOs `dtos/saved-view.dtos.ts`; flat response `dtos/saved-view.response.dto.ts`; `mappers/saved-view.mapper.ts`; port `repositories/saved-view.repository.ts` (`ISavedViewRepository` Symbol).
- Mongoose: `infrastructure/saved-views/entities/saved-view.schema.ts`, `infrastructure/saved-views/repositories/saved-view.repository.ts`. E2E: `backend/test/saved-views.e2e-spec.ts`.
- Frontend: `features/saved-views/api.ts` (queries + `buildSavedViewQuery` / `sanitizeSavedViewQuery` / `pruneFilters`), `scope.ts` (scope key ↔ path, `groupSavedViews`), `useSavedView.ts` (the `?sv=` apply hook), `SavedViewBar.tsx` (toolbar picker + save actions).
- Consumers: `features/issues/IssuesPage.tsx`, `features/bugs/BugsBoardPage.tsx`, `features/tasks/MyTasksPage.tsx`, sidebar (`layouts/sidebar/navPrimitives.tsx` → `SavedViewNavItem` / `SavedViewNavList`, listed by `Sidebar.tsx` and `ClassicSidebar.tsx`), command palette (`components/CommandPalette/sources/savedViewSource.ts`).

## Data model & key fields
Mongo collection from model name `SavedView` (`SavedViewDoc`), `_id` = uuid string:
`tenantId`, `ownerId`, `name` (≤ `SAVED_VIEW_NAME_MAX` = 60, trimmed), `icon` (default `''` — no picker in the UI yet, so it is nearly always empty and falls back to the `checks` glyph), `color` (default `null`, **not settable through the API** — no field on `CreateSavedViewDto`/`UpdateSavedViewDto`), `scope` (default `'issues'`, indexed), `shared` (default false, indexed), `schemaVersion` (default `SAVED_VIEW_SCHEMA_VERSION` = 1, reserved for migrating the `query` shape), `query` (`Schema.Types.Mixed`), `order`, `createdAt`/`updatedAt` (`timestamps: true`).
Indexes: `{tenantId, ownerId}` (covers `findVisible`'s owner branch and `countByOwner`) and `{tenantId, shared}` (the shared branch).

`SavedViewQuery` (`domain/saved-view.types.ts`) = `{ kind: IssueKind; view: 'board'|'list'|'timeline'; filters: Record<string,string[]>; sort: {field,dir}|null; search: string }`. `filters` is stored **exactly** in the frontend's `FilterSelections` shape, so there is no mapping layer.

`SavedViewResponseDto` is **flat** (CLAUDE.md convention): the `query` object is spread into `kind`, `view`, `filters`, `sort`, `search` on the way out — but the request body still nests them under `query`. Frontend mirror: `SavedViewDto` in `frontend/src/types/dto.ts`.

Caps: `SAVED_VIEW_PER_USER_MAX` = 50, enforced only in `CreateSavedViewUseCase` (via `repo.countByOwner`) — the entity and repository cannot see siblings.

## Scope (which board a view belongs to)
`scope` is a **key, never a path**: `issues` (`SCOPE_ISSUES`), `issues-me` (`SCOPE_ISSUES_ME`), `team:<teamId>` (`teamScope(id)`). Both sides guard it:
- Backend: `SAVED_VIEW_SCOPE_PATTERN` = `/^[a-z][a-z0-9-]*(:[A-Za-z0-9_-]+)?$/`, `SAVED_VIEW_SCOPE_MAX` = 80, applied by `@Matches` on `CreateSavedViewDto.scope`.
- Frontend: `savedViewPath(scope)` in `scope.ts` is the **only** place a saved-view URL is built (`savedViewHref` → `{pathname, search: '?sv=…'}`); unknown scopes fall back to `/issues`, and the team id is `encodeURIComponent`-ed.
Reason for both: a shared view is authored by one user and opened by the whole workspace, so a path-shaped value (`//evil.example`) would be a protocol-relative href — an open redirect delivered as a saved view. **Never add a scope that stores a path, and never build a `?sv=` URL outside `scope.ts`.**
`isSavedViewActive(pathname, search, view)` compares *both* pathname and `sv` — a `NavLink` pathname match would light every row of the current board.

## Permissions & ordering
- Visibility: `findVisible(tenantId, userId)` = `{tenantId, $or: [{ownerId: userId}, {shared: true}]}`. There is no per-team or per-user share list.
- Mutation: `canMutateSavedView(view, actor)` → `view.ownerId === actor.id || actor.role === Role.ADMIN`. **No other exception** — sharing a view does not let others edit it (asserted in `saved-view.permissions.spec.ts` and in `saved-views.e2e-spec.ts`, which expects 403). `findById`/`delete` are tenant-scoped only, so this check in the use-case is the sole gate.
- Error mapping (`SavedViewsController.toHttpError`): `'Forbidden'` → 403, `'Saved view not found'` → 404 (a cross-tenant id looks identical to a missing one, deliberately), anything else → 400. `POST` failures (50-cap, name too long) are always 400.
- Ordering: `sortSavedViews(views, userId)` = my views by my `order`, then everyone else's shared views by `name.localeCompare`. `order` is **only meaningful inside one owner's list** — never compare across owners. `ReorderSavedViewsUseCase` ignores ids the actor doesn't own and de-duplicates ids via `new Set` so a repeat can't skew the sequence. New views get `order = count` (end of the owner's list).
- There is **no "default view"** concept — no per-user or per-board default flag anywhere in the module. The board's own default state is the absence of `?sv=`.

## API surface
All under `/v1/saved-views`, JWT-authenticated. The list route is `@AuthenticatedOnly()` (a saved view is the caller's own); the mutation routes are `@Requires(Permission.SAVEDVIEW_WRITE)`:
- `GET /saved-views` — mine + every shared view in the tenant, already sorted by `sortSavedViews`.
- `POST /saved-views` — `{name, icon?, shared?, scope?, query}`; owner is always the caller. 400 on cap/validation.
- `PATCH /saved-views/:id` — `{name?, shared?, query?}` (owner or admin). No `scope` update — a view cannot be moved between boards.
- `DELETE /saved-views/:id` — owner or admin, returns `{ok: true}`.
- `PUT /saved-views/reorder` — `{ids: string[]}`, returns the re-sorted list; ids not owned by the caller are silently ignored. **No frontend caller exists yet** (`api.ts` has no reorder mutation).

## How filter state is serialized (and stays in sync with the URL)
`frontend/src/components/filterParams.ts` is the contract:
- Filters ride as **repeated, prefixed params**: `FILTER_PARAM_PREFIX = 'f.'` → `?f.status=todo&f.status=doing` (repeated, not comma-joined, because status keys are team-authored and a date range is stored as `"<start>..<end>"`). Read with `readFilterParams`, written in place with `applyFilterParams` (which clears every existing `f.*` first — it replaces, never merges).
- Search: `SEARCH_PARAM = 'q'`, `applySearchParam`; empty removes the param. `useSearchParam` debounces 350 ms.
- View: `VIEW_PARAM = 'view'`, `readBoardView`/`applyBoardView`; `board` is the default and is written as the *absence* of the param.
- Sort: `SORT_PARAM`/`DIR_PARAM` in `features/issues/useIssueSort.ts`, `applyIssueSort`; `isIssueSortField` gates the four valid fields (`id`, `created`, `updated`, `severity`). No sort is the default (`NO_ISSUE_SORT = null`) and removes both params.
- Kind (workspace board only): `applyKindViewParams` in `IssuesPage.tsx` — `kind=bug`, task is the absence.
Applying a view must write **all** of these into **one** `URLSearchParams` object: react-router builds its next params purely from what it is handed, so two `setSearchParams` calls in one tick both read the same stale snapshot and the second discards the first (see the `buildKindViewParams` note in `IssuesPage.tsx`). That is why `useSavedView` takes a `write(params, applied)` callback instead of letting boards call setters.

## Relationships to other modules
- [[module-issues]] — the only entity a saved view describes. `SavedViewQuery.kind` is `IssueKind`; sort fields come from `useIssueSort`'s `IssueSortField`; the shared filter axes a view stores are `ISSUE_FILTER` keys in `features/issues/issueFilters.ts` (`assigneeId`, `createdBy`, `createdAt`, `resolvedAt`). `IssuesPage.tsx` is the reference consumer (`SCOPE_ISSUES` / `SCOPE_ISSUES_ME`).
- [[module-teams]] — `teamScope(teamId)` is the scope of every team-board view, and a view's `status` filter holds that team's `TeamStatusConfig.key`s. Status keys are deliberately **not** pruned (see gotchas).
- [[module-bugs]] — `BugsBoardPage.tsx` renders `SavedViewBar` only when `teamId` is set, with `kind: IssueKind.BUG` and `severity` sort allowed.
- [[module-tasks]] — `MyTasksPage.tsx` does the same with `kind: IssueKind.TASK` and strips a `severity` sort on apply (a task list's `SortMenu` can't show or undo it).
- [[module-roadmaps]] — the `roadmapItemId` filter category is validated on apply against `useRoadmaps()` items; a deleted roadmap item's id is pruned out of a stored view.
- [[module-users]] — `ownerId` is a user id; `useAuth().user.id` drives `groupSavedViews` (mine vs shared) and `canDeleteSavedView`, and `Role.ADMIN` is the admin override.
- [[module-search]] — `components/CommandPalette/sources/savedViewSource.ts` turns `useSavedViews()` output into `group: 'views'` palette items, resolving the destination with `savedViewPath` (no ownership filtering there, on purpose, so the palette can't disagree with the sidebar).

## Gotchas & conventions
- **Request nests, response is flat.** `POST`/`PATCH` take `{query: {...}}`; `GET` returns `kind/view/filters/sort/search` at top level (`SavedViewMapper.toDto`). `SavedViewBar` compares `buildSavedViewQuery(...)` against the *flat* `activeView` fields via `JSON.stringify` to decide "Modified" — keep the two field lists identical or the bar shows a permanent "Modified".
- **`query` is only `@IsObject()`-validated server-side.** There is no nested schema check, so any row can be malformed or stale. Never read `activeView.filters` etc. raw — go through `sanitizeSavedViewQuery`, which degrades each field independently (bad `kind` → task, bad `view` → board, bad `filters` → `{}`, bad/unknown sort field → `null`, bad `search` → `''`).
- **Adding a new filter category costs nothing on the backend** (filters are a free-form `Record<string,string[]>`) but two things on the frontend: the category id must be the same string the board's `FilterCategory.id` uses and the same key `issueSharedFilterParams` reads, and — if the category's ids can be deleted (projects, roadmap items, users) — it should be added to the `valid` map passed to `useSavedView`. A category *absent* from `valid` is passed through untouched, which is the intended answer when the truth isn't cheaply available. If you invent a category and forget the id-string match, the saved value silently filters nothing.
- **Don't prune `status`.** All three boards deliberately leave it out of `valid`: `columns` is empty on first render, so pruning would drop *valid* selections. A stale status key just matches nothing.
- **Date filters freeze.** A range is stored as a resolved `"<start>..<end>"` string, never as a preset ("this week"). Presets exist only in the UI and are resolved at pick time — storing a preset would make a saved view drift to a different window each time it is opened.
- **The apply effect is one-shot per `pathname|sv`.** `useSavedView` keys off a `applied` ref and reads `valid`/`write` through refs, because `views` gets a new identity on every `GET /saved-views` refetch (including the invalidate after saving) — re-running would yank the board back to the saved state while the user is editing it. Consequence: a stale id can survive one apply if its option list hadn't loaded; that race is deliberate.
- **Opening a view on the wrong board redirects.** If `savedViewPath(activeView.scope) !== pathname`, `useSavedView` navigates to the right board (replace) instead of applying another team's statuses against these columns. An `sv` that isn't visible/doesn't exist toasts `savedViews.cannotOpen` and strips the param.
- **Only team boards can save** on `/bugs` and `/tasks` (`SavedViewBar` is rendered behind `teamId &&`), because a standalone or project-scoped board has no scope key to return to. The workspace board covers the team-less case with `issues`/`issues-me`.
- **The picker hides itself** when the user has no views at all (`SavedViewPicker` returns `null`), leaving just the "Save view" button.
- **Sidebar delete mirrors the backend gate** via `canDeleteSavedView(view, {id, isAdmin})` in `navPrimitives.tsx`; the toolbar picker only offers delete on `owned` rows. Keep the two in step with `canMutateSavedView`, or the button 403s on click.
- All user-facing text goes through `t('savedViews.*')` (`i18n/en.ts`, `i18n/ko.ts`), and every control is from `@/components/ui`.

## Related skills
[[module-issues]] [[module-bugs]] [[module-tasks]] [[module-teams]] [[module-roadmaps]] [[module-search]] [[module-users]]
