# 03 · Roles & Permissions

Who can do what, and where each decision is made.

This replaces an earlier version of this file that described three fixed roles
and four source files (`hooks/useRole.ts`, `lib/rbac.ts`, `lib/projectAccess.ts`,
`lib/auth.config.ts`) that no longer exist anywhere in the repository. If
something here disagrees with the code, the code is right and this file is a
bug — the sources are named throughout so it can be checked.

---

## 1. The model in one paragraph

A user holds **one role key**, scoped to their workspace. That key is a pointer
into the workspace's own `roles` collection, and the role document it names
holds a list of **permissions**. Everything that decides access asks for a
permission; nothing asks for a role name. So a workspace can invent roles
freely, and nothing in the code has to change to understand them.

```
JWT (role key) ─→ users.role ─→ roles.permissions ─→ Set<Permission> ─→ decision
                                   (per workspace)      (30s cache)
```

The resolver is `backend/src/application/permissions/permission-resolver.service.ts`.
Every failure branch in it — no tenant, no user, no role key, unknown role key,
database error — answers "holds nothing". There is no path that fails open.

**The cache is process-local, 30 seconds.** A permission change binds
immediately on the instance that made it (`invalidateUser`/`invalidateTenant`)
and within 30s everywhere else. Suspending an account and reassigning a role
both invalidate explicitly rather than waiting it out.

---

## 2. The 44 permissions

Source of truth: `backend/libs/core/interfaces/permission.enum.ts`. Mirrored by
hand into `frontend/src/types/enums.ts` and `collab/src/permission.ts`, both
under a drift test.

| Area | Permissions |
|---|---|
| **Delivery** (10) | `issue.read.task` `issue.read.bug` `issue.write` `issue.delete` `issue.delete.bug` `issue.personal.any` `issuelink.write` `comment.write` `comment.moderate` `reaction.write` |
| **Content** (10) | `report.read` `report.write` `report.delete` `project.read` `project.write` `project.manage` `group.write` `doc.read` `doc.write` `doc.manage` |
| **Planning** (9) | `roadmap.read` `roadmap.write` `roadmap.manage` `roadmap.delete` `okr.read` `okr.write` `okr.delete` `cycle.read` `cycle.manage` |
| **Workspace** (7) | `team.read` `team.manage` `user.read` `user.read.detail` `user.manage` `settings.manage` `integration.manage` |
| **Access** (3) | `apikey.manage` `mcp.read` `access.audit.all` |
| **Personal tooling** (5) | `savedview.write` `savedview.share` `savedview.manage` `upload.create` `activity.read` |

Granularity is deliberately uneven, and inherited: reads on an issue are split
by kind, writes are not, deletes are split again. That came from preserving
pre-existing behaviour exactly, not from a designed hierarchy — see §5.

---

## 3. The five seeded roles

Source: `backend/src/application/roles/domain/default-roles.ts`. These are
starting points, not a fixed set — a workspace edits them and adds its own.

| Role | Holds | Intent |
|---|---:|---|
| **Admin** | 44 / 44 | Full access to the workspace and its settings. |
| **Product** | 36 | Runs delivery and planning; cannot change workspace settings. |
| **Tester** | 26 | Authors test cases and delivery work. |
| **Developer** | 24 | Maintains delivery work items and programmatic access. |
| **Guest** | 15 | Read-only on content; can react, link, upload and save views. |

What the four non-admin roles lack, exactly:

- **Product** — `issue.personal.any` `roadmap.delete` `okr.delete` `user.manage` `settings.manage` `integration.manage` `savedview.manage` `access.audit.all`
- **Tester** — the above, plus `issue.delete.bug` `comment.moderate` `project.manage` `doc.manage` `roadmap.manage` `team.manage` `cycle.manage` `user.read.detail` `apikey.manage` `mcp.read`
- **Developer** — as Tester, but also without `project.write` `doc.write` `roadmap.write` `okr.write`, and **with** `apikey.manage` and `mcp.read`
- **Guest** — every write, plus `user.read`, `apikey.manage` and `mcp.read`

> **A naming trap, now disarmed.** `OPEN_READS` — the set granted to Guest —
> used to be `ALL_PERMISSIONS.filter(p => p.includes('.read'))`, with the spec
> asserting the same filter. Any new permission containing `.read` was
> therefore granted to Guest with the whole suite green, and this fired once
> for real (`mcp.read`). It is now two hand-written lists,
> `OPEN_READS_GRANTED` and `OPEN_READS_DENIED`, so a new permission must pick
> a side.

---

## 4. How a request is decided

Two global guards run before every handler: `JwtAuthGuard` establishes *who*,
then `PermissionGuard`
(`backend/libs/core/presentation/guards/permission.guard.ts`) decides *whether*,
stopping at the first step that matches.

| | Declaration | Routes | Outcome |
|---|---|---:|---|
| 1 | `@Public()` | 17 | Allow, before anything else — share links, login, inbound webhooks. |
| 2 | `@Requires(...)` | 127 | Must hold **all** listed. `@RequiresAny(...)` (5 routes) admits a caller holding **at least one**, for routes that then narrow their result. |
| 3 | `@AuthenticatedOnly()` | 20 | Any signed-in user. Used for things that are the caller's own — inbox, favourites, profile — each of which filters inside the handler. |
| 4 | *nothing declared* | 0 | **Deny**, code `ROUTE_UNDECLARED`. |

Step 4 is the important one: a route that declares nothing is not public, it is
*forgotten*. Its pair is `backend/src/shared/bootstrap/assert-route-access.ts`,
which scans every route at boot and **refuses to start the app** outside
production if any would land there — so a missing decorator is a failed boot on
a developer's machine, not a 403 in production. It also checks itself: finding
fewer than `EXPECTED_ROUTE_FLOOR` routes is reported as a broken scan rather
than a clean result.

---

## 5. Task and bug are two different reads

`issue.read.task` and `issue.read.bug` are separate, and a workspace can grant
one without the other. That shapes several routes:

- **Lists** carry `@RequiresAny(read.task, read.bug)` and rewrite the query to
  the kinds the caller may read. Holding neither is a 403.
- **Detail** checks the loaded record's kind and answers **404, not 403** — a
  403 would confirm that the issue exists, which is itself a leak.
- **A write gate implies the read gate.** If you may edit a bug you may read
  it, so the write routes check the read too. Otherwise `PATCH` with an empty
  body answers with the full record and becomes a read.
- **Creating does too.** `POST /issues` (and MCP `create_issue`) refuses a kind
  the caller cannot read with `ISSUE_KIND_NOT_READABLE`, a **403** — nothing
  exists yet, so there is no existence to hide. Before this, a "tasks only"
  role could file a bug and land on "Bug not found" for its own bug. The UI
  reads the same rule through `canCreateTask` / `canCreateBug`
  (`frontend/src/lib/auth.tsx`), so the New bug / New task entry points only
  appear for a role that may create them.
- **Deleting** follows the same rule, including over MCP: the refusal that
  lists blocking subtasks narrows the titles it names to readable kinds while
  keeping the count authoritative, so it still explains itself without naming
  a bug to someone who may not read bugs.

- **Everything that writes *into* an issue** follows it too: commenting, editing
  or moderating a comment, linking, choosing a parent (on create, on update, and
  moving off a current parent), and `DELETE /issues/:id`. An unreadable kind
  answers exactly like a missing issue, over HTTP and MCP alike — before QA
  18/10 each of these succeeded on a hidden bug, and the 201-versus-404 told a
  "tasks only" role which bug refs were real. The comment use-cases resolve the
  author's kinds themselves, so no caller can forget the check.
- **History doesn't outlive access.** `GET /mcp/events` keeps rows about issues
  the reader can't see (so the page and count stay honest) but blanks their
  ref, title, label and link.

Pinned by `backend/src/presentation/issues/issue-kind-write-reads.spec.ts`,
`backend/src/application/mcp/use-cases/mcp-delete-issue-kind-reads.spec.ts` and
`backend/src/application/issues/use-cases/kind-write-guards.spec.ts`.

**Over MCP, the user directory stays behind `user.read`.** `list_workspace`
omits its people block for an owner without it, and a name that matches nobody
(an `assignee` on create/update/search, a comment `mention`) answers
`Unknown assignee "X"` *without* the "Available: …" list such an owner would
otherwise get — a deliberate typo must not read the directory back. A name the
caller already knows still resolves. Pinned by
`backend/src/application/mcp/domain/mcp-resolve.spec.ts`.

**Profiles (areas + note).** Everyone edits their own; editing somebody else's
needs `user.manage`. Anyone with `user.read` can read them, in the app's people
list and through the MCP tool `list_members`. The MCP tool
`update_member_profile` follows the same rule, because both save through
`UpdateUserProfileUseCase`.

> **Worth knowing:** all five seeded roles hold *both* reads, and the Roles
> screen grants them together on one rung. So "sees tasks but not bugs" is a
> configuration only the API can currently produce. The enforcement exists
> ahead of the configuration, deliberately — it cannot be added afterwards
> without auditing every read path again.

---

## 6. Editing roles — Settings → Roles

`frontend/src/features/admin/AdminRolesPage.tsx`, gated on `settings.manage`.
All four API routes carry the same permission.

The screen does **not** show 44 checkboxes. `frontend/src/features/admin/role-levels.ts`
projects them into **11 area ladders** (none → View → Edit → Full, cumulative)
and **10 switches**. Two properties hold that projection together, both pinned
by its spec:

- **Exhaustive and disjoint** — every permission belongs to exactly one control.
- **Never rounds** — a stored set matching no level reads as `CUSTOM` and is
  written back byte-for-byte. Opening a role and pressing Save cannot change
  what it can do.

Because the ladders are cumulative, incoherent combinations are mostly
unreachable from the UI: `issue.delete.bug` sits above the rung that grants
both issue reads, so a role created here always holds the reads its deletes
imply.

### Three invariants the server enforces

**Nobody may grant a permission they do not hold.** `settings.manage` is one
switch and it gates this screen, so without this rule it would be a back door
to the other 43 — tick everything onto your own role and hold it a moment
later. Rejection code `ROLE_ESCALATION`. Granting includes *moving people*:
assigning a user a role, and the replacement a deleted role's members move to,
are both checked the same way.

**Nobody may change a role outside their reach.** A role is within reach when
the caller holds every permission it holds. Editing, renaming and deleting all
require it, and so does moving a user *off* a role. Without this half, a role
holding only `settings.manage` stripped `admin` down to one permission, and the
real admin — now lacking what they used to hold — could not put it back: the
workspace was recoverable only by running `migrate:default-roles:apply` on the
server. Rejection code `ROLE_OUT_OF_REACH`. The Roles screen disables Edit,
Duplicate and Delete on such a role and says why.

**The same reach applies to people** (`assertPersonWithinReach`). Resetting
someone's password, suspending, reactivating or deleting them needs their
current role within your reach, and adding a person is granting their role, so
it obeys the grant rule (`ROLE_ESCALATION`) — including the default role when
none is named. Until QA 18/10 only *moving* someone was checked: `user.manage`
alone could create an admin account, or reset an admin's password and sign in
as them. Nobody changes their own role either (`ROLE_SELF_CHANGE`), even with
another admin present. People shows each refusal in words
(`personErrorMessage`) rather than the server's list of permission keys.

**The workspace cannot lock itself out of its own settings.** Editing a role,
deleting one, moving a user to another role and suspending a user all run
`hasSurvivingAdmin`, which simulates the pending change and refuses it if it
would leave nobody *active* holding `settings.manage`. Codes
`ROLE_LAST_ADMIN`, plus `ROLE_SYSTEM_LOCKED` (system roles are editable, not
deletable), `ROLE_IN_USE` and `ROLE_SELF_REPLACEMENT` for deletion.

`ROLE_IN_USE` counts **every** holder, suspended ones included
(`countAllByRoleKey`); only the last-admin check counts active holders. A
suspended member left on a deleted role would come back, on reactivation, to
an account with no permissions. The delete dialog preselects no replacement —
it once defaulted to the first role in the list, Admin — and offers only roles
the caller could grant.

`GET /auth/me` returns `roleName`: the role's display name, or `null` when the
tenant no longer has that key. The app shows the name rather than the key, and
a `null` puts a banner on every page telling the person they have no access.

Every role change — created, renamed, re-permissioned, deleted — and every
change to a user's role is appended to the audit log, readable behind
`settings.manage` and `user.manage` respectively.

---

## 7. Offboarding

**Suspend, don't delete.** `PATCH /v1/users/:id/active` with
`{"active": false}`:

- resolves the account to **no permissions at all** (`PermissionUserAdapter`
  excludes it from `findRoleKey`, which is the resolver's deny-all branch, so
  every gated route refuses it with no second check anywhere);
- refuses its logins with a message that says why;
- leaves every comment, issue and document it authored intact and attributed.

It will not suspend the last active holder of `settings.manage`, and will not
suspend the caller's own account.

`DELETE /v1/users/:id` still exists and is a **hard delete** — no tombstone,
no `deletedAt` — so everything that person wrote ends up pointing at a user who
no longer exists. Prefer suspension.

---

## 8. Non-human and unauthenticated access

### API keys
Per-user, per-workspace tokens (`x-api-key`). Two independent ceilings, and a
call must clear both:

1. **The key's scope** — `read-only`, `read-write`, `read-write-delete`.
2. **The key owner's permissions**, resolved live. Demoting or suspending the
   owner weakens the key immediately.

Enforced by `backend/src/presentation/mcp/mcp-scope.ts`. `ApiKeyGuard` only
*authenticates*; it grants nothing. Every controller that mounts it is listed
in `backend/test/authorization-sites.spec.ts` with how it gates, so a new one
cannot be added silently.

### Public share links
A board, roadmap, project or doc can be published read-only to an
unauthenticated URL. Each toggle requires its area's **`*.manage`** —
publishing is an administrative act on the object, not an edit of its contents.

The token is a UUID v4 and **disabling destroys it**, so re-enabling issues a
different URL and a leaked link cannot be resurrected
(`backend/src/application/share-token-lifecycle.spec.ts`). Public responses
carry names, never email addresses, and personal items are filtered out.

### Realtime doc editing (`collab/`)
A separate WebSocket service. It resolves permissions from the **same two
collections** the API reads and checks `doc.read` to open a document at all,
`doc.write` to change it. It previously decided this from a hardcoded list of
role names, which stopped matching the API when routes moved to permissions;
the permission catalogue is now copied into it verbatim under
`npm run sync -- --check`.

**An open socket is re-checked on every message**, not only at the handshake
(`recheckConnection`, `beforeHandleMessage` in `collab/src/server.ts`). Before
this, revoking `doc.write` or suspending the account left an open editor
writing — and `mirror.ts` saving it — until the person reconnected. Now a lost
`doc.write` drops the update and closes the page's channel as `write-revoked`
(the web app re-reads `/auth/me` and turns the page read-only with a notice),
and a lost `doc.read` closes it as `access-revoked` (`ACCESS_REVOKED` in
`collab/src/authorize.ts`; without a named reason Hocuspocus closes with
"Reset Connection", and the page kept showing "Live" over a dead channel). On
either reason the editor comes down at once and the page body is re-read from
the server — twice, the second after the 2s store debounce — so words typed
before the cut, all of them saved, never look lost. A suspended account's
`/auth/me` then answers 401 and the app signs out. Collab's role lookup also skips
suspended users (`activeUserFilter`), as the API's always has. Both read the
same 30-second cache, so a revocation bites within that window.

---

## 9. Blind spots in the model

Neither is a bug in the permission system; both were things it structurally
could not express. Both are now closed as far as the app can close them.

- **Uploaded files — closed to workspace members.** A file is stored as
  `<api>/v1/files/<key>` and only answers a signed-in member who still holds
  some permission (it redirects to a 15-minute signed bucket URL); share links
  and the PDF export carry signed URLs instead. It is still not per-object:
  any member can open any file of the workspace whose link they have, so
  `issue.read.bug` protects a bug's record and not, strictly, its screenshot.
  See `docs/04-private-file-storage.md`.
- **Outbound chat notifications — closed by an audience role.** A Lark or
  Telegram channel's membership is invisible to the app, so each webhook names
  a role that stands for the people in it (Settings → Webhooks → *Who is in
  this channel*). Every message states the read permission its content needs
  (`issue.read.bug` for a new or assigned bug; the issue's kind, `doc.read` or
  `roadmap.read` for a mention), and is sent only when that role holds it.
  Mentions on a personal task are never sent. A switched-on hook must name a
  role that exists (`WEBHOOK_AUDIENCE_UNKNOWN` otherwise); a hook whose role is
  later deleted sends nothing. Hooks saved before this existed are read as
  `admin`, so nothing changes on deploy until an admin narrows them. What the
  app still can't check is that the role you picked matches who is really in
  the chat — that part is the admin's word.

---

## 10. What stops this drifting

| Gate | What it would catch |
|---|---|
| `backend/test/permissions-parity.spec.ts` | A changed `@Requires` that moves a seeded role's access on any route (995 cells, frozen against the pre-migration commit). |
| `backend/test/capability-parity.spec.ts` | The same, for checks that live inside a use-case rather than on a route. |
| `backend/test/authorization-sites.spec.ts` | A decision that reads a role name anywhere in the repo (collab included); an `ApiKeyGuard` controller that does not say how it gates; a public-link route at the wrong altitude. |
| `backend/test/libs-layering.spec.ts` | `libs/core` importing from `@application/`. |
| `frontend/src/types/permission.parity.spec.ts` | The frontend's hand-mirrored enum drifting from the backend's. |
| `collab` → `npm run typecheck` | The collab copy of the catalogue drifting from the backend's. |
| `[RouteAccess]` at boot | A route with no access control declared. |
| `[RoleSeed]` at boot | A workspace with no role documents, or with system roles missing permissions the code expects. |
