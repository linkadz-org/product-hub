---
name: module-integrations
description: Use when working on Integrations (GitHub / code links) — the inbound GitHub webhook that parses issue refs out of commits, branches and PRs and attaches commits/PRs/CI status to issues and backlog items, at backend/src/{presentation,application,infrastructure}/integrations and frontend/src/features/integrations. Related to [[module-issues]], [[module-teams]], [[module-admin]], [[module-app-settings]].
---

# Module: Integrations (GitHub code links)

**Apps/paths:** `backend/src/presentation/integrations` · `backend/src/application/integrations` · `backend/src/infrastructure/integrations` · `frontend/src/features/integrations` · `frontend/src/features/admin/GitHubSection.tsx`

## Purpose
One inbound GitHub webhook per workspace. Every verified delivery is scanned for issue refs (`ENG-14`, `TSK-6HCUHKX`, `RM-4KQP2XZ`) in commit messages, branch names and pull-request title/body; each ref that resolves to a real issue or backlog item produces a **code link** row. The result is the read-only "Development" panel on a task / bug / backlog-item detail page: commits, pull requests with their state, and CI's last verdict.

Nothing here is ever entered in the app. There is no outbound GitHub API call at all — the integration holds **no** GitHub token and cannot read a repo; everything it knows comes from the payloads GitHub pushes at it. (Outbound Lark/Telegram notifications are a different module, [[module-webhooks]].)

## Where it lives
- **Presentation** — `presentation/integrations/github-webhook.controller.ts` (`@Public()`, the delivery endpoint), `code-links.controller.ts` (reads + admin connect/disconnect), `integrations.module.ts` (registered in `presentation/presentation.module.ts`).
- **Application** — `use-cases/handle-github-event.use-case.ts` (the whole delivery pipeline), `use-cases/github-connection.use-cases.ts` (`Get`/`Connect`/`DisconnectGitHubUseCase`), `use-cases/get-code-links.use-case.ts`; domain in `domain/issue-ref.parser.ts` (`parseRefs`), `domain/github-signature.ts` (`verifyGitHubSignature`), `domain/github.types.ts` (enums + `GitHubConnection`), `domain/github-payload.types.ts` (`GitHubEvent`, `branchFromRef`, `commitSubject`, `mergedPullRequestNumber`); port `repositories/code-link.repository.ts`; `mappers/code-link.mapper.ts`.
- **Infrastructure** — `infrastructure/integrations/entities/code-link.schema.ts`, `repositories/code-link.repository.ts`, `integrations.module.ts`. The *connection config* has no schema here — it is embedded in app-settings (see below).
- **Frontend** — `features/integrations/api.ts` (`useCodeLinks`, `useGitHubConnection`, `useConnectGitHub`, `useDisconnectGitHub`), `features/integrations/components/CodeLinksSection.tsx` (the Development panel; rendered by `features/issues/IssueDetailMain.tsx` and `features/roadmaps/components/RoadmapItemDetail.tsx`), `features/admin/GitHubSection.tsx` (Settings → GitHub, 3-step setup wizard, tab registered in `AdminSettingsPage.tsx`). Enums/colour maps in `frontend/src/types/enums.ts` (`CodeLinkKind`, `CodeLinkCiState`, `PullRequestState`, `CODE_LINK_CI_STATE_*`, `PULL_REQUEST_STATE_*`).

## Data model & key fields
**Mongo `code_links`** (`CodeLinkDoc`) — one row per *(piece of work, subject)* pair, so a commit naming two issues is two rows:
`tenantId`, `subjectType` (`issue` | `roadmap_item`), `subjectId`, `roadmapId` (`''` for an issue — a backlog item is embedded and needs both ids), `kind` (`commit` | `pull_request`), `repo` (`owner/repo`), `externalId` (**dedup key**: a sha, or `pr-<number>`), `sha`, `number`, `title`, `branch` (commit's branch / PR head), `baseBranch` (PR target — `''` on a commit), `state` (`draft|open|merged|closed`, `''` on a commit), `authorName`, `authorAvatarUrl`, `url`, `matchedBy` (`message|branch|title|commit`), `occurredAt` (GitHub's timestamp, not ours), `ciState` (`pending|success|failure|error`, `''` until CI reports), `ciContext`, `ciBranch`, `ciUrl`, `ciAt`.
Indexes: unique `{tenantId, repo, kind, externalId, subjectId}`; `{tenantId, subjectId, occurredAt:-1}` (the panel read); `{tenantId, repo, branch, kind}` ("what work is on this branch").

**Connection config** lives on the app-settings singleton, not here: `AppSettingsEntity.github: GitHubConnection` (`domain/github.types.ts`) = `{ token, secret, enabled, connectedRepos[], lastEventAt, lastEventRepo }`, with `setGitHub()` / `recordGitHubDelivery()` on the entity and a unique partial index on `github.token` in `infrastructure/app-settings/entities/app-settings.schema.ts`. So it is **per-tenant**, one connection per workspace. `token` = `webhookUrlToken()` (24 random bytes, base64url); `secret` = `webhookSigningSecret()` (32 random bytes hex) — both from `shared/utils/short-id.util.ts`.

## API surface
- `POST /v1/integrations/github/webhook/:token` — `@Public()`, always `HTTP 200` on a verified delivery; `401` only for an unknown token, a disabled connection, or a signature mismatch. Returns `{ message, linked }`, which shows up in GitHub's delivery log.
- `GET /v1/code-links?subjectId=…` — any authenticated member; links for one issue/backlog item, newest `occurredAt` first.
- `GET /v1/code-links/github` — **admin**; connection status. Never returns the signing secret, only `secretConfigured`.
- `POST /v1/code-links/github/connect` — **admin**; mints a fresh token + secret, enables, and **clears** `connectedRepos`/`lastEvent*`. The only response that ever carries `secret`.
- `DELETE /v1/code-links/github` — **admin**; resets to `defaultGitHubConnection()` (blank token → the URL matches nothing).

## What a delivery actually does
Signature first: `verifyGitHubSignature(rawBody, secret, 'x-hub-signature-256')` — HMAC-SHA256 over the **raw** buffer (captured in `main.ts` via the body-parser `verify` hook, only for URLs containing `/integrations/`), compared with `timingSafeEqual`. Then `recordGitHubDelivery(repo, now)` is saved for *every* verified delivery, including ignored events. Handled `X-GitHub-Event`s (`GitHubEvent`):
- **`ping`** — records the repo, links nothing ("Connected to …").
- **`push`** — skips `deleted` pushes and non-`refs/heads/*` (tag) pushes. Per commit: refs from the **whole** commit message (`matchedBy: message`) first, then the branch name as a fallback (`matchedBy: branch`). Row title is `commitSubject()` (first line only).
- **`pull_request`** — targets = refs in title/body (`title`) → head branch (`branch`) → `findSubjectsForBranch` (every subject the branch's *commits* already link to → `matchedBy: commit`) → `findSubjectsForExternalId` (rows already written for `pr-<n>`, so a merged PR keeps updating after its branch is gone). `pullRequestState()` collapses GitHub's `state`/`merged`/`draft` into one enum.
- **`status`** (commit status, e.g. `ci/circleci: deploy-2`) — no ref parsing. `mergedPullRequestNumber()` reads `Merge pull request #139 …` / `title (#139)` out of the merge-commit message and stamps CI onto `pr-139`; falls back to the sha. `markCi` updates **every** matching row and only when `ciAt` is null or `<= ci.at`.
- Anything else → `Ignored event "<x>"`, still 200.

**Only `code_links` rows and `appSettings.github.lastEvent*`/`connectedRepos` are written.** No comment, no activity entry, no issue-status change, no outbound notification — a linked commit does not move an issue or appear in [[module-activity]].

## Ref syntax the parser accepts
`domain/issue-ref.parser.ts`, one regex, `g` + `i`:
- `PREFIX-SUFFIX` where prefix is `[A-Z][0-9A-Z]{1,5}` (2–6 chars, starts with a letter) and suffix `[0-9A-Z]{1,14}` → `ENG-14`, `QC-103`, `WEB2-7`, `TSK-6HCUHKX`.
- Legacy no-hyphen `[A-Z]{2,6}\d+` → `TSK3`.
- **Case-insensitive** (`eng-14` works); the captured ref is upper-cased before lookup.
- Boundaries are lookarounds, not `\b`, so `feature/ENG-14_v2` matches.
- Prefix `RM` (`ROADMAP_ITEM_REF_PREFIX`) → `CodeLinkSubject.ROADMAP_ITEM`; everything else → `ISSUE`.
- **There are no magic words.** `Fixes`, `Closes`, `Resolves` are decoration — the ref alone is the trigger, and it changes no state.

## Relationships to other modules
- [[module-issues]] — a ref resolves via `IIssueRepository.findByRef(tenantId, ref)`, which matches `issue.shortId` upper-cased, then falls back to the raw uuid `_id`. `subjectId` on a link is the issue's internal id. `CodeLinksSection` renders inside `features/issues/IssueDetailMain.tsx`.
- [[module-teams]] — ref prefixes are team-owned (`team.refPrefix`, `deriveRefPrefix`/`validateRefPrefix` in `application/teams/domain/team-ref-prefix.ts`). The parser deliberately has **no** prefix list because teams mint new ones at runtime.
- [[module-roadmaps]] — an `RM-…` ref resolves via `IRoadmapRepository.findItemByRef`, returning `{roadmapId, itemId}`; the link stores both. Panel rendered by `RoadmapItemDetail.tsx`.
- [[module-app-settings]] — the connection is a field on the app-settings singleton; `findByGitHubToken('github.token')` is how a delivery resolves its workspace. Connect/disconnect go through `IAppSettingsRepository.save()`.
- [[module-admin]] — `GitHubSection.tsx` is the only setup UI (Settings → GitHub), admin-only tab in `AdminSettingsPage.tsx`.
- [[module-activity-log]] / [[module-activity]] — **not** wired: a code link writes no activity or audit entry today.
- [[module-webhooks]] — unrelated direction (outbound chat notifications), also configured from app-settings; don't confuse the two "webhook" sections in Settings.

## Gotchas & conventions
- **Raw body or nothing.** The signature is computed over the untouched bytes. `main.ts` only stashes `req.rawBody` for URLs containing `/integrations/` — move or rename the route prefix and every delivery starts failing signature verification.
- **Never return non-2xx for a payload you didn't like.** GitHub retries non-2xx and eventually disables the webhook, so "no refs found" must be a 200 with an explanatory `message`. Only an unknown token / disabled connection / bad signature throw `UnauthorizedDomainException`.
- **Changing a team's `refPrefix` is frozen once it has minted anything** (`ResolveTeamPrefixLockUseCase.one` → `counters.current(tenantId, prefix) > 0`, enforced in `UpdateTeamUseCase`, surfaced as `refPrefixLocked` on `TeamResponseDto`). Old issues keep their stored `shortId`, so historic `OLD-12` refs in commits still resolve and new commits must use the new prefix. If you ever add a rename-and-backfill path, existing `code_links` rows are unaffected (they store resolved ids, not refs) but the `counters` sequence key is `<tenantId>:<prefix>` — see `shared/utils/sequential-ref.util.ts`.
- **Reconnect ≠ rotate in place.** `ConnectGitHubUseCase` replaces both secrets and clears `connectedRepos`/`lastEvent*`; every repo still pointing at the old URL silently 401s into GitHub's own log. The UI must confirm first (it does, `confirmRegen`).
- **The secret is shown exactly once**, in the connect dialog; `useConnectGitHub` deliberately invalidates instead of seeding the query cache so it never lands in devtools.
- **Two lookup caps, both intentional.** `MAX_REF_LOOKUPS = 40` distinct refs per delivery (an open prefix class makes `FIX-LOGIN` ref-shaped) and `MAX_BRANCH_SUBJECTS = 50` before a branch stops standing in for a PR's contents (a `dev → main` release PR would otherwise attach to hundreds of items).
- **Ordinary hyphenated words (`UTF-8`, `well-known`) match and cost one failed lookup — accepted, not a bug.** Narrowing the pattern drops real refs, which is the failure that matters.
- **`status` events are opt-in.** The setup copy tells admins to tick Pushes and Pull requests only (`settings.githubEvents`), so `ciState` is empty for most workspaces and `CiChip` renders nothing. Don't build UI that assumes CI data exists.
- **`CodeLinksSection` returns `null` when there are no links** — same rule as the Docs panel; do not add an empty state.
- **Upsert semantics:** `$set` the mutable half, `$setOnInsert` the identity `{tenantId, repo, kind, externalId, subjectId}`. A reopened/edited PR must mutate its row, never stack a duplicate.
- `ICodeLinkRepository.countForSubjects` exists and is implemented but **has no caller** — the board/list link badge was never wired up.
- Frontend conventions still apply: `src/components/ui/` primitives, `t()` for every string (`code.*`, `settings.github*` in `i18n/en.ts` + `ko.ts`), flat response DTOs (`CodeLinkResponseDto` derives `shortSha` server-side), and the panel must stay readable at phone width (the meta column and source branch drop at `sm`/`md`).

## Related skills
[[module-issues]] [[module-teams]] [[module-admin]] [[module-app-settings]] [[module-roadmaps]] [[module-activity-log]] [[module-webhooks]]
