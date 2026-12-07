---
name: module-activity
description: Use when working on Activity — the shared comment-thread engine (issues, doc pages, roadmap items) at backend/src/{presentation,application,infrastructure}/activity and frontend/src/features/activity. NOT the change log, which is module-activity-log. Related to module-issues, module-docs, module-inbox, module-storage, module-activity-log.
---

# Module: Activity

**Apps/paths:** `backend/src/presentation/activity`, `backend/src/application/activity`, `backend/src/infrastructure/activity`, `frontend/src/features/activity`

## Purpose
Activity is the one comment-thread engine reused across three subjects: an issue (bug or task), a doc page (anchored to a quoted passage), and a roadmap item. It is **not** a change log — there is no field-change history stored here, only user-authored comment threads, one level deep (a reply always attaches to a root, never to another reply). Doc-page comments additionally support "resolve" to hide a highlight and file the thread under Resolved.

The name is the trap: the section a user sees on an issue is headed "Activity" and now has **two tabs**, and only the first one is this module. **Comments** is this engine; **Activity** is the change log from [[module-activity-log]], rendered inside the same component. See Gotchas.

## Where it lives
- Backend: `presentation/activity/{issue,doc,roadmap-item}-activity.controller.ts`; use-cases in `application/activity/use-cases/{issue,doc-comment,roadmap-item-comment}.use-cases.ts`; single `CommentEntity`/`CommentProps` domain model (`application/activity/domain/entities`) shared by all three subjects; `ICommentRepository` (application) implemented by `infrastructure/activity/repositories/comment.repository.ts` against the Mongoose `CommentSchema`.
- Backend is **unchanged** by the two-tab split — nothing under `*/activity` moved; the change log lives in its own `presentation/activity-log` + `application/audit-log` stack.
- Frontend: `features/activity/api.ts` (react-query hooks keyed by a `CommentSource` union: `{kind:'bug'|'task', id}` or `{kind:'roadmapItem', roadmapId, id}`), `CommentThread.tsx` (the two-tab section + thread UI + `ActivityHeader`), `CommentMedia.tsx` (posted media + the composer's pending-attachment strip), `Avatar.tsx`, `CommentThread.spec.ts`.
- **`Avatar.tsx` is its own file, and that is structural.** `ActivityEntry.tsx` (the change-log row renderer) needs the same initial-in-a-circle avatar, and `CommentThread.tsx` imports `ActivityEntry` — importing `Avatar` back out of `CommentThread` would be an import cycle. It used to be exported from `CommentThread.tsx`; callers (e.g. `IssueDetailMain`) now import it from `@/features/activity/Avatar`.
- `CommentThread.spec.ts` renders both tabs for real (react-dom/client into happy-dom, `createElement` rather than JSX so it stays a `.spec.ts` under the `src/**/*.spec.ts` include) and mocks `@/features/activity/api`, `@/features/activity-log/api`, `RichTextEditor` and `useMediaAttachments`. Every assertion is paired with its negative (`not.toContain`) — exclusion is the whole point of the split, and a positive-only test would have passed against the old merged stream.

## `CommentThread`'s two tabs
- Local `useState<'comments' | 'history'>`, landing on `comments`. **Deliberately not in the URL**: reopening an issue is a reading task, and reading starts at the conversation. `history` prints as "Activity" (`TAB_LABEL: Record<Tab, I18nKey>` — literal keys, never a template-built `t(\`activity.tab.${key}\`)`, which defeats the closed `I18nKey` union and turns a typo into a runtime blank).
- Counts beside each label: `comments` counts **roots**, not rows — "3" means three conversations to read, not three keystrokes. `history` counts the filtered events.
- History is fetched with `useActivity(entity, historyId)` from `features/activity-log/api`, where `entity` is `'issue'` for a bug/task source and `'roadmap_item'` otherwise. `historyId` is `''` (which disables the hook) whenever the caller passed `comments` directly — that's the public read-only path, which has no token for the authed endpoint. `data` is `undefined` on both loading *and* error and is defaulted to `[]` locally, so a failed history fetch never blanks comments that already loaded.
- One event is filtered out: the issue's own `created` row, matched by `field === 'created' && entityId === source.id`. A blanket `field !== 'created'` would also swallow a *related* object's creation (a subtask being added). A roadmap item has no opening line elsewhere, so its own creation row stays.
- New prop `activityLead?: ReactNode` — the caller-owned "{createdByName} created this task · 3d ago" row. It lives *inside* the Activity tab, not above both tabs, and stays the caller's because a public viewer can't read the activity endpoint but that one fact is on the issue itself. `IssueDetailMain` moved its old always-visible creation row into this prop.
- Composer attachments: `AttachmentStrip` swapped `busy?: boolean` for `tasks: UploadTask[]` (+ `onDismissTask`), from `useMediaAttachments().tasks`/`.dismissUpload`. Each in-flight file gets its own tile that fills from the bottom and prints its percentage; a rejected file keeps a red tile with the API's reason on hover, instead of only a toast that's gone before anyone notices the attachment never arrived.

## Data model & key fields
Single `comments` collection (`CommentDoc`/`CommentSchema`), one flat shape for all three subject types:
- Subject ids: `issueId` (canonical, shared with the issue's own `_id`), `bugId`/`taskId` (legacy mirrors set by kind — kept so the inbox keeps resolving bug mentions and the migration stays reversible), `roadmapItemId`, `docId`+`docPageId`.
- Anchoring (doc-page comments only): `anchorExact`/`anchorPrefix`/`anchorSuffix` (quoted text + context, survives edits around it) and `anchorStart` (offset at write time, tie-breaker only). Empty on a page-level comment with no selection.
- Threading: `parentId` — `''` for a root comment, else the root's id (threads are exactly one level deep).
- Resolution (doc-page only): `resolved`, `resolvedById`, `resolvedByName`, `resolvedAt`.
- `authorId`, `authorName`, `body`, `mentions: string[]` (drives inbox notifications), `images: string[]`, `createdAt`, `updatedAt` (equals `createdAt` until edited).

## API surface
- `GET/POST /issues/:issueId/comments`, `PATCH/DELETE /issues/:issueId/comments/:commentId` — shared by bugs and tasks now that both live in the unified `issues` collection.
- `GET /docs/:docId/comment-counts` — unresolved thread count per page (for the page-rail badges), `GET/POST /docs/:docId/pages/:pageId/comments`, `PATCH/DELETE .../comments/:commentId`, `POST .../comments/:commentId/resolve`.
- `GET/POST /roadmaps/:roadmapId/items/:itemId/comments`, `PATCH/DELETE .../comments/:commentId`.
- All list/create/update/delete return the same flat `CommentResponseDto`.

## Relationships to other modules
- [[module-issues]] / [[module-bugs]] / [[module-tasks]]: `IssueActivityController` is the one thread for both bugs and tasks (`:issueId` is the issue's shared id); `CreateIssueCommentUseCase` looks up the issue via `IIssueRepository` to mirror `bugId`/`taskId` by `IssueKind` and to route the mention notification link (`/bugs/:shortId` vs `/tasks/:shortId`).
- [[module-inbox]]: **bug and doc-page** mentions feed the inbox (`ICommentRepository.findMentionsForUser` filters to `bugId != '' OR docPageId != ''`); the FE's `touchesInbox` flag in `sourceConfig` only covers the bug/task issue route (`true` for bugs, `false` for tasks) and is a separate, narrower client-side cache-invalidation concern — task and roadmap-item mentions feed neither. Comment creation on any of the three subjects fires `WebhookEvent.COMMENT_MENTION` via `INotifier` (Lark/Telegram), independent of inbox eligibility — see [[module-webhooks]].
- [[module-public]]: the public team-board card comments endpoint (`GET /v1/public/teams/:token/items/:itemId/comments`) reuses this module's own `GetIssueCommentsUseCase` and `CommentMapper` directly rather than duplicating comment-fetch logic.
- [[module-docs]]: doc-page comments anchor to a text quote inside a doc page's rendered content; `GetDocCommentCountsUseCase` powers the per-page unresolved badge in the doc's page rail. Doc *editing* is Admin/Tester/Product only, but doc *comments* are open to Developers too — the one deliberate role gap between the two controllers. `doc.use-cases.ts`/`doc-page.use-cases.ts` call `ICommentRepository.deleteByDoc`/`deleteByDocPages` to cascade-delete a doc's (or a deleted page subtree's) comments — the only place another module reaches into this repository to write.
- [[module-roadmaps]]: `RoadmapItemActivityController` gives each roadmap item its own comment thread, nested under `/roadmaps/:roadmapId/items/:itemId`.
- [[module-storage]]: `CommentThread.tsx` stages/uploads images and short videos via `useMediaAttachments`/`uploadMedia` (`features/uploads`) before posting; `CommentMedia.tsx` renders the resulting URLs (image → lightbox, video → inline `<video>`).

- [[module-activity-log]]: **a different module, and the single easiest mistake here.** This module = user-authored *comments*, `comments` collection, `/…/comments` routes, `features/activity`. Activity Log = *change history* (status moved, field edited, subtask added), the audit-log store, `presentation/activity-log`, `features/activity-log`. They share one on-screen section and the word "Activity", nothing else: `CommentThread.tsx` imports `useActivity`, `ActivityEntry` and `ActivityTruncatedNote` from `features/activity-log` to render its second tab, and that import is the only coupling. A comment is never written to the audit store and a change event is never a `CommentDoc`. Before touching anything called "activity", decide which of the two you mean.

## Gotchas & conventions
- **"Activity" means two different things.** See the [[module-activity-log]] bullet above: the tab labelled *Activity* is the change log, this module is the tab labelled *Comments*. `features/activity` vs `features/activity-log`, `application/activity` vs `application/audit-log` + `presentation/activity-log`. Fixing "the activity timeline" in the wrong tree is the default failure mode.
- `Avatar` moved out of `CommentThread.tsx` into `features/activity/Avatar.tsx` to break an import cycle with `ActivityEntry` — import it from there, and don't re-export it from `CommentThread`.
- Threads are exactly one level deep: `resolveParentId` (issue use-case) rewrites a reply-to-a-reply so it always attaches to the top-level root, never chains.
- An unknown or cross-subject `parentId` silently degrades to a top-level comment instead of erroring.
- Edit/delete authorization: the comment's own author, or `Role.ADMIN`/`Role.PRODUCT` — enforced per use-case (`COMMENT_FORBIDDEN` / `COMMENT_DELETE_FORBIDDEN` sentinels mapped to 403 in the controller); doc resolve has its own `COMMENT_RESOLVE_FORBIDDEN`.
- Mention notification text is flattened to plain text (`plainSnippet`) before sending — chat channels take text, not the RTE's HTML.
- Response DTOs are flat per CLAUDE.md convention — no nested objects, one `CommentResponseDto` shape reused across all three subjects; it omits `bugId`/`taskId`/`roadmapItemId` (the caller already knows the subject from the route it called).
- Delete cascades a root's replies **only for doc-page comments** (`DeleteDocCommentUseCase` finds and deletes every reply with `parentId === commentId`); `DeleteIssueCommentUseCase`/`DeleteRoadmapItemCommentUseCase` delete just the one row, so deleting a root comment on an issue or roadmap item leaves its replies orphaned in storage (unreachable via the list, since nothing else references their `parentId`, but not actually removed).

## Related skills
[[module-activity-log]] [[module-issues]] [[module-bugs]] [[module-tasks]] [[module-docs]] [[module-roadmaps]] [[module-inbox]] [[module-storage]] [[module-public]] [[module-webhooks]]
