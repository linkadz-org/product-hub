---
name: module-cycles
description: Use when working on Cycles (Sprints) — Scrum sprint scheduling, rollover and history for a team, at backend/src/application/cycles (+ presentation/teams/team-cycles.controller.ts) and frontend/src/features/cycles. Related to [[module-teams]] (rhythm config on TeamEntity), [[module-issues]] (cycleId, rollover), [[module-roadmaps]] (the roadmap sprint layer derives from these), [[module-activity-log]] (every detach is recorded), [[module-admin]], [[module-mcp]].
---

# Module: Cycles (Sprints)

**Apps/paths:**
`backend/src/application/cycles`, `backend/src/infrastructure/cycles`, `backend/src/presentation/teams/team-cycles.controller.ts`, `frontend/src/features/cycles`

## Purpose
A team's Scrum sprint rhythm: fixed-length dated windows ("Cycle 1", "Cycle 2"…) that issues are planned into. A team runs either **auto** (a lazy scheduler mints cycles on a cadence and rolls unfinished work forward) or **manual** (the team hand-plans each window). Every cycle tracks live scope/completed rollups while open and freezes them at close, plus a burn-up chart reconstructed from issue timestamps.

Every way an issue's `cycleId` changes in bulk now writes change history, and the cycles a team runs are also read *from outside a team board* — the roadmap merges several teams' cycles into a shared sprint axis.

## Where it lives
- Backend: `presentation/teams/team-cycles.controller.ts` (`TeamCyclesController`, routes nested under `/teams` — "a cycle only exists as part of a team's rhythm"); use-cases in `application/cycles/use-cases/cycle.use-cases.ts`; domain entity/rules in `domain/entities/cycle.entity.ts` + `cycle.props.ts`; date math in `domain/cycle-dates.ts`; burn-up reconstruction in `domain/cycle-burndown.ts`; **history writing in `domain/cycle-activity.ts` (`recordCycleIdChanges`)**; the no-cron scheduler in `services/cycle-scheduler.service.ts` (which also exports `recordRolloverActivity`); Mongoose schema in `infrastructure/cycles/entities/cycle.schema.ts`. Specs: `use-cases/cycle-detach-activity.spec.ts`, `services/cycle-rollover-activity.spec.ts`, `services/cycle-scheduler.service.spec.ts`.
- Frontend: `TeamCyclesPage.tsx` (row-per-cycle history + plan view), `CycleControls.tsx` (per-row controls, `CarryOverBadge`, unfinished-issue ghosts, and the new **`IssueCycleChip`**), `CycleInsights.tsx`, `CycleBurnupChart.tsx`, `components/CycleFormDialog.tsx`, `components/TeamCyclePlanner.tsx`, `usePlanCycles.ts`, `api.ts` (React Query hooks incl. `useCycles`, `useFocusedCycle`, **`useCycleLookup`**), `dates.ts` (`shortDay`, `todayIso`, `cycleStatusBadge`, `daysLeftLabel`), `CycleIcon.tsx`.

## Data model & key fields
`CycleDoc` / `CycleProps` (collection `cycles`, unique index `{teamId, number}`):
- `teamId`, `number` (auto-incremented per team, identity + fallback label "Cycle N")
- `name` (`''` = show "Cycle N"), `startDate`/`endDate` (ISO `YYYY-MM-DD`, **inclusive**)
- `description` (sprint goal, plain text, `null` unset; editable on any cycle incl. closed; **lost on a rhythm rebuild**)
- `scopeCount`/`scopePoints`/`completedCount`/`completedPoints` — 0 until close (frozen), live-computed on read while open
- `unfinishedIds: string[]` — issue ids the boundary sweep moved away at close
- `closedAt: Date | null` — set once by the boundary sweep (also a write-once concurrency claim)
- `CycleStatus` enum (`upcoming`/`active`/`completed`) — **derived from dates on read, never stored**
- Filter sentinels `CYCLE_FILTER_CURRENT`/`_UPCOMING`/`_NONE`, resolved server-side by `CycleSchedulerService.resolveCycleFilter`
- On `TeamEntity`: `cyclesEnabled`, `cycleMode` (`CycleMode.AUTO`/`MANUAL`), `cycleLengthWeeks` (1–4), `cycleCooldownWeeks` (0–2), `cycleStartDay`, `cycleStartDate`, `cycleAutoRollover`
- On `IssueEntity`: `cycleId: string` — the join field; `''` means no cycle

`MovedIssue` (`application/issues/repositories/issue.repository.ts`) is the shape both bulk movers now return: `{ id, shortId, fromCycleId, toCycleId }`. `moveUnfinishedIssues` and `clearCycleIds` used to return a **count**; they return the moved rows so history can name them.

## API surface
All nested under `/teams` (`TeamCyclesController`):
- `GET /teams/:teamId/cycles` — list, newest-window-first; **this read advances the lazy scheduler**
- `GET /teams/:teamId/cycles/:cycleId/burndown` — burn-up series + assignee/label/project breakdowns
- `POST /teams/:teamId/cycles` — manual-cadence only; dates must not overlap a sibling cycle
- `PATCH /teams/:teamId/cycles/:cycleId` — goal/description on any cycle; name/dates manual-only
- `DELETE /teams/:teamId/cycles/:cycleId` — manual-cadence only; passes `requesterId`/`requesterName` so the detached issues get history rows
- `PATCH /teams/:teamId/cycle-config` — patch the rhythm (`UpdateTeamCycleConfigDto`); also takes the requester; returns `TeamResponseDto` **resolved through `ResolveTeamPrefixLockUseCase.one()`** (see Gotchas)

Joining an issue to a cycle is not a cycles endpoint — it is `PATCH /issues/:id { cycleId }` (see [[module-issues]]).

## Relationships to other modules
- **[[module-teams]]**: the rhythm config lives entirely on `TeamEntity`, edited via `PATCH /teams/:teamId/cycle-config`; a cycle never exists without a team and is never cross-team. That controller also depends on `ResolveTeamPrefixLockUseCase` because it returns a whole team DTO that Settings renders the ref-prefix input from.
- **[[module-issues]]**: issues carry `cycleId`; rollups, burn-up and every detach key off it. `completedStatusKeysFor(team.issueType)` reads the issue domain's `COMPLETED_STATUS_KEYS`. The dependency runs in reverse too: `CreateIssueUseCase` reads `ICycleRepository` to auto-join a new issue to its team's ACTIVE cycle, and `GetIssuesUseCase` calls `ensureCyclesCurrent`/`resolveCycleFilter` on every team-scoped list read. `UpdateIssueUseCase` is the guard that matters for writes: it refuses a cycle that isn't the issue's own team's ("Cycle not found") and refuses a **completed** cycle ("Completed cycles cannot take new issues"). `carryOverCount` (incremented by `moveUnfinishedIssues`, reset on a fresh `cycleId`) drives the "Carried over ×N" badge.
- **[[module-roadmaps]]** *(new)*: the roadmap sprint layer is built entirely on this module's read API. `useRoadmapSprints(roadmapId)` calls `GET /teams/:teamId/cycles` through `useQueries` for exactly the cycle-running teams that own a task on that roadmap — **reusing the `['cycles', teamId]` query key `useCycles` writes**, so a visited team board has already paid for it. It merges cycles from different teams by their `startDate_endDate` **window** (a roadmap is not one team's board, so a cycle *id* means nothing at roadmap level) and keeps `cycleIdByTeam` so a write can pick the right team's cycle. Moving a backlog item between sprints is N × `PATCH /issues/:id { cycleId }`, one per linked task — there is no roadmap-side cycle field and no bulk endpoint. Padding the team list is a real cost: every extra team read advances that team's lazy scheduler.
- **[[module-activity-log]]** *(new)*: `domain/cycle-activity.ts#recordCycleIdChanges` is the single place a bulk `cycleId` change becomes history — one `AuditEntity.ISSUE` row per moved issue, `changes: [{ field: 'cycleId', oldValue, newValue }]`, `entityRef = shortId || id`, `automated: true`, and **one shared `at`** so the UI can group a sweep into a single "N issues moved" entry. Four callers: the date-driven rollover (`recordRolloverActivity` in the scheduler — the *only* caller allowed `AuditActor.SYSTEM`, because nobody acted), and the three admin-driven `clearCycleIds` paths (delete a cycle, rebuild an auto team's rhythm, turn cycles off), which keep the admin's real identity. `cycles.module.ts` imports `ApplicationAuditLogModule` for this.
- **[[module-projects]] / [[module-labels]]**: `GetCycleBurndownUseCase`'s breakdown reads `issue.projectId` and `team.labels` alongside the assignee bucket.
- **[[module-saved-views]]**: a saved view's `query` is an opaque filter record for one of three board scopes (`issues`, `issues-me`, `team:<id>`), so a board's `?cycle=` filter rides along inside it. Because the filter is stored as a **sentinel** (`current`/`upcoming`/`none`) and resolved server-side by `resolveCycleFilter`, a saved "current sprint" view never goes stale. `/roadmaps` is deliberately not a saved-view scope — the roadmap's `?sprint=` lives in the URL only.
- **[[module-admin]]**: `TeamCyclesEditor` (in `AdminSettingsPage.tsx`) is the only UI for a team's sprint rhythm and calls `useUpdateCycleConfig`; a manual team embeds `TeamCyclePlanner`.
- **[[module-mcp]]**: `list_cycles`, `get_cycle_burndown`, `get_team_velocity` call `GetTeamCyclesUseCase`/`GetCycleBurndownUseCase`. MCP resolves `current`/`next`/`last` itself on the fetched list rather than via `resolveCycleFilter`, to avoid running the lazy scheduler twice in one call; `last` is MCP-only.

## Gotchas & conventions
- No cron: every read that touches cycles calls `ensureCyclesCurrent` first (lazy scheduler) — idempotent, cheap when nothing's due, safe under concurrency (unique `(teamId, number)` for generation, write-once `closedAt` for stat-freezing). **Consequence:** any new caller that lists a team's cycles is triggering scheduling, so never fetch cycles for teams you aren't showing.
- **`AuditActor.SYSTEM` means nobody acted.** Reserved for the calendar-driven rollover. A person who triggers a cascade (deleting a cycle, changing a rhythm, disabling cycles) keeps their identity and the rows carry `automated: true` — that's what `cycle-detach-activity.spec.ts` pins. Attributing a rollover to whichever reader happened to advance the lazy scheduler would be a lie; attributing an admin sweep to SYSTEM was the bug that spec was written for.
- `moveUnfinishedIssues`/`clearCycleIds` return `MovedIssue[]`, not a number — a fake in a spec that still returns `0` will break `.length` and the history call.
- **Rollover carries only unfinished work** (`status: { $nin: completedStatusKeys }`), which is what "Carried over ×N" counts. Nothing on the server stops a *manual* move from pulling finished work out of a closed cycle, which silently rewrites a number a retro ran on — the roadmap's `useSprintMove` is where that is guarded, by asking the user.
- A **rhythm change** on a team that stays enabled AND stays auto wipes and renumbers *every* cycle (closed history included) from Cycle 1 — the sprint goal goes with it, and every detached issue now gets a history row. Disabling cycles is gentler: only not-yet-started cycles are deleted.
- Auto team: hand-editing name/dates is rejected (`CYCLES_NOT_MANUAL`). Cycle numbers are never reused; list order is by `startDate` (newest window first), not by number.
- `unfinishedIds` + frozen stats satisfy `completedCount + unfinishedIds.length === scopeCount` by construction.
- `endDate` is **inclusive of that day**. Anything drawing a cycle on a continuous axis must add a day (see the roadmap Gantt bands) or the window stops 24 hours short.
- `useCycleLookup(teamIds, enabled)` is the `cycleId → CycleDto` resolver for board cards/rows (same shape as `useTeamLabelsLookup`). It filters to `cyclesEnabled` teams, shares the `['cycles', teamId]` cache key, and takes `enabled=false` for public pages with no `/teams` access. Pair it with `IssueCycleChip` — the board banner says which cycle you *scoped* to, the chip says which cycle a card *is in*, and both render nothing without a cycle so "unplanned" reads as an absence.
- `IssueCycleChip` deliberately mirrors roadmaps' `SprintChip` (same size, same `secondary`-when-ACTIVE variant rule, same hover content). Restyle one and restyle both.
- `PATCH /teams/:teamId/cycle-config` returns the whole team, so the controller must resolve the prefix lock itself — leaving it at the mapper default offers a ref-prefix edit the API then rejects.
- Follow CLAUDE.md's flat-DTO rule: `CycleResponseDto`/`CycleBurndownResponseDto` are flat, and all user-facing text goes through `t()` (`cycles.*`, `sprints.*`).

## Related skills
[[module-teams]] [[module-issues]] [[module-roadmaps]] [[module-activity-log]] [[module-saved-views]] [[module-planning]] [[module-projects]] [[module-labels]] [[module-admin]] [[module-mcp]]
