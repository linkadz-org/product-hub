---
name: module-tasks
description: Use when working on Tasks — the `kind: task` half of the unified issues collection, its per-user Personal board, and the My Tasks board. Related: [[module-issues]], [[module-teams]], [[module-roadmaps]].
---

# Module: Tasks

**Apps/paths:**
- `backend/src/application/tasks/domain/enums/task.enums.ts` (only backend file left under `tasks/` — no controller/repository)
- `backend/src/application/issues/**`, `backend/src/infrastructure/issues/**`, `backend/src/presentation/issues/issues.controller.ts` (the shared unified-issue stack)
- `backend/src/application/users/**` (personal-board columns)
- `frontend/src/features/tasks/**`

## Purpose
A Task is engineering/product work tracked to done, sized on a Fibonacci-ish estimate scale, and optionally linked to a roadmap backlog item or broken into sub-tasks. Tasks power a team's task board, the cross-team "My Tasks" queue, and each user's private Personal board.

## Where it lives
- Backend: **there is no `/tasks` controller or repository anymore.** Tasks are one `kind` of the unified issue — `IssuesController` (`backend/src/presentation/issues/issues.controller.ts`) is described in its own header comment as "Replaces the separate /tasks and /bugs controllers." All task reads/writes go through `application/issues` use-cases and `infrastructure/issues` (Mongoose `issues` collection). The only surviving `tasks/` code is the enum/constants file (`TaskStatus`, `TASK_STATUSES`, `TaskStatusConfig`, `TaskLabelConfig`, `TASK_ESTIMATE_VALUES`).
- Personal-board columns are on the **users** module, not issues: `application/users/dtos/personal-statuses.dto.ts`, `use-cases/get-personal-statuses.use-case.ts` / `replace-personal-statuses.use-case.ts`, exposed at `GET/PUT /users/me/personal-statuses` in `presentation/users/users.controller.ts`. Stored as `TaskStatusConfig[]` on `UserEntity.personalStatuses`.
- Frontend: `features/tasks/api.ts` (hooks), `MyTasksPage.tsx` (team/cross-team kanban+list), `PersonalBoardPage.tsx` (private board), `MyTaskListView.tsx` (flat "Today"/"Personal" list sub-views), `TaskDetailPage.tsx` / `components/TaskDetail.tsx`, `NewTaskPage.tsx`, `components/SubtaskSection.tsx`, `components/PickTaskDialog.tsx`, `components/PersonalColumnsDialog.tsx`, `components/TaskComposerCard.tsx`, `components/TaskPanel.tsx`.
- **Board state lives in the URL, through shared helpers — not `useState`.** `MyTasksPage` composes `useSearchParam` (`?q=`), `useFilterParams` (`?f.<categoryId>=`) and `useBoardView` (`?view=`) from `frontend/src/components/filterParams.ts`, plus `useIssueSort` (`?sort=&dir=`) from `features/issues/useIssueSort.ts`. Same helpers as the bug board, so Back/reload/paste-to-a-teammate behave identically on both. (`PersonalBoardPage` keeps local `search`/`view` but takes the URL-held `useIssueSort` too.)
- **The shared filter axes come from `features/issues/issueFilters.ts`**, not the page: `issueSharedFilters({ user, users, includeAssignee })` builds assignee · creator · created-date · solved-date, and `issueSharedFilterParams(filters)` maps them onto `assigneeId/createdBy/createdFrom/createdTo/resolvedFrom/resolvedTo`. `MyTasksPage` passes `includeAssignee: !!teamId` — on the standalone "Assigned to me" queue the API's `mine` already wins, so an assignee row could only hand the same list back.
- Cards and list rows carry an `IssueCycleChip`, resolved once per board by `useCycleLookup(tasks.map(t => t.teamId))` (one lookup, because a hook per card isn't legal and the standalone queue spans teams); `TaskList`/`BugList` take it as an optional `cycleFor` so the public board, which cannot read `/teams`, simply renders no chip.

## Data model & key fields
Tasks and bugs share one Mongo collection, **`issues`** (`infrastructure/issues/entities/issue.schema.ts`), discriminated by `kind: IssueKind.TASK | IssueKind.BUG`. `IssueProps` is a flat union; fields marked TASK-only carry a neutral default (`''`/`0`) on a bug:
- `kind`, `tenantId`, `teamId`, `shortId` (e.g. `TSK-7`), `title`, `description`, `status` (a `TaskStatus` value or a tenant custom column key)
- **`ownerId`** — TASK-only. Set = a private *personal* task (no team), visible only to the owner + admins. `''` for team tasks and every bug. All team/assigned queries filter `ownerId: ''`.
- **`parentId`** — non-empty = a sub-issue. Not task-only: a bug nests too, and both detail pages show the parent as a breadcrumb crumb, the children as a `SubtaskSection`, and the parent itself as editable — a Properties row (`features/issues/ParentPropField.tsx`, set/change/clear, opening `useParentPicker`; hierarchy was creatable only *downwards* until it existed). When there's no parent the breadcrumb simply omits that crumb — it's a trail of places, not a control strip. **One parent, and the API refuses a loop**: `UpdateIssueUseCase.parentIsSafe` walks *up* from the proposed parent and rejects itself-or-a-descendant (and a parent that's missing, another tenant's, or not visible to the caller — all with the same "Parent issue not found", so the error can't be used to probe for issues). It's the only write that can create a cycle, and MCP's `update_issue { issue, parent }` goes through it too.
- `roadmapId` / `roadmapItemId` / `roadmapItemLabel` — TASK-only link to a roadmap backlog item.
- `projectId`, `cycleId`, `carryOverCount`
- `assignees: IssueAssignee[]` (ordered, denormalized name) plus deprecated mirrors `assigneeId`/`assigneeName` (kept in sync, still read by the Mongo index/MCP/webhooks)
- `startDate`/`endDate` (ISO `YYYY-MM-DD`, `''` = unset), deprecated `dueDate` mirror of `endDate`, `estimate` (`TASK_ESTIMATE_VALUES = [0,1,2,3,5,8,13,21]`, `0` = unset)
- `labelKeys: string[]`, `customFields: Record<string, CustomFieldValue>`, `order`, `resolvedAt` (stamped only by `IssueEntity.setStatus` on first entry into `TaskStatus.DONE`, cleared on reopen)
- Bug-only fields (`severity`, `type`, `caseId`/`caseLabel`, `reportId`, `reporterId`/`reporterName`) are `''` on a task. **`attachments` is no longer bug-only** — `CreateIssueDto`/`UpdateIssueDto` accept it for either kind, `NewTaskPage` and `TaskDetail` both render the shared `AttachmentSection` (`components/AttachmentBar.tsx`), and the type keeps the legacy name `BugAttachment`.
- `shortId` now carries the owning **team's** `refPrefix` and a per-team sequence shared with that team's bugs (`ENG-14`), with the sortable halves `refPrefix`/`refSeq` denormalized beside it. `ISSUE_REF_PREFIX[TASK] = 'TSK'` remains only as the fallback for a personal task (no team) or a team whose backfill hasn't run. Both halves are **absent** (not `''`/`0`) on pre-sequential rows, so they sort as null.
- Unique index `{ tenantId, shortId }` (partial, `shortId > ''`).
- `TaskStatus`: `todo` / `in-progress` / `done`. `TaskStatusConfig { key, label, color }` — same shape used both for a team's task columns (`TeamStatusConfig`) and a user's personal-board columns.

## API surface
All under the unified `/issues` prefix (`IssuesController`) — no `kind` in the path, `kind: 'task'` is a query/body field:
- `GET /issues` — list, filters incl. `kind`, `teamId`, `status`, `assigneeId`, `createdBy`, `mine`, `personal`, `parentId`, `roadmapItemId`, `roadmapId`, `projectId`, `cycleId`, `search`, `createdFrom/To`, `resolvedFrom/To`, plus `sort` (`id|created|updated|severity`) + `dir` (`asc|desc`, default `desc`). `TaskQuery` mirrors all of these; sending `sort` makes the API **drop the stored `order`**.
- `POST /issues` — create (Roles: ADMIN/TESTER/PRODUCT/DEVELOPER)
- `GET /issues/:id` — also accepts a shortId ref
- `PATCH /issues/:id` — update
- `PATCH /issues/:id/status` — move column
- `DELETE /issues/:id` — tasks deletable by broader board-write roles; bug delete stays admin/product-only (`canDeleteBug`)

Personal-board columns (`presentation/users/users.controller.ts`):
- `GET /users/me/personal-statuses` — caller's own columns
- `PUT /users/me/personal-statuses` — replace (add/rename/recolour/reorder/remove)

Frontend never calls a `/tasks/*` path — `features/tasks/api.ts` binds `makeIssueHooks<TaskDto, …>({ listKey: 'tasks', detailKey: 'task', kind: IssueKind.TASK })` against `/issues`, per its own header comment: *"Tasks read/write the unified `/issues` collection … not the retired `/tasks` endpoint."*

## Relationships to other modules
- **[[module-issues]]** — the parent abstraction. Tasks are one `kind` of issue; all CRUD, status-move, and optimistic-cache logic (`makeIssueHooks`) is shared with bugs. Read that skill for the mechanics this one only binds.
- **[[module-teams]]** — a team task's board columns are `TeamStatusConfig` read via `useTeamStatuses(teamId, TeamIssueType.TASK)`, owned by Settings → Teams (`AdminSettingsPage`/`useUpdateTeamStatuses`), per the Kanban board layout rule in CLAUDE.md ("A board never adds a column"). A team also owns the `labelKeys` vocabulary a task can carry.
- **[[module-roadmaps]]** — `roadmapId`/`roadmapItemId`/`roadmapItemLabel` link a task to a backlog item; `PickTaskDialog` and `SubtaskSection`'s "link existing" resolve/write this link; `issueRefsInText`/`useLinkIssuesByRef` auto-link `TSK-…`/`BUG-…` refs pasted into an item's description.
- **[[module-cycles]]** — `cycleId` commits a task to a team's current/upcoming sprint; `carryOverCount` tracks auto-carry when unfinished at cycle close.
- **[[module-bugs]]** — sibling `kind` in the same collection; `SubtaskSection`/`PickTaskDialog` treat both as interchangeable "issues" (a bug can block/deliver a roadmap item too).
- **[[module-issue-links]]** — `TaskDetail.tsx` wires `IssueRelations`/`useRelationActions`/`PickIssueDialog` (all from `features/issues/`) straight into the task detail sidebar for typed relations ("blocks", "duplicate of", …) to any other task or bug. `PickIssueDialog` is the **one** picker: `multiple` turns its rows into checkboxes with a "Link (N)" confirm, matches are drawn with their descendants nested under them, and ticking a parent ticks the subtree. `PickTaskDialog` is now a thin wrapper over it holding only the roadmap's copy and its `roadmapItemId` write — it used to be a near-copy, which is exactly how the two drifted.
- **[[module-users]]** — owns `personalStatuses` on `UserEntity` and the `/users/me/personal-statuses` endpoints backing the Personal board; `ownerId` on a task points back to a user.
- **[[module-custom-fields]]** — `customFields` values are keyed by a team's custom-field ids (`CustomFieldValue` from `application/teams/domain/enums/custom-field.enums`).
- **[[module-labels]]** — `labelKeys` reference a team's label config; resolved per-card in `MyTasksPage` via `useTeamLabelsLookup` since the cross-team board spans multiple teams' label sets.
- **[[module-saved-views]]** — a **team** task board renders `features/saved-views/SavedViewBar.tsx` in `filtersEnd`, wired by `useSavedView({ valid, write })` and scoped with `teamScope(teamId)`; `valid` is fed the known project and roadmap-item ids so a stale selection is dropped (`status` is deliberately *not* validated — `columns` is empty on first render and would drop valid keys). `?sv=<id>` is only a label on state the URL already describes in full. The standalone "Assigned to me" queue gets no bar: it's already covered by the workspace board's `issues-me` scope.
- **[[module-storage]]** — `attachments` on a task go through `components/AttachmentBar.tsx` (`AttachmentSection`), which uploads via `useUploadQueue` immediately and hands back the whole list; there's no staging step, so `NewTaskPage` attaches before the task exists and ships `attachments` with the create call.
- **[[module-activity-log]]** — a task's change history is the **Activity** tab inside `CommentThread`; the conversation is the Comments tab ([[module-activity]]).
- **[[module-my-team]]** — the "All teams" workload view is task-only, built from `useIssues({ kind: [IssueKind.TASK] })` (`MyTeamPage.tsx`'s `isAllTeams` branch); its progress rollup (`workload.ts`'s `doneKeyOf`) treats `TaskStatus.DONE` as the completion column.

## Gotchas & conventions
- Never add a `/tasks` backend route — the module was deliberately merged into `/issues`; even the frontend keeps `useTasks`/`useCreateTask` names only as a binding layer over `makeIssueHooks`.
- Creating a task **must** send `teamId` from the board it was opened on — omitting it silently files into the workspace's default task team (see CLAUDE.md Kanban rule and `CreateTaskInput.teamId` doc comment).
- `personal: true` in `CreateTaskInput`/`TaskQuery` is the only way in/out of a Personal board; owner always comes from the JWT, never a param, so personal tasks can't leak into team/assigned views (`ownerId: ''` filter) or be spoofed cross-user.
- Personal-board columns have no Settings page — managed per-user via `PersonalColumnsDialog` (⋯ → Manage columns), not by an admin.
- `dueDate` and `assigneeId`/`assigneeName` are deprecated mirrors kept in sync by the entity — write `endDate`/`assignees`, but repository assignee filters still `$or` both because pre-multi-assign rows only have the mirror.
- `resolvedAt` is entity-owned (`IssueEntity.setStatus`) — never set/backdate it from a client.
- **`SubtaskSection`'s ✕ unlinks; it never deletes.** It used to call `useDeleteIssue`, so "take this off the backlog item" destroyed the issue outright — no confirm, no undo, inches from the row's Parent dropdown. It now calls `useUpdateIssue` and the props that say what to write are **required, not optional** (`unlink: Partial<UpdateIssueInput>` + `unlinkLabel`), precisely so a future host can't silently end up with no button. A *nested* row always writes `{ parentId: '' }` (its parent is why it's listed); a *top-level* row writes the host's `unlink`, which must be the exact inverse of that host's `createLink` — `TaskDetail`/`BugDetail` pass `{ parentId: '' }`, `TaskPanel` passes `BACKLOG_UNLINKED` (the same constant the task's own Properties unlink with, so removing from either end leaves the same state). Errors toast; a row that doesn't move reads as broken.
- **`SubtaskSection` is a tree, and everything it shows counts.** The `/issues` query only ever returns one level, so `features/issues/issueTree.ts` walks the rest. It no longer pre-flattens: rendering is `rootsOf(items)` + `groupByParent(items)` recursed by `renderNode(issue, depth, childrenOf, isLast)`, which draws a `├─`/`└─` elbow per child and brightens the whole ancestor path on hover (plain, unnamed `group`/`group-hover`, which matches every hovered ancestor at once). `toIssueTree` still exists but this component no longer uses it.
  - **Children are collapsed by default** — a deep tree used to dump every descendant on the page at once. State is `expandedIds: Set<string>` where presence means *expanded* (not the usual collapsed-set), so the empty initial state reads as "nothing open yet" no matter when the descendants finish loading. A childless row keeps an `invisible` (not unmounted) chevron so every title lines up on the same left edge.
  - The "N of M done" rollup counts exactly the rows above the bar. Two host switches change that set — `rootParent` (the panel's own issue, top entry of each row's Parent picker; omit on a backlog item and the top entry is "No parent") and `separateBugs` (bugs move to their own list below, **out of the rollup** — on for `TaskPanel` only, since every child of a bug is a bug).
- **`useIssueDescendants` is keyed under `['issues', 'descendants', roots]` and resolves to `{ items }` on purpose** — that prefix is what `makeIssueHooks` invalidates, and that shape is what its optimistic status swap (`setQueriesData`) expects. Move it to its own key and nested rows go stale; return a bare array and the status swap crashes on it. Its per-level `limit` is 100 because `PaginationDto` caps it there.
- **A `parentId`-writing picker must re-parent only the picked *roots*** (`rootsOf`). The picker cascades a tick down a subtree, so a grandchild is normally in the selection too — writing the new parent on all of them would flatten the very branch the user chose to keep together. The roadmap host is the exception: `roadmapItemId` is a flat link, so `PickTaskDialog` stamps every picked id.
- **Only the list view may send `sort`/`dir`** (`isList && sort ? … : undefined`); the API drops the stored `order` as soon as `sort` arrives, and a board's order *is* the drag position. `SortMenu` is likewise rendered only on `isList`.
- **No sort is the resting state, deliberately.** A page is capped at 100 rows with no pagination and the ID sort leads on `refPrefix`, so a default ID sort would return 100 rows of a single team's prefix. `useIssueSort` starts at `null`, and an unrecognised `?sort=` degrades to `null` instead of reaching the API.
- **Never offer or accept `severity` on a task list.** `useIssueSort()` here is called *without* `{ severity: true }`, so the URL can't smuggle it in; `useSavedView`'s `write` additionally maps `sort.field === 'severity'` to no sort, or a shared view would write a `?sort=` the menu can't display or undo.
- Filters ride under the `f.` prefix (`filterParams.ts`) — never a bare param name, so a filter can't collide with a scoping param like `?projectId=`.
- `useLinkIssuesByRef` now also invalidates the `['activity']` cache alongside `issues`/`tasks`/`bugs`.
- Shell slots that changed: `IssueBoardLayout` gained `sort` (right end of the toolbar beside `filtersEnd`; the toolbar now renders if *any* of search/filters/filtersEnd/sort is present), and `KanbanBoard` gained `cardMenuItems(item) => MenuItem[]` — a right-click menu where the board supplies only the rows and the shell owns the chrome (unlike the older `renderCardToolbar`, which hands back a node). Rows are built on right-click, not on render. Only the roadmap fills it so far; per CLAUDE.md, a task board that wants one fills the slot rather than hand-rolling a menu.

## Related skills
[[module-issues]] [[module-teams]] [[module-roadmaps]] [[module-cycles]] [[module-bugs]] [[module-users]] [[module-custom-fields]] [[module-labels]] [[module-issue-links]] [[module-my-team]] [[module-saved-views]] [[module-storage]] [[module-activity-log]]
