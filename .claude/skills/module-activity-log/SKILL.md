---
name: module-activity-log
description: Use when working on Activity Log — the change-history engine that diffs every write to an issue, doc page, roadmap item, cycle membership or test-case result and renders it as a readable timeline, served at backend/src/presentation/activity-log (storage reused from application/audit-log) and frontend/src/features/activity-log. Related to [[module-audit-log]], [[module-issues]], [[module-docs]], [[module-roadmaps]], [[module-cycles]].
---

# Module: Activity Log

**Apps/paths:** `backend/src/presentation/activity-log` · `backend/src/application/audit-log` · `backend/src/infrastructure/audit-log` · `frontend/src/features/activity-log`

## Purpose
"Who changed what, when" for the product objects: issues (task/bug), doc pages, roadmap
items, cycle membership, and test-case results. Every write path snapshots the tracked
fields before mutating, diffs them after, and appends one immutable row per changed field.
The read side assembles one object's rows — plus the rows of the things around it — into a
sentence-per-row timeline.

**Three things share the word "activity" — do not confuse them:**
- **this module** = system change history (diff rows). Storage lives in the `audit-log`
  slice; the surface is `activity-log`.
- **[[module-activity]]** = the human **comment thread** (`presentation/activity/*.controller.ts`,
  `frontend/src/features/activity`). Different data, different endpoints; they merely render
  in the same two-tab rail.
- **[[module-audit-log]]** = the *older, narrower* read surface over the **same collection**:
  `GET /v1/projects/:projectId/audit-log` for test-case/report history, rendered by reports'
  `HistoryDialog`. It still exists and is unchanged.

## Where it lives
- Backend read: `presentation/activity-log/activity-log.controller.ts` (`@Controller('activity')`,
  registered directly in `presentation/presentation.module.ts` with **no** `RouterModule`
  prefix) → `GetActivityUseCase` → `ActivityMapper.toDtoArray`.
  `activity-log.module.spec.ts` compiles the real DI graph with stubbed Mongoose models.
- Backend write: `application/audit-log/use-cases/record-activity.use-case.ts`
  (`RecordActivityUseCase`), called from every mutating use-case.
- Domain/storage (in the `audit-log` slice): `domain/entities/audit-log.entity.ts` + `.props.ts`,
  `domain/enums/audit.enums.ts`, `repositories/audit-log.repository.ts` (port),
  `infrastructure/audit-log/entities/audit-log.schema.ts` + `repositories/audit-log.repository.ts`.
- Diff engines (each lives in its own slice, all pure — no I/O):
  `application/issues/domain/issue-diff.ts` (`snapshotIssue`/`diffIssue`),
  `application/docs/domain/doc-page-diff.ts` (`snapshotDocPage`/`diffDocPage`),
  `application/roadmaps/domain/roadmap-item-diff.ts` (`diffRoadmapItems` — diffs the whole
  embedded `items` array, pairs by `id`),
  `application/cycles/domain/cycle-activity.ts` (`recordCycleIdChanges`, the single bulk
  `cycleId` writer).
- Backfill: `backend/scripts/backfill-activity-created.ts` (`npm run backfill:activity-created`,
  dry-run by default, `-- --apply` to write; idempotent via one
  `distinct('entityId', {entity:'issue', field:'created'})`).
- E2E: `backend/test/activity.e2e-spec.ts` — the only test that writes and reads real rows.
- Frontend: `features/activity-log/api.ts` (`useActivity(entity, entityId)`, key
  `['activity', entity, entityId]`), `entryText.ts` (`describeEntry` — pure text formatter),
  `ActivityEntry.tsx` (`ActivityEntry`, `ActivityTruncatedNote`).
  Rendered by `features/activity/CommentThread.tsx` (issues + roadmap items) and
  `features/docs/components/DocComments.tsx` (doc pages). `wiring.spec.ts` is a source-text
  register of those surfaces and of the mutation modules that must invalidate `['activity']`.

## Data model & key fields
Mongo collection `auditlogs` (`AuditLogDoc`, `_id` uuid string, `timestamps: {createdAt:true,
updatedAt:false}` — rows are immutable):
- `tenantId` (indexed), `projectId` (default `''`, indexed — **empty for issues/doc pages/
  roadmap items**, only test-case/report rows carry it), `reportId`
- `entity: AuditEntity` — `testcase | report | issue | doc_page | roadmap_item`
- `entityId` — the changed object's real id; for a roadmap item it's the **item's** id, not the
  roadmap's; for a test case it's `TestCaseData.id` (the same value an issue stores in `caseId`)
- `entityRef` — human label (issue `shortId`, item `RM-n`, doc page **title**, `SHORTID · area`)
- `field`, `oldValue`, `newValue` — flat strings, never nested
- `actorType: AuditActor` (`user | api | system`), `actorId`, `actorName`
- `automated: boolean` — the row is a consequence of another action, not a direct edit
- `createdAt` — **one shared `at` per action**, so the UI can group a batch
- Index: `{tenantId:1, entity:1, entityId:1, createdAt:-1}` — the per-object seek.

`ActivityEntryDto` (flat, per CLAUDE.md) = the above minus `tenantId`/`projectId`/`reportId`,
plus `relationLabel` (`''` for the object being viewed). Frontend mirror in
`frontend/src/types/dto.ts`; `entryText.ts` re-declares the shape locally on purpose to stay
dependency-free.

`field` is not an enum — it is either a tracked field name or one of the **whole-event
pseudo-fields**: `created`, `deleted`, `version_restored` (doc pages only, from
`RestoreDocPageVersionUseCase`), and `result` (test case).

## API surface
- `GET /v1/activity?entity=&entityId=&page=&limit=` — one object's history, newest first.
  Any authenticated user; the guard is the object's own. `entity` must be `issue`,
  `doc_page` or `roadmap_item` — `testcase`/`report` are **refused here** (they read through
  [[module-audit-log]]'s project endpoint). `limit` defaults to 50, max 100.
  Response = `ServiceResponse.paginate(...)` (`items/total/page/limit/totalPages`) **plus a
  non-standard `relatedTruncated: boolean`**.
- Writes have no endpoint of their own — rows are a side effect of the normal CRUD APIs.

## Relationships to other modules
- [[module-audit-log]] — same collection, same entity/repository. That skill covers the older
  `GET /v1/projects/:projectId/audit-log` + `findByProject` + `HistoryDialog` path; this one
  covers `findByEntities` + `/v1/activity`. `ApplicationAuditLogModule` exports both
  `GetAuditLogUseCase` and `GetActivityUseCase`.
- [[module-activity]] — the comment thread. `CommentThread.tsx` renders comments and these
  history rows in the same rail (two tabs) and reuses its `Avatar`, but nothing else is shared.
- [[module-issues]] — `TRACKED_FIELDS` in `issue-diff.ts`; hooks in `create-issue`,
  `update-issue`, `set-issue-status`, `delete-issue` use-cases. Issue history also guards on
  `IssueEntity.isVisibleTo(requesterId, isAdmin)`.
- [[module-docs]] — `diffDocPage` tracks only `title`/`parentId`/`order`; `content` is never
  tracked (the collab server writes it continuously; [[module-collab]] + doc-page versions own
  that). Container writes (`CreateDocUseCase`, `DuplicateDocUseCase`, `DeleteDocUseCase`) also
  emit page rows.
- [[module-roadmaps]] — `diffRoadmapItems` tracks both `phase` (board pool) **and** `status`
  (work state); OKR links are logged only through `okrLabel`.
- [[module-cycles]] — `recordCycleIdChanges` is the one writer for bulk `cycleId` moves:
  `cycle-scheduler.service.ts` (`recordRolloverActivity`, `AuditActor.SYSTEM`, `automated:true`)
  and `cycle.use-cases.ts` (`DeleteCycleUseCase`, `UpdateTeamCycleConfigUseCase` — real actor,
  `automated:true`).
- [[module-reports]] — `set-test-case-result.use-case.ts` appends the `result` row directly via
  `IAuditLogRepository.append` (it does **not** go through `RecordActivityUseCase`), keyed by
  `caseId` so a linked bug can join it as a related row.
- [[module-mcp]] — every MCP write passes `actorType: AuditActor.API`, so the row renders with
  the "API key" badge. [[module-public]]'s `public-testcases.controller.ts` does the same.
- [[module-inbox]] — unrelated feed: inbox is mentions/assignments computed from comments and
  issues. Activity rows never notify anyone.

## Gotchas & conventions
- **Adding a new tracked change means touching five places, in order:**
  1. the diff engine's `TRACKED_FIELDS` (and `NO_VALUE_FIELDS`/`LONG_TEXT_FIELDS` if the value
     must not be stored) — these are deliberately explicit lists, never a property walk;
  2. the write path (make sure the snapshot is taken **before** mutation and the use-case is in
     `write-paths-record-activity.spec.ts`'s `WRITE_PATHS` register);
  3. `ActivityMapper` only if the DTO grows a field;
  4. `frontend/src/features/activity-log/entryText.ts` — add the name to the `TrackedField`
     union **and** to `FIELD_LABEL` (a `Record` over the closed union, so an omission is a
     compile error);
  5. `frontend/src/i18n/en.ts` and `ko.ts` — `activityLog.field.<name>`.
  Skip 4–5 and the row still renders, but with the raw backend field name.
- **Snapshot before mutate.** `IssueEntity.applyUpdate`, `DocPageEntity.applyEdit`/`moveTo`
  mutate in place; the snapshot returns plain strings precisely so it survives that. A snapshot
  taken after the mutation produces a permanently empty diff — the e2e test exists for this.
- **Recording never fails a write.** `RecordActivityUseCase` swallows errors and logs a warning.
  Missing history is the accepted failure mode; a failed user edit is not.
- **One `at` per action.** Pass `at` when you emit several rows for one user action, otherwise
  each `execute` call stamps its own `new Date()` and the UI can't group them.
- **`buildEntityFilter` must never receive an empty `refs`** without its guard: it returns
  `{tenantId, entityId:'__none__'}`, because `$or: []` is a Mongo error and dropping the clause
  would return the whole tenant's history.
- **404 is deliberately ambiguous.** `GetActivityUseCase` returns the same `'Not found'` whether
  the object is missing, in another tenant, or invisible to the caller — don't "improve" the
  error into an oracle.
- **Related rows are assembled at read time**, never denormalized: subtasks
  (`issues.findChildren`), attached doc pages (`docPages.findByLinkRef`), the linked roadmap item
  (`roadmaps.findByItemId(tenantId, issue.roadmapItemId)` — looked up by *item* id), and the
  related test case (`issue.reportId` + `issue.caseId`). Each candidate runs its own guard; a
  vanished object silently drops out. Capped at `MAX_RELATED = 50` by most-recently-updated, and
  the overflow **must** surface as `relatedTruncated` → `ActivityTruncatedNote`.
  `relationLabel` values are `subtask | doc | roadmap_item | testcase`; adding one means adding
  it to `RELATION_LABEL` in `ActivityEntry.tsx` and to `activityLog.relation.*` in both locales.
- **Word order is data, not code.** `describeEntry` reads the slot order off each locale's
  `activityLog.sentence` template (`en`: `{verb} {field} {values}`; `ko`:
  `{field}{objectParticle} {values} {verb}`) and `ActivityEntry.tsx` just walks `order`. Never
  hardcode a layout in the component, and never build an i18n key by concatenation — the
  `I18nKey` union is what catches a rename.
- **`automated` vs `SYSTEM`.** A person or API key that triggers a cascade keeps their identity
  and gets `automated: true`; only the date-driven cycle rollover is `AuditActor.SYSTEM`. The
  UI hides the "automatic" badge for system rows because the subject already reads
  "Automatically".
- **An issue's own `created` row is filtered out** in `CommentThread.tsx` (matched by
  `entityId`, so a *subtask's* creation still shows) because `IssueDetailMain` already prints
  that line. Roadmap items keep theirs.
- **Any mutation that can change a timeline must invalidate `['activity']`** (prefix
  invalidation reaches every entity) — enforced coarsely by `wiring.spec.ts` over
  `issues/hook-factory.ts`, `issues/bulk.api.ts`, `tasks/api.ts`, `docs/api.ts`, `roadmaps/api.ts`.
- `ApplicationAuditLogModule` imports the **infrastructure** modules of issues/docs/roadmaps/
  reports, not their application modules — those import it back, and the cycle would break DI.
- No `priority` field exists on an issue (`severity` is a bug's urgency), `dueDate` is not
  tracked (mirrored to `endDate`), and `customFields` is not tracked (would need per-team config).

## Related skills
[[module-audit-log]] [[module-activity]] [[module-issues]] [[module-docs]] [[module-roadmaps]] [[module-cycles]] [[module-reports]] [[module-mcp]] [[module-inbox]]
