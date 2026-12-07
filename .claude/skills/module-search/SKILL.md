---
name: module-search
description: Use when working on Search — the workspace-wide `GET /v1/search` fan-out over pre-normalized `searchText` fields at backend/src/{presentation,application,infrastructure}/search, and the ⌘K command palette at frontend/src/components/CommandPalette that consumes it. Related to [[module-issues]], [[module-docs]], [[module-projects]], [[module-reports]], [[module-roadmaps]], [[module-saved-views]], [[module-collab]].
---

# Module: Search & Command Palette

**Apps/paths:** `backend/src/presentation/search` · `backend/src/application/search` · `backend/src/infrastructure/search` · `backend/src/shared/utils/search-text.util.ts` + `search-body.util.ts` · `backend/scripts/backfill-search-text.ts` · `frontend/src/features/search/api.ts` · `frontend/src/components/CommandPalette`

## Purpose
One endpoint (`GET /v1/search`) that fans a single query out across six sources — issues, docs, doc pages, projects, reports, test cases, roadmap items — and returns pre-grouped hits that already carry their own `url` and `icon`, so the frontend never has to know how to link to a given type. Matching is accent-insensitive: "dang nh" finds "Đăng nhập", because every searchable document stores a denormalized, diacritics-stripped, lowercased `searchText` alongside its real fields.

The only consumer today is the ⌘K / Ctrl+K command palette, mounted once in `AppLayout`. The palette is more than a search box: remote results are just one of five sources it merges with recents, saved views, go-to-page commands and create actions.

## Where it lives
- **Presentation:** `search.controller.ts` — a single `GET /search`, reads `auth.tenantId` from the JWT, delegates to `GlobalSearchUseCase`. Registered via `SearchPresentationModule` in `presentation/presentation.module.ts`.
- **Application:** `use-cases/global-search.use-case.ts` (fan-out, merge, score, sort, cap), `dtos/search-query.dto.ts` (`q` 2–64 chars, optional `types[]`, `limit` 1–20 default 8), `domain/enums/search-type.enum.ts` (`SearchType`), `domain/search-result.type.ts` (`SearchHit`/`SearchGroup`/`SearchQuery`), `repositories/searchable.repository.ts` (the `ISearchableRepository` interface + its Symbol DI token).
- **Infrastructure:** `search-infra.module.ts` registers the seven implementations into the *one* `ISearchableRepository` token via a `useFactory` that collects them into an array. `search-query.util.ts` holds the shared helpers (`escapeRegex`, `clampSearchLimit`, `boundedCandidateLimit`, `SEARCH_CANDIDATE_MULTIPLIER = 10`, `SEARCH_GROUP_LIMIT_MAX = 20`, `EXACT_MATCH_SCORE = 1000`). `repositories/{issue,doc,doc-page,project,report,roadmap-item}-search.repository.ts` — note `report-search.repository.ts` exports **two** classes (`ReportSearchRepository`, `TestCaseSearchRepository`).
- **Text pipeline:** `shared/utils/search-text.util.ts` (`normalizeSearchText`, `buildSearchText`, `SEARCH_BODY_MAX = 5000`), `shared/utils/search-body.util.ts` (`computeSearchBody = normalizeSearchText(plainText(html).slice(0, SEARCH_BODY_MAX))`).
- **Backfill:** `backend/scripts/backfill-search-text.ts` (`npm run backfill:search-text`, dry-run by default, `--apply`, `--only=<collection>`).
- **Frontend:** `features/search/api.ts` (`useGlobalSearch`, `shouldSearch`, `MIN_QUERY_LENGTH = 2`, `searchKeys`), `components/CommandPalette/CommandPalette.tsx` (dialog + shortcut + keyboard nav), `useCommandItems.ts` (`mergeCommandItems` — the pure ordering rule), `types.ts` (`CommandItem`, `CommandGroup`), `sources/{navSource,actionSource,recentSource,savedViewSource,searchSource}.ts`. Mounted at `layouts/AppLayout.tsx:39`.

## Data model & key fields
There is **no `search` collection**. Every source collection carries denormalized fields, written by its own repository's `toDocument()` and indexed `{tenantId: 1, <field>: 1}`:

| collection | field(s) | formula (repository) |
|---|---|---|
| `issues` | `searchText` | `buildSearchText(title, shortId)` |
| `docs` | `searchText` | `buildSearchText(title, tags.join(' '))` |
| `docpages` | `searchText`, `searchBody` | `buildSearchText(title)` · `computeSearchBody(content)` |
| `projects` | `searchText` | `buildSearchText(title, subtitle)` |
| `reports` | `searchText`, `casesSearchText: string[]` | `buildSearchText(title, subtitle, module)` · one entry per testing-section case, `buildSearchText(c.shortId, c.area)` |
| `roadmaps` | `searchText`, `itemsSearchText: string[]` | `buildSearchText(title, description)` · one entry per item, `buildSearchText(i.title, i.shortId)` |

Wire shape (`SearchHitDto`/`SearchGroupDto` in `frontend/src/types/dto.ts`, flat per CLAUDE.md): `{ groups: [{ type, total, items: [{ id, ref, title, subtitle, url, icon, score, updatedAt }] }] }`. `total` may exceed `items.length` (group capped by `limit`).

## API surface
- `GET /v1/search?q=&types[]=&limit=` — any authenticated user: `@AuthenticatedOnly()`, because one route fanning out over six object types cannot carry a single `@Requires` (the real gate is per-repository, inside the fan-out). `q` < 2 or > 64 chars → **400** from the DTO (the use-case also early-returns below 2, but the DTO is the boundary). `limit` outside 1–20 → 400. `types` filters which repositories run.

No public/unauthenticated search surface exists — see [[module-public]] for share links, which are separate.

## How the fan-out works
1. `GlobalSearchUseCase.execute` normalizes `q` with `normalizeSearchText`, truncates to 64, returns `{groups: []}` below 2 chars.
2. Selects repositories by `types` (all if absent) and runs them **in parallel**, each wrapped in `withTimeout` (`SEARCH_TIMEOUT_MS` token, default `DEFAULT_TIMEOUT_MS = 1500`). A throwing or slow repository logs a `Logger.warn` naming its `type` and yields `null` — its group is dropped, the rest of the response still returns.
3. Groups are merged **by `type` with `items.concat` + `total +=`**, never by assignment — `DocSearchRepository` and `DocPageSearchRepository` both report `SearchType.DOC`.
4. Ranking (`GlobalSearchUseCase.score`, applied only when a hit's `score` is falsy): base `100`; `300` if the needle matches at a word boundary of `title + ref`; `500` if `title + ref` starts with the needle; `+50` if `updatedAt` is within 7 days. A repository-set `EXACT_MATCH_SCORE = 1000` (exact issue ref) always wins. Then sort desc, `slice(0, limit)`.
5. Group order in the response is the registration order in `search-infra.module.ts`'s `IMPLS`: issue, doc (+ doc pages merged in), project, roadmap-item, report, testcase.

**Regex, not a Mongo text index.** Every filter is `new RegExp(escapeRegex(q))` — unanchored, **no `i` flag** (both sides are already lowercased by `normalizeSearchText`; adding `i` only costs index eligibility). The `{tenantId, searchText}` btree indexes narrow the scan to one tenant's slice; they cannot seek into a substring. `ISearchableRepository` is the documented swap point for a real engine (Atlas Search / Meilisearch) later.

## Command palette (frontend)
- Opened by `metaKey||ctrlKey + k` on a `window` keydown listener — **intentionally with no editable-context guard**, so it fires from inside inputs and the rich-text editor too. Nothing else in the codebase binds ⌘K today.
- 200 ms debounce (`DEBOUNCE_MS`) between the raw input and the query state; `useGlobalSearch` additionally gates on `shouldSearch(q)` (≥2 chars), keeps previous rows via `placeholderData: (prev) => prev`, and `staleTime: 30_000`.
- `mergeCommandItems`: **empty query → `[...recent, ...local]`**; typed query → `[...searchSource(groups), ...local.filter(title includes needle)]`. `local` is built in order `savedViewSource → navSource → actionSource`.
- Sources: `recentSource` (localStorage `ph_palette_recent`, `RECENT_MAX = 10`, shape-validated, `rememberRecent` called on every run), `savedViewSource` (destination from `savedViewPath(v.scope)`, never a stored path), `navSource(isAdmin)` (derived from `NAV_AREAS` in `layouts/sidebar/menuConfig` — filters `adminOnly` at *both* area and item level, skips parent rows with `children` and rows with a `search` query), `actionSource(canEditDelivery)` (`/tasks/new`, `/bugs/new`; hidden entirely without write permission), `searchSource(groups)` (uses the backend's `url`/`icon` verbatim; unknown `type` degrades to a missing group label, not a crash).
- Search failing is a non-event: `isError` renders the `palette.searchUnavailable` line and the local sources still list. All strings go through `t('palette.*')`.

## Relationships to other modules
- [[module-issues]] — `IssueSearchRepository` filters `issues.searchText` and reuses `exactRefSearch` from `infrastructure/issues/repositories/issue.repository.ts` to boost an exact `shortId` to `EXACT_MATCH_SCORE`. `issue.repository.ts` also uses `searchText` for its own list-page search branch. Hit URL `/issues/:shortId`.
- [[module-docs]] — two repositories: docs (`searchText` = title + tags) and doc pages (`$or: [{searchText}, {searchBody}]`, URL `/docs/:docId/:pageId`), both reporting `SearchType.DOC`.
- [[module-collab]] — `collab/src/mirror.ts` writes `docpages.searchBody` with the **raw Mongo driver**, bypassing Mongoose, using its own `computeSearchBody` built from the synced `searchText.ts` + `plainText.ts` copies. Realtime edits are only searchable because of that line.
- [[module-projects]] — `activeProjectFilter` hard-codes `deletedAt: null`; `findLiveProjectIds` in the report repositories queries `projects` so reports of soft-deleted projects disappear too.
- [[module-reports]] — `ReportSearchRepository` (project-scoped reports) and `TestCaseSearchRepository` (cases inside `sections[type=testing].cases`, URL anchored `#<shortId>`, title `shortId · area` matching `caseLabelOf` in `ReportSections.tsx`).
- [[module-roadmaps]] — `RoadmapItemSearchRepository` selects boards via `itemsSearchText` then re-matches each item in memory with `itemMatchesQuery`.
- [[module-saved-views]] — `savedViewSource` turns `useSavedViews()` rows into palette commands via `savedViewPath(v.scope)`.
- [[module-auth]] / [[module-tenants]] — `tenantId` comes only from `JwtPayload`; it is never a query parameter.

## Gotchas & conventions
- **A new searchable type is a new file, not a use-case edit.** Implement `ISearchableRepository` and add it to `IMPLS` in `search-infra.module.ts`. Forgetting the `IMPLS` entry means silence, not an error.
- **Two repositories may share one `SearchType`.** Merge by concatenating; keying a Map/object by type and assigning silently drops half the results (this is exactly why the merge loop looks the way it does).
- **The write path owns the index.** Changing a `searchText` formula in a repository's `toDocument()` means changing the matching `TARGETS` entry in `backfill-search-text.ts` *and* re-running the backfill, or old documents drift out of search. `search-fields.spec.ts` pins the formulas.
- **`searchBody` has three writers** — `DocPageRepository.toDocument`, `collab/src/mirror.ts`, and the backfill. They must compute identical values; `computeSearchBody` is the backend's single source, and collab keeps a hand-mirrored copy for a documented module-resolution reason.
- **Never add an import to `search-text.util.ts`.** It is copied verbatim into `collab/src/searchText.ts` by `collab/scripts/sync-shared.ts`; collab's `npm run typecheck` fails when the copies drift. (`search-body.util.ts` is deliberately *not* synced.)
- **`normalizeSearchText` handles `đ`/`Đ` explicitly** — NFD does not decompose it. That line is the usual bug in Vietnamese normalizers.
- **Don't add the `i` regex flag.** Both sides are already lowercased; it only disqualifies the index.
- **Post-filtering repositories can't `.limit(limit)` directly.** Report, test case and roadmap-item read `boundedCandidateLimit(limit)` = 10× rows because rows are discarded *after* the DB (deleted project, non-matching item), then `slice(0, limit)`. Their `total` is the post-filter count, not a `countDocuments`.
- **Projection matters.** `ReportSearchRepository` excludes `sections` (`{sections: 0}`) — `TestCaseSearchRepository` cannot, it needs the cases. `RoadmapItemSearchRepository` drops `description/columns/publicToken`.
- **`SEARCH_TIMEOUT_MS` is a Symbol token, not a constructor default.** A plain `number` parameter has no provider and kills the app at boot.
- **Re-match, never index-align.** `casesSearchText[i]` / `itemsSearchText[i]` only tell you *which document* matched; `matchingTestCases` and `itemMatchesQuery` recompute `buildSearchText(...)` on the real object so each hit carries its own `id`/`shortId`.
- **Frontend mirrors the 2-char minimum** (`shouldSearch`) so a short query never 400s from the browser. Keep the two in step if the DTO bound changes.
- Palette rows must keep using `src/components/ui` (`Dialog`, `Input`, `Spinner`) and `t()` keys, and the dialog becomes a fullscreen sheet below `sm` — the responsiveness rule in CLAUDE.md.

## Related skills
[[module-issues]] [[module-docs]] [[module-projects]] [[module-reports]] [[module-roadmaps]] [[module-saved-views]] [[module-collab]] [[module-auth]] [[module-public]]
