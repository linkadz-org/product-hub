---
name: module-admin
description: Use when working on Admin (frontend) — the in-workspace Settings/People console at frontend/src/features/admin (teams + ticket ref prefixes, per-team statuses/cycles/labels/custom fields, API keys, MCP, GitHub, webhooks, storage, user roles). Related to module-teams, module-app-settings, module-api-keys, module-integrations.
---

# Module: Admin (frontend)

**Apps/paths:** `frontend/src/features/admin`

## Purpose
The workspace's own Settings and People screens — no backend of its own. It composes other
modules' APIs into one admin console: creating/archiving teams and editing their ticket ref
prefix, editing a team's board columns (statuses), sprint cadence, labels and custom fields,
generating API keys, connecting the MCP assistant, connecting inbound GitHub, configuring
outbound webhooks and cloud storage, and managing user accounts (role, last-online, password
reset, invite, delete).

## Where it lives
- Frontend only (no `backend/src/*/admin`). Pages:
  - `AdminSettingsPage.tsx` — the Settings shell: left-nav tab strip (`?tab=`) plus one entry
    per active team (`?tab=team:<id>`). Also defines `StatusColumnsEditor`,
    `TeamSettingsSection`, `TeamCyclesEditor`, `TeamLabelsEditor`, `CustomFieldsEditor`, and
    `ApiKeysSection` inline.
  - `AdminPeoplePage.tsx` — the People table: role select, last-online, invite, reset password,
    remove.
  - `TeamsSection.tsx` — create/rename/archive teams and edit each team's **ticket ref
    prefix** (the `?tab=teams` tab). Each row is its own `TeamRow` component with its own
    `useUpdateTeam()`, so a rejected prefix reports under the team that was edited.
  - `ResetPasswordDialog.tsx` — admin sets another user's password (random-generate or type),
    shown once with copy.
  - `CloudStorageSection.tsx`, `McpSection.tsx`, `WebhooksSection.tsx`, `GitHubSection.tsx` —
    thin per-tab wrappers over other modules' settings (see Relationships).

## Tabs and who can see them
Each entry in the `TABS` array in `AdminSettingsPage.tsx` carries a
`visible: (auth) => boolean` predicate (it replaced the older boolean `adminOnly`). The
predicate mirrors the permissions the backing endpoint's `@Requires` demands, so a tab never renders a control
that would just 403. `useAuth()` supplies `isAdmin`, `canManageDelivery` (ADMIN | PRODUCT)
and `canAccessIntegrations` (`canManageDelivery || DEVELOPER`):

| `?tab=` | Section | what it does | visible to |
|---|---|---|---|
| `teams` | `TeamsSection` | create/rename/archive teams, edit ticket ref prefix | `canManageDelivery` |
| `api-keys` | `ApiKeysSection` (inline) | generate/revoke API keys | `canAccessIntegrations` |
| `mcp` | `McpSection` | MCP endpoint, per-client connect snippet, key generation, MCP event history | `canAccessIntegrations` |
| `webhooks` | `WebhooksSection` | outbound Lark/Telegram config | `isAdmin` |
| `github` | `GitHubSection` | **inbound** GitHub webhook URL + signing secret | `isAdmin` |
| `storage` | `CloudStorageSection` | S3/Azure credentials + connection test | `isAdmin` |
| `team:<id>` | `TeamSettingsSection` | that team's statuses/cycles/labels/custom fields | `canManageDelivery` |

The page itself renders the "no access" card only when `!canManageDelivery && !canAccessIntegrations`
— a Developer gets in, but sees only API Keys and MCP, and a hand-typed `?tab=team:<id>`
is ignored for them.

## Data model & key fields
No admin-owned entity. It reads/writes:
- `TeamDto` (from [[module-teams]]): `refPrefix`, `refPrefixLocked`, `statuses`, `labels`, `customFields`, `cyclesEnabled`,
  `cycleMode`, `cycleLengthWeeks`, `cycleCooldownWeeks`, `cycleStartDate`,
  `cycleAutoRollover`, `isDefault`, `archived`, `issueType`.
- `UserDto` (from [[module-users]]): `role`, `lastActiveAt`, `avatarUrl`.
- `StatusColumn = { key, label, color }` — local shape shared by the bug/task board-columns
  editor; `builtinKeys` come from `builtinStatusKeys(issueType)` and can't be deleted, only
  relabeled/recolored/reordered.
- `TaskLabelConfig { key, name, color }` and `CustomFieldConfig { id, name, type, required?,
  options? }` (`@/types/enums`) — no built-ins, empty list is valid.

## API surface
None directly — every save goes through another feature's hooks: `useUpdateTeamStatuses`,
`useUpdateTeamLabels`, `useUpdateTeamCustomFields`, `useCreateTeam`, `useUpdateTeam` (teams
API), `useUpdateCycleConfig` (cycles API), `useApiKeys`/`useGenerateApiKey`/`useRevokeApiKey`
(api-keys API), `useSettings`/`useUpdateWebhooks`/`useUpdateStorage`/`useTestStorageConnection`
(app-settings API), `useUsers`/`useUpdateUser`/`useDeleteUser`/`useResetUserPassword` (users
API), `useGitHubConnection`/`useConnectGitHub`/`useDisconnectGitHub` (integrations API),
`useMcpEvents` (mcp API).

## Relationships to other modules
- [[module-teams]] — the tab list under "Teams" in the left nav is literally each active team;
  `TeamSettingsSection` renders that team's statuses/cycles/labels/custom-fields editors and
  saves via the teams API. Team CRUD (create/rename/archive) lives in `TeamsSection.tsx` here,
  and so does the **only UI for `team.refPrefix`** — the ticket prefix (`ENG-14`) whose rules
  live in `backend/src/application/teams/domain/team-ref-prefix.ts`
  (`validateRefPrefix`, `deriveRefPrefix`, `RESERVED_REF_PREFIXES`).
- [[module-integrations]] — `GitHubSection` is the whole setup UI for inbound GitHub: it shows
  the per-workspace webhook URL (`<base>/integrations/github/webhook/<token>`, base
  remembered in `localStorage['ph_github_webhook_base']`), the once-shown signing secret,
  a commit-message example, the list of `connectedRepos`, and Regenerate/Disconnect — both
  behind confirm dialogs, because regenerating replaces a URL + secret repos are already
  delivering to and the breakage is silent (GitHub 401s into its own delivery log).
- [[module-cycles]] — `TeamCyclesEditor` is the only UI for a team's sprint rhythm (auto vs.
  manual) and embeds `TeamCyclePlanner` from the cycles feature when manual.
- [[module-app-settings]] — `WebhooksSection` and `CloudStorageSection` are admin-only tabs
  that edit the tenant's single `AppSettings` document (outbound webhooks, S3/Azure storage).
- [[module-api-keys]] — `ApiKeysSection` (inline in `AdminSettingsPage.tsx`) generates/revokes
  keys; `McpSection` reuses the same `useGenerateApiKey` hook to hand a key to an AI assistant.
- [[module-mcp]] — `McpSection` shows the MCP endpoint URL, a **per-client** connection
  snippet, and recent MCP-created-entity history (`useMcpEvents`). The client picker
  (`McpClient = 'claude-code' | 'antigravity'`, remembered in `localStorage['ph_mcp_client']`,
  endpoint in `ph_mcp_endpoint`) switches between a `claude mcp add --transport http` command
  and an Antigravity `mcpServers` JSON block — Antigravity has no CLI and uses `serverUrl`
  (not `url`) for a remote HTTP server, so the two snippets share nothing.
- [[module-users]] — `AdminPeoplePage` is the full user-management table (role, last-online,
  invite via `InvitePersonDialog` from the users feature, delete); `ResetPasswordDialog` calls
  `useResetUserPassword`.
- [[module-auth]] — `useAuth()` supplies the three gates used above: `isAdmin`,
  `canManageDelivery = isAdmin || PRODUCT`, `canAccessIntegrations = canManageDelivery ||
  DEVELOPER` (`frontend/src/lib/auth.tsx`). `AdminPeoplePage` requires `isAdmin` outright.
- [[module-labels]] / custom fields — `TeamLabelsEditor` and `CustomFieldsEditor` are the only
  place a team's labels and custom fields are defined; every task/bug in that team shares them.

## Gotchas & conventions
- Which tab is open lives in the URL (`?tab=`), same pattern as boards' `?view=` — so it
  survives reload and is linkable.
- A tab's `visible` predicate must mirror its endpoint's `@Requires`. `GET /settings` (webhooks +
  storage) is `@Requires(Permission.SETTINGS_MANAGE)`, held only by `admin`, so those tabs are `isAdmin`; the active tab is resolved against
  the **filtered** list, so a hand-typed `?tab=webhooks` for a non-admin falls back to the
  first visible tab rather than 403ing.
- **Ref-prefix editing is client-validated then server-validated.** `TeamRow` enforces
  `/^[A-Z][A-Z0-9]{1,5}$/` locally (uppercasing and stripping as you type, `maxLength=6`),
  skips the PATCH when the value is unchanged, and reverts an emptied field instead of
  clearing it — a team with no prefix can't number a ticket. Server rejections arrive as a 400
  carrying a `code` (`TEAM_PREFIX_FROZEN`, `TEAM_PREFIX_TAKEN`, `REF_PREFIX_INVALID`,
  `REF_PREFIX_RESERVED`) which `PREFIX_ERROR_KEYS` maps to an i18n key; an unknown code falls
  through to the server's English message. `team.refPrefixLocked` disables the input up front.
- `TeamRow` re-seeds its prefix field from the server only when `team.refPrefix` actually
  moves (a `seen` state compare) — the row outlives refetches, so a naive `useEffect` sync
  would stomp on what the admin is typing.
- Built-in status columns/teams (`isDefault`) can be relabeled/recolored/reordered but never
  deleted/archived — enforced client-side here and again by the backend.
- Per CLAUDE.md's Kanban-board rule: a team's statuses (columns) are owned *only* by this
  Settings → Teams → team settings screen (`useUpdateTeamStatuses`) — boards themselves never
  mint or edit columns.

## Related skills
[[module-teams]] [[module-cycles]] [[module-app-settings]] [[module-api-keys]] [[module-mcp]]
[[module-integrations]] [[module-users]] [[module-auth]] [[module-labels]]
