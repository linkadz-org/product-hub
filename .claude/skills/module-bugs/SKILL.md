---
name: module-bugs
description: Use when working on Bugs — the bug-report kind of the unified Issue (severity, attachments, test-case linkage), served through /v1/issues with kind=bug rather than a dedicated /bugs API. Related to module-issues, module-tasks, module-issue-links.
---

# Module: Bugs

**Apps/paths:**
- `backend/src/application/bugs/domain/enums/bug.enums.ts` (only surviving backend "bugs" file — enums only)
- `backend/src/application/issues/**` (real backend home: unified Issue)
- `frontend/src/features/bugs/`

## Purpose
A Bug is a defect report raised against the product: what broke, how severe, optional
screenshots/recordings, and (when it came from testing) a link back to the test case and
report it was found in. Bugs are a Kanban board (`/bugs`, ClickUp-style) with their own
statuses (open → in-progress → blocked → resolved/closed) and severity (low/medium/high/
critical).

## Where it lives
Bugs are **not** a separate backend module — they were migrated into the unified `Issue`
entity. `IssueKind.BUG` is the discriminator field; all persistence, use-cases, and the
`/v1/issues` controller are shared with tasks (see [[module-issues]] for that layer). The
only thing left under a "bugs" path on the backend is
`backend/src/application/bugs/domain/enums/bug.enums.ts`, which defines `BugSeverity`,
`BugStatus`, `BugStatusConfig`, `BugAttachment` and the default status labels/colors —
re-exported (not redefined) from `backend/src/application/issues/domain/enums/issue.enums.ts`.

- Backend: `IssuesController` (`backend/src/presentation/issues/issues.controller.ts`,
  `@Controller()` mounted at `/v1/issues`), `CreateIssueUseCase` / `GetIssuesUseCase` /
  `GetIssueUseCase` / `UpdateIssueUseCase` / `SetIssueStatusUseCase` / `DeleteIssueUseCase`
  under `backend/src/application/issues/use-cases`, single Mongo collection `issues`
  (`backend/src/infrastructure/issues/entities/issue.schema.ts`), one doc per task **or**
  bug told apart by `kind`.
- Frontend: `frontend/src/features/bugs/BugsBoardPage.tsx` (board, list, timeline views via
  `IssueBoardLayout` + `KanbanBoard`), `NewBugPage.tsx`, `BugDetailPage.tsx` (mounted inside
  the generic `/issues/<ref>` detail route, not its own route), `components/BugDetail.tsx`,
  `components/SeverityBadge.tsx`, `bugTemplates.ts` (description templates), and `api.ts`
  which binds `makeIssueHooks` (shared with tasks) to the bug cache namespace
  (`['bugs']`/`['bug']`) and `kind: bug`.
- **The board's whole state lives in the URL, via shared helpers — not `useState`.**
  `frontend/src/components/filterParams.ts` owns `useSearchParam` (`?q=`),
  `useFilterParams` (`?f.<categoryId>=`, prefixed so the *filter* `projectId` can't collide
  with the `?projectId=` that scopes the board) and `useBoardView` (`?view=list|timeline`,
  board is the absent default). `features/issues/useIssueSort.ts` owns `?sort=&dir=`.
  A Back out of a bug therefore lands on the list the user was actually looking at, and a
  filtered board is reloadable and shareable.
- **Shared filter axes come from `features/issues/issueFilters.ts`,** not from the page:
  `issueSharedFilters({ user, users, includeAssignee })` returns the assignee · creator ·
  created-date · solved-date categories every board shows in the same order, and
  `issueSharedFilterParams(filters)` turns the picked selections into
  `assigneeId/createdBy/createdFrom/createdTo/resolvedFrom/resolvedTo`. The page only
  builds its kind-specific axes (status, severity, project) and spreads the shared block
  after them. Adding a fourth people/date axis means editing `issueFilters.ts` so every
  board moves together — that split exists because `/bugs` had grown the date windows and
  no other board had.
- **List rows are `<Link>`s** (`BugRow`, mirroring `TaskRow`) so ⌘/middle-click opens a new
  tab; `BugList`'s `onOpen` is an *override* used only by the public board (where
  `/issues/:ref` is behind auth). Cards and rows show an `IssueCycleChip`, resolved by the
  board through `useCycleLookup(bugs.map(b => b.teamId))` — one lookup for all rows, because
  a hook per card isn't legal and the standalone `/bugs` route spans teams.
- **Hierarchy is shown, not just stored.** A bug nests via `parentId` exactly as a task does,
  so `BugDetail` composes the *same* `SubtaskSection` as `TaskDetail` (own team in the
  composer → children are bugs; `PickIssueDialog kind=BUG multiple` links existing ones), and
  `BugDetailPage` gets its whole trail (team board › backlog item › parent) from the shared
  `useIssueCrumbParent`. Neither is
  bug-specific code — if hierarchy UI changes, change the shared component so both kinds move
  together. `BugDetail` must now also pass `SubtaskSection`'s **required** `unlink`/
  `unlinkLabel` (`{ parentId: '' }` + `subtasks.unlinkParent`) — the row's ✕ unlinks, it no
  longer deletes the child bug. The Properties sidebar mounts the shared `ParentPropField` for the other direction
  (setting *this* bug's own parent), whose picker spans both kinds — a bug found while doing a
  task belongs under that task. It was the *absence* of this that hid 14 real sub-issues: they were stored fine and
  rendered nowhere.
- **A bug's panel deliberately does *not* pass `separateBugs`.** That switch (used by the
  roadmap) pulls bugs out of the sub-task list and out of the progress rollup — here every
  child is a bug, so it would empty the list and move the whole thing below its own heading.
  The bugs-are-found-work argument is about a *backlog item*, not about a bug's own children.

## Data model & key fields
Bugs live in the `issues` collection as `IssueProps` with `kind: 'bug'`
(`backend/src/application/issues/domain/entities/issue.props.ts`). Bug-specific fields
(neutral default on a task):
- `severity: BugSeverity | ''` — low/medium/high/critical
- `type: string` — free-text bug type/category
- `caseId` / `caseLabel` — link to the test-case (report section item) the bug came from
- `reportId` — link to the report/feature the linked case belongs to
- `attachments: BugAttachment[]` — `{ url, name, contentType, size }`, screenshots/short
  recordings in the tenant's configured cloud storage. **No longer bug-only**: the same
  field is now settable on a task too (`CreateIssueDto.attachments`, `UpdateIssueDto`
  reworded to "task or bug"), and the UI is the shared `components/AttachmentBar.tsx`
  (`AttachmentSection`) — rendered by `IssueDetailMain` for both kinds and by `NewBugPage`
  while filing. The `BugAttachment` type name survives as the structural shape.
- `reporterId` / `reporterName` — mirrors `createdBy`/`createdByName` on a bug
- `status: string` — a `BugStatus` built-in (`open|in-progress|blocked|resolved|closed`) or a
  team's custom column key; "finished" = resolved or closed (`COMPLETED_STATUS_KEYS[BUG]`)
- shared fields: `assignees`, `labelKeys`, `customFields`, `teamId`, `cycleId`, `projectId`,
  `startDate`/`endDate`, `order`, `resolvedAt` (stamped on first move into resolved/closed,
  cleared on reopen)
- `shortId` — human reference. **It no longer says "bug":** the ref now carries the owning
  *team's* `refPrefix` and a per-team sequence shared with that team's tasks (`QC-8`), with
  the denormalized halves `refPrefix`/`refSeq` stored alongside so a list can sort by ID on
  an index. `ISSUE_REF_PREFIX[BUG] = 'BUG'` survives only as the fallback for a team with no
  prefix yet (and for parsing historical refs). Both halves are **absent** (not `''`/`0`) on
  pre-sequential rows, so they sort as null and group together.

Frontend `BugDto` (`frontend/src/types/dto`) is a flat subset of the served `IssueDto`.

## API surface
No dedicated `/bugs` endpoint — bugs read/write the unified `/v1/issues` API, filtered by
`kind=bug`:
- `GET /v1/issues` — list; `QueryIssueDto` supports `kind`, `status[]`, `severity[]`,
  `assigneeId[]`, `createdBy[]`, `teamId`, `mine`, `personal`, `projectId[]`, `caseId`,
  `reportId`, `cycleId`, `roadmapItemId`, `search`, `createdFrom/To`, `resolvedFrom/To`, and
  `sort` (`id|created|updated|severity`) + `dir` (`asc|desc`, default `desc`).
  `severity` sorts by the bug scale low→critical, not alphabetically; an issue with no
  severity (every task) sorts below `low`.
- `POST /v1/issues` — create (roles: ADMIN, TESTER, PRODUCT, DEVELOPER)
- `GET /v1/issues/:id`
- `PATCH /v1/issues/:id` — update
- `PATCH /v1/issues/:id/status` — move column (optimistic on the frontend)
- `DELETE /v1/issues/:id` — deleting a **bug** is admin/product only (tasks are broader);
  enforced via `canDeleteBug` passed into `DeleteIssueUseCase`

## Relationships to other modules
- [[module-issues]] — the real backend/frontend home; Bugs and Tasks are the two `IssueKind`
  values of one unified Issue entity, one collection, one controller, one hook factory
  (`makeIssueHooks`). Read that skill for the shared plumbing.
- [[module-tasks]] — sibling `IssueKind`; shares status "finished" semantics
  (`isCompletedStatus`), assignees, cycles, labels, custom fields.
- [[module-reports]] — `caseId`/`reportId` link a bug back to the test case and report
  (under `/testing/:projectId/reports/:reportId`) it was found from; `BugDetail` renders that
  as a link when both `projectId` and `reportId` are present.
- [[module-issue-links]] — generic issue-to-issue relations also apply to bugs (shared
  `relation-type.enum.ts`), separate from the dedicated `caseId`/`reportId` test-case link.
- [[module-teams]] — a bug's `teamId` scopes it to a team's board/status config
  (`useTeamStatuses`, admin-configurable custom columns beyond the `BugStatus` built-ins);
  `labelKeys`/`customFields` resolve against the team's `labels`/custom fields.
- [[module-cycles]] — a bug can be committed to a team cycle (`cycleId`), carried over
  (`carryOverCount`) if unfinished when the cycle ends.
- [[module-roadmaps]] — a bug carries `roadmapId`/`roadmapItemId`/`roadmapItemLabel` like any
  issue (the mapper serves them for every kind); a roadmap item's panel lists its linked bugs
  in a separate "Bugs" block, out of the progress rollup, and `BugDetail`'s Properties sets
  the link via the shared `BacklogItemPropField`.
- [[module-storage]] — `attachments` (screenshots/recordings) are uploaded to the tenant's
  configured cloud storage; the schema mirrors the upload endpoint's response shape. The UI
  is `components/AttachmentBar.tsx` (`AttachmentSection`), which uploads through
  `useUploadQueue` straight away and hands the whole new list back — there is no staging
  step, so `NewBugPage` can attach before the bug exists and simply sends the finished
  `attachments` with `POST /v1/issues`.
- [[module-saved-views]] — a **team** bug board renders `features/saved-views/SavedViewBar.tsx`
  in `filtersEnd`, wired by `useSavedView({ valid, write })` and scoped with
  `teamScope(teamId)`. `?sv=<id>` is only a *label*: the view writes its filters, search,
  view and sort back into the URL as ordinary params, so the URL alone still fully describes
  the board. The standalone `/bugs` and project-scoped boards get no bar — a view saved
  there would have no board to return to.
- [[module-activity-log]] — a bug's change history is the **Activity** tab of
  `CommentThread`, fed by `features/activity-log`; the conversation is the neighbouring
  Comments tab ([[module-activity]]). Two different things, one section.
- [[module-activity]] — comments on a bug use the same `issue-comment.use-cases.ts` as any
  issue.
- [[module-webhooks]] — `CreateIssueUseCase` fires `WebhookEvent.BUG_CREATED` (and
  `BUG_ASSIGNED` when created with an assignee) best-effort on bug creation, notifying the
  tenant's configured Lark/Telegram webhooks; task creation never fires these.
- [[module-custom-fields]] — `BugDetail` renders `<CustomFields fields={teamCustomFields}
  values={bug.customFields ?? {}} onChange=... />` in the Properties sidebar, same pattern as
  tasks/issues.
- [[module-my-team]] — a bug team's workload view works the same way as a task team's, filtered
  by `kind: IssueKind.BUG`; unlike tasks it has no story-point estimate rollup and no `DONE`
  built-in, falling back to the board's last column (`doneKeyOf`) as "complete".
- [[module-inbox]] — bugs assigned to a user surface in Inbox's "assigned" section
  (`GetInboxUseCase` queries issues with `kind: [IssueKind.BUG]` + `assigneeId`), and
  `InboxPage` renders the selected bug via the shared `<BugDetail>` component.

## Gotchas & conventions
- Never build a separate "bugs" backend module — the `bugs` folder under `application/` is
  legacy enum-only; all new logic belongs in `application/issues`.
- `severity` is `''` (not a valid `BugSeverity`) on a task; always check kind before reading
  bug-only fields.
- `reporterId`/`reporterName` mirror `createdBy`/`createdByName` on a bug — don't treat them
  as independently settable.
- Deleting a bug requires ADMIN or PRODUCT role — stricter than the general issue-write role
  set (ADMIN/TESTER/PRODUCT/DEVELOPER).
- Bug boards must follow the shared Kanban layout rules in the repo's root `CLAUDE.md`
  ("Kanban board layout" section): compose `IssueBoardLayout` + `KanbanBoard`, never
  hand-roll board chrome, always pass the board's `teamId` when creating.
- `resolvedAt` is owned entirely by `IssueEntity.setStatus`; a client can never set/backdate
  it — first move into resolved/closed stamps it, reopening clears it.
- **Only the list view may send `sort`/`dir`.** The API drops the stored `order` the moment
  `sort` arrives, so the kanban board (whose order *is* the drag position) and the timeline
  must send neither — hence the `isList && sort ? … : undefined` guard on every call.
  `SortMenu` is likewise rendered only when `isList`.
- **No sort is the resting state, and that is load-bearing, not taste.** A page is capped at
  100 rows with no pagination and the ID sort leads on `refPrefix`, so a default ID sort on
  a multi-team workspace would return 100 rows of whichever prefix sorts first. `useIssueSort`
  returns `null` until the user picks, and an unrecognised `?sort=` in a URL degrades to
  `null` rather than reaching the API.
- **Severity sorting is gated by the caller.** `useIssueSort({ severity: true })` — legal
  here because every row is a bug. A list that can hold tasks must not accept it from the
  URL or from a saved view (see `IssuesPage` / `MyTasksPage`, which strip it), or a shared
  link applies an ordering the menu can neither show nor undo.
- Filters go in the URL under the `f.` prefix (`filterParams.ts`). Never read a filter from
  a bare param name — `?projectId=` already means "scope the whole board to this project",
  and the prefix is what keeps the two apart.
- `IssueBoardLayout` gained a `sort` slot (right end of the toolbar, beside `filtersEnd`);
  `KanbanBoard` gained `cardMenuItems(item) => MenuItem[]` (right-click menu; the shell owns
  the chrome, the board supplies only rows). Only the roadmap fills `cardMenuItems` today —
  if a bug board wants one, fill the slot, don't wrap cards in a page-local menu.

## Related skills
[[module-issues]] [[module-tasks]] [[module-issue-links]] [[module-teams]] [[module-cycles]] [[module-reports]] [[module-storage]] [[module-saved-views]] [[module-activity]] [[module-activity-log]] [[module-webhooks]] [[module-custom-fields]] [[module-my-team]] [[module-inbox]]
