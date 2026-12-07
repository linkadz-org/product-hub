---
name: module-audit-log
description: Use when working on Audit Log — the append-only change-history store (collection behind AuditLogSchema) that now backs both the project "History" dialog and the workspace-wide activity timeline, at backend/src/{presentation,application,infrastructure}/audit-log and frontend/src/features/audit-log. Related to [[module-activity-log]], [[module-reports]], [[module-projects]], [[module-public]].
---

# Module: Audit Log

**Apps/paths:** `backend/src/presentation/audit-log`, `backend/src/application/audit-log`, `backend/src/infrastructure/audit-log`, `frontend/src/features/audit-log`

## Purpose
The append-only record of *who changed what field, when*. Originally only test-case results
and report edits; it is now the **storage + write port for the whole workspace's activity
log** — issues, doc pages, roadmap items and cycle membership all append rows here too.

Two reading surfaces sit on the same collection:
1. **This module's own** `GET /v1/projects/:projectId/audit-log` — a project's change list,
   rendered by reports' `HistoryDialog`.
2. **[[module-activity-log]]** — the per-object timeline (`GET /v1/activity`) served by
   `presentation/activity-log/activity-log.controller.ts`. Its use-case, DTOs and mapper
   physically live under `application/audit-log`, but all display/UX questions belong to that
   skill. This skill owns the schema, enums, entity and repository port.

## Where it lives
- Domain: `application/audit-log/domain/entities/audit-log.entity.ts` + `audit-log.props.ts`,
  `domain/enums/audit.enums.ts`.
- Port: `application/audit-log/repositories/audit-log.repository.ts` (`IAuditLogRepository`,
  `AuditEntityRef`, `AuditLogPaginationResponse`).
- Use-cases (`application/audit-log/use-cases`):
  - `GetAuditLogUseCase` — project history (the legacy read).
  - `RecordActivityUseCase` — **the write path every other slice uses**.
  - `GetActivityUseCase` — per-object timeline read (owned by [[module-activity-log]]).
- DTOs/mappers: `dtos/audit-log.response.dto.ts` + `mappers/audit-log.mapper.ts` (project
  history); `dtos/activity-entry.response.dto.ts`, `dtos/activity-query.dto.ts`,
  `mappers/activity.mapper.ts` (timeline).
- Infra: `infrastructure/audit-log/entities/audit-log.schema.ts`,
  `repositories/audit-log.repository.ts` (also exports the standalone `buildEntityFilter`).
- Presentation: `presentation/audit-log/audit-log.controller.ts` (project history only).
- Frontend: `frontend/src/features/audit-log/api.ts` → `useAuditLog(projectId)` (react-query,
  `limit: 100`), consumed by `frontend/src/features/reports/components/HistoryDialog.tsx`.

## Data model & key fields
`AuditLogDoc` / `AuditLogProps` — immutable (`timestamps: { createdAt: true, updatedAt: false }`),
`_id` a uuid string:
- `tenantId` (indexed)
- `projectId` — **relaxed to `default: ''`, still indexed.** Issues, doc pages and roadmap
  items have no project. Existing rows all carry a value, so no migration was needed.
- `reportId` — still populated for test-case rows; `''` elsewhere.
- `entity: AuditEntity` — `TESTCASE | REPORT | ISSUE | DOC_PAGE | ROADMAP_ITEM`.
- `entityId` — **the real id of the changed object**; this is what per-object history queries
  on. Defaults to `''` for legacy rows written before it existed.
- `entityRef` — human label (case shortId · area, issue shortId, page title).
- `field`, `oldValue`, `newValue` — flat strings, one row per changed field.
- `actorType: AuditActor` — `USER | API | SYSTEM`. `SYSTEM` is reserved for date-driven
  cascades with no human behind them (cycle rollover is the only one today, and it runs lazily
  when someone next reads the issue list, so naming that reader would be misleading).
- `actorId`, `actorName`
- `automated: boolean` — the row is a *consequence* of one action, not a direct edit. A change
  a person or API key caused is never `SYSTEM`; it carries the real actor plus `automated: true`.
- `createdAt`

Indexes: `{ tenantId }`, `{ projectId }`, and the central seek
`{ tenantId: 1, entity: 1, entityId: 1, createdAt: -1 }` — equality on `entityId`, with
`createdAt` also serving the newest-first sort.

`AuditLogResponseDto` and `ActivityEntryDto` are both flat per CLAUDE.md convention;
`ActivityEntryDto` adds `automated` and a computed `relationLabel` (`''` when the row belongs
to the object being viewed).

## API surface
- `GET /v1/projects/:projectId/audit-log` — project change history (`PaginationDto` query),
  returns `AuditLogResponseDto[]`. The only route this module's own controller owns; any
  authenticated tenant member may read it.
- `GET /v1/activity?entity=&entityId=&page=&limit=` — the per-object timeline. Served by
  `ActivityLogController` in `presentation/activity-log`, not here — see
  [[module-activity-log]].
- **No write endpoint.** Rows are appended in-process via `RecordActivityUseCase` /
  `IAuditLogRepository`.

## Relationships to other modules
- [[module-activity-log]] — the read/display surface for everything except project history:
  `GetActivityUseCase`, `ActivityQueryDto`, `ActivityMapper`, `ActivityLogController`, and
  `frontend/src/features/activity-log`. Change wording, grouping or timeline UX there; change
  the schema/enums/port here.
- [[module-reports]] — the original write path. `SetTestCaseResultUseCase`
  (`application/reports/use-cases/set-test-case-result.use-case.ts`) builds an
  `AuditLogEntity` and calls `audit.append(...)` directly (not `RecordActivityUseCase`).
  Its `entityId` is the **case's own id** (`outcome.caseId`, i.e. `TestCaseData.id`) — the
  same value a linked bug stores on `issue.caseId` — so a bug's timeline can join the case's
  history without dragging in every other case in the report. `reportId` is still populated.
- [[module-issues]] / [[module-docs]] / [[module-roadmaps]] / [[module-cycles]] — their
  use-cases (`create-issue`, `update-issue`, `set-issue-status`, `delete-issue`,
  `doc-page.use-cases`, `roadmap.use-cases`, `cycle.use-cases` / `cycle-scheduler.service`)
  inject `RecordActivityUseCase` and append rows for each changed field.
- [[module-projects]] — project history is scoped by `projectId`; `HistoryDialog` opens from a
  project's Reports context.
- [[module-public]] — `presentation/public/public-testcases.controller.ts` is the other
  test-case write entry point, tagging rows `AuditActor.API`.

## Gotchas & conventions
- **Append-only** — the port exposes only `append`, `appendMany`, `findByProject` and
  `findByEntities`. No update/delete path exists for a row, and none should be added.
- **`appendMany` for one action** — `RecordActivityUseCase` stamps a *single* `at` timestamp
  across every row of one edit so the UI can group them, and writes them in one round trip.
- **Recording never fails the user's edit** — `RecordActivityUseCase` wraps the whole append
  in try/catch and only logs a warning. Losing a history row beats rejecting a save; a missing
  row shows up in the logs, not to the user.
- **Empty `refs` must not widen the query** — `buildEntityFilter` returns
  `{ tenantId, entityId: '__none__' }` for an empty list. `$or: []` is a Mongo error and
  dropping the clause would return the whole tenant's history. Keep that guard if you touch it.
- **No-op changes are not audited** — setting a test-case result to the value it already has
  writes nothing, so CI polling doesn't spam History.
- **`entityId` is the object, not its container** — for a test case that means the case id, not
  the report id. Getting this wrong silently merges unrelated histories.
- `ActivityQueryDto.limit` has a *runtime* default of 50 (max 100), because both repository
  methods fall back to `limit ?? 10` — without the DTO default the API would contradict its
  own docs.
- `ApplicationAuditLogModule` imports **infrastructure** modules for issues/docs/roadmaps/
  reports (not their application modules), because those application modules import this one —
  the direct infra import is what keeps the graph acyclic. It also re-exports
  `InfrastructureAuditLogModule` so reports can inject the port.

## Related skills
[[module-activity-log]] [[module-reports]] [[module-issues]] [[module-docs]]
[[module-roadmaps]] [[module-cycles]] [[module-projects]] [[module-public]]
