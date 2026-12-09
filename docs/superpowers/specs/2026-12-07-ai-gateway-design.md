# AI Gateway (home accounts, shared spare capacity, cost per ticket)

Status: approved for planning (pending Lucas's final read)
Date: 2026-12-07
Owner: Lucas (product owner)
Prior analysis (artifacts): "TokenHub concept map", "TokenHub pool deep dive", "AI Gateway cho product-os"

## Why

Lucas's words, condensed: a team connected to one workspace (D3) should be able to use each other's token capacity;
admins should allocate accounts, control and measure token use (also through MCP); the workspace should see who uses
what and which tasks burn tokens, so the flow can be optimised; load should spread across accounts and be routable
between models; credentials must be encrypted; and the cost of AI for one ticket or one feature should be known, so
effort is allocated sensibly. **Everything must go through the pool, because only then can it be controlled.**

The open-source **TokenHub** (`chuongnd2612/tokenhub`, MIT, cloned at `../tokenhub`, commit `8612ba4`) proves the
pooling half. What product-os adds, and TokenHub cannot, is the **link from AI spend to the work item**: product-os
already parses ticket refs out of git branch names (`parseRefs`), and already owns tenants, users, roles, API keys, MCP
and notifications.

## Decisions (Lucas, 2026-12-07)

| # | Decision | Consequence |
|---|---|---|
| D1 | **Internal D3 first.** Members' own consumer subscriptions (Claude Pro/Max, ChatGPT) are connected. | Lending a subscription to a teammate may breach Anthropic's/OpenAI's consumer terms; D3 accepts that risk. A sellable version later is API-key / business-plan only. Nothing here may make that hard. |
| D2 | **Phases 1, 2, 3** (pool, admin control, Codex). **No Antigravity.** | — |
| D3 | **Cost per ticket is the first slice** of phase 1. | Lucas sees a real number on a real ticket before pooling is built. |
| D4 | **No prompt or response bodies are stored.** Metadata plus tool *names* only. | "Why expensive" is answered by ticket, model, tools and cache ratio. |
| D5 | **Separate `ai-gateway/` service** in the monorepo (like `collab/`), shared Mongo; backend gets an `ai` module. | Heavy AI traffic never slows the board/docs API. |
| D6 | **New key kind "AI gateway"**, one key per machine. Minted by anyone with `ai.use`. The gateway refuses MCP keys. | Revoking an MCP key never breaks Claude Code; a read-only MCP key can never spend pool tokens. |
| D7 | **Every member connects their own account ("home account"); all requests go through the pool, home account first.** Admins can assign extra accounts to a member (e.g. a tester without a subscription). | Each member's traffic normally stays on their own subscription with its cache intact. |
| D8 | **Spare capacity is shared by default:** others may borrow an account while it is below **90 % of its 5-hour window and 90 % of its week**. The owner can use it to 100 %. **Only admins** change sharing and the thresholds, per account. | The pool gains capacity from uneven use; the owner keeps the top 10 %. |
| D9 | **The gateway is scaled to ≥ 2 replicas** at **`team-ai.linkadz.store`**. | All routing state lives in Mongo. |
| D10 | **A `productos` npm package on each machine.** If the gateway fails it **switches to direct Anthropic automatically**, so no one's session is interrupted, and **notifies admins on Lark**. | During direct mode the gateway cannot enforce budgets; the package still records usage (D-calls below). |
| D11 | **Whoever can read an issue sees its total AI cost.** Per-person breakdowns need `ai.read`. | — |
| D12 | **No budget by default.** An admin may set daily/weekly USD per member; it is a **hard stop**; member gets an inbox item at 80 %, admins a Lark message at 100 %. Adjustable any time. | A member can be stopped mid-task; that is the point of a budget. |
| D13 | **Members see only their own account(s)** (windows, resets, who is borrowing); other accounts only as counts. Admins (`ai.manage`) see everything. | Ready for a sellable version without rework. |
| D14 | **Request detail kept 90 days; daily totals (per user, issue, model) kept forever.** | Cost per ticket and monthly charts survive; per-request forensics only within 90 days. |
| D15 | **USD at list price**, labelled "Giá trị theo giá niêm yết, không phải số tiền đã trả". | — |
| D16 | **Per-workspace time zone**, D3 default **Asia/Ho_Chi_Minh**, **ISO week (Monday)**. | Budgets reset at local midnight. |
| D17 | **AI inside product-os screens** (write a ticket description, summarise a bug) comes **after phase 3**, through this gateway. | Not designed here. |

### Calls made by Claude, confirmed by Lucas as part of the shared understanding

- C1: the package ships in **phase P3**; P1–P2 use copy-paste configuration.
- C2: **direct mode is still metered**: the package's local relay reads usage from responses and uploads it when the
  gateway is back.
- C3: members **without** their own subscription cannot fall back to direct; they wait for the gateway.
- C4 (from the design review): `secretBox` is in **P1**; a branch with several refs attributes to the **first issue ref**,
  a roadmap-item ref is stored separately, cost is never split; roll-ups to parent, cycle and roadmap item are computed
  **at read time**.

## Goals

1. Claude Code works unchanged through the gateway (streaming, tools, thinking, prompt caching intact).
2. Home-account-first routing with borrowing from spare capacity, failover, quota awareness.
3. Every request metered (tokens, list-price USD, latency, cache ratio, tool names) and attributed to member, machine,
   session and, when known, issue / roadmap item, including requests made in direct mode.
4. Admin control from Settings and MCP: sharing and thresholds per account, assignments, budgets, model/provider access.
5. Visibility: AI cost on every issue; reports by user, model, day, cycle, roadmap item; optimisation view.
6. Phase 3: Codex accounts in the same model.
7. No single process failure stops the team.

## Non-goals

Antigravity, DeepSeek, custom endpoints; credit/top-ups/VietQR; Token Saver; desktop overlay; Discord bot; request
queueing; selling to other tenants (later, D1); AI inside product-os screens (D17); warm-ups; owner quota-request
emails; per-key narrowing.

## Anti-goals

- A prompt, response, file content or credential reaches Mongo, logs, alerts, MCP output, Lark or an error body.
- A tenant's request is served by another tenant's account; a member sees another member's account details or key.
- A member's own traffic leaves their home account while it still has quota (cache loss without need).
- Someone works in direct mode for days and nobody knows.
- The board/docs API slows down because the team is running Claude heavily.

## Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | Run TokenHub as-is next to product-os | Fast; but two logins/consoles, SQLite, no shared roles, no ticket link | Rejected (D5). Fallback if the project stalls. |
| B | Module inside the NestJS backend | One deploy; but streaming proxy fights Nest's body handling and shares the event loop with the board API | Rejected (anti-goal). |
| C | Separate `ai-gateway/` service + backend `ai` module + `productos` package | One more image and an npm package to release | **Chosen.** |

## Overview model

```
 D3 member's machine                              prod_tools (Swarm, linkadz-prod)
 ┌───────────────────────────────┐  Bearer pak_…  ┌──────────────────────────────┐ OAuth   ┌─────────────────┐
 │ Claude Code                   │                │ ai-gateway × 2+ replicas     │────────▶│ api.anthropic   │
 │  ANTHROPIC_BASE_URL=          │                │ team-ai.linkadz.store        │         │ chatgpt.com (P3)│
 │  http://127.0.0.1:<port>      │                │ auth · budget · pool · proxy │◀────────│                 │
 │        │                      │                │ meter · token refresh        │         └─────────────────┘
 │        ▼                      │                └──────────────┬───────────────┘                 ▲
 │ productos relay (package) ────┼── normal ─────▶               │                                 │
 │   gateway down? ──────────────┼── direct (own OAuth grant) ───┼─────────────────────────────────┘
 │   records usage, uploads later│                               ▼
 │ hook UserPromptSubmit ────────┼──▶ backend ┌──────────────────────────────────────────┐
 └───────────────────────────────┘     │      │ MongoDB: ai_accounts ai_sessions          │
                                       ▼      │ ai_requests(90d) ai_usage_daily(forever)  │
 Browser / Claude via MCP     ┌────────────────────────┐ ai_settings ai_member_limits      │
 ┌──────────────────────┐     │ backend (NestJS) ai    │ ai_devices ai_events + apikeys    │
 │ frontend             │────▶│ accounts, sharing,     │ users roles tenants issues        │
 │ Settings → AI, My AI │     │ limits, reports, MCP,  │◀──────────────────────────────────┘
 │ Issue → AI cost      │     │ sessions, pairing,     │
 │ AI usage page        │     │ offline usage, Lark    │
 └──────────────────────┘     └────────────────────────┘
```

| Concern | ai-gateway | backend `ai` | package |
|---|---|---|---|
| Authenticate a request (AI key only) | ✔ | mint/revoke keys, pairing | holds the key |
| Enforce budget and model/provider access | ✔ | edit | |
| Pool selection, failover, cooldowns, token refresh, quota reading | ✔ | | |
| Connect own account (OAuth), admin assignment, sharing, thresholds | | ✔ | opens the browser |
| Request log + daily totals | ✔ write | read, aggregate | uploads direct-mode usage |
| Session ↔ branch ↔ issue | read | ✔ resolve | hook sends |
| Direct-mode switch | | Lark notice | ✔ |
| Alerts | emits `ai_events` | delivers (Lark, inbox) | |
| MCP tools | | ✔ | |

## Keys and machines (D6)

- `apikeys` gains `purpose: 'mcp' | 'ai_gateway'` (existing keys = `mcp`) and, for `ai_gateway`, `deviceName`. New
  prefix `pak_` for AI keys, so a pasted key's kind is visible; hashing unchanged (`sha256`).
- Minting an AI key requires `ai.use` (not `apikey.manage`); a member sees and revokes their own AI keys under
  Settings → My AI; admins see all.
- The gateway accepts only `purpose: 'ai_gateway'`; MCP routes refuse `ai_gateway` keys.
- **Pairing (P3, package):** `npx productos connect` → `POST /v1/ai/devices/pair` returns a short code and a URL →
  the member confirms in the browser while signed in → the package polls and receives the key once. Code valid 10 min,
  one use. (TokenHub `/pair` device-code flow.)

## Accounts: home, assigned, borrowed (D7, D8)

`ai_accounts` gains `ownerUserId` (who connected it, null for admin-added shared accounts), `shareSpare` (default
`true`), `borrowCap5hPct` (default 90), `borrowCap7dPct` (default 90). Only `ai.manage` edits the last three.
`ai_member_limits.assignedAccountIds[]` lists extra accounts an admin gave a member.

- **Connect own account:** Settings → My AI → "Kết nối tài khoản Claude": OAuth PKCE, the member pastes the
  `CODE#STATE` (TokenHub connect flow). Requires `ai.use`. One home account per provider per member.
- **Selection order for a request from member M** (all filtered by: active, not cooling, not tried, provider allowed,
  model's bucket not exhausted):
  1. **Home:** M's own account, usable to **100 %** of both windows.
  2. **Assigned:** accounts an admin assigned to M, usable to the account's borrow caps (an admin can raise them).
  3. **Borrowed:** other members' accounts with `shareSpare = true` and **below both borrow caps**, plus admin-added
     shared accounts; ranked by the provider's strategy (`ordered` | `balanced` | `failover`, TokenHub semantics) with
     the weekly utilization as a tiebreak after the 5-hour one.
- **Stickiness:** key `userId:sessionId`, stored in `ai_sessions` (TTL 60 min sliding) with a 5 s process cache. A
  session bound to a borrowed account **returns home** at the next request once the home account is usable again
  (one cache miss, deliberately: home traffic is the default). Otherwise a healthy bound account is kept.
- A member with no usable account in tiers 1–3 gets 429 with `Retry-After` (earliest reset among their candidates) or
  503 if they have none at all.

## Request lifecycle (gateway)

1. **Auth:** `Authorization: Bearer` or `x-api-key` → `sha256` → `apikeys` with `purpose: 'ai_gateway'`, not revoked →
   user → role → permissions (cache 30 s) must include `ai.use`. Else 401 / 403 (Anthropic error format).
2. **Budget (D12):** today / this ISO week in the tenant time zone, from `ai_usage_daily` (cheap) against
   `ai_member_limits`. Over → 429 `rate_limit_error`: "Bạn đã dùng hết $20 ngân sách hôm nay, reset lúc 00:00".
3. **Access:** strip `cc/` / `cx/` prefix; model family and provider allowed, else 400.
4. **Select** (above). 5. **Send:** client bytes untouched for Anthropic (OAuth bearer + `anthropic-beta:
   oauth-2025-04-20` merged); translated for Codex (P3). 6. **Settle** (truth table). 7. **Stream** while observing SSE
   usage and `tool_use` names. 8. **Record:** `ai_requests` row + `$inc` upsert into `ai_usage_daily`; quota from
   headers into the account.

### Settle truth table (TokenHub `settle()` plus fixes)

| Upstream | Condition | Account | Request |
|---|---|---|---|
| 429 | quota/retry headers | cooldown until retry-after → reset → +60 s | failover |
| 429 | no headers | untouched | pass through |
| 401 | after one forced refresh + retry | `needs_reauth`, alert owner + admins | failover |
| 402 | body `permission_error` | untouched | failover |
| 403 | suspended/disabled/banned/revoked, or auth/permission error type | `suspended`, alert | failover |
| 500/502/503/529, network error, timeout before first byte | — | cooldown 30 s | failover |
| 400, other | — | untouched | pass through |
| 200 | — | record 5h/7d utilization | stream |

Attempts continue until no candidate is left or 20 s have passed before the first byte. Nothing fails over after the
first byte.

## Token manager and quota

As TokenHub: single-flight per process; Mongo lease on the account (`findOneAndUpdate` on `lockOwner`/`lockExpiresAt`,
30 s), losers poll `tokenVersion` (250 ms, max 10 s), CAS on store, 4xx from the token endpoint → `needs_reauth`.
Utilization from every response's `anthropic-ratelimit-unified-*` headers; OAuth usage endpoint every 180 s
(concurrency 3, 60 s backoff on 429, never a paid probe). Quota alert to admins at the tenant threshold (default 80 %)
once per window reset. Everything is in Mongo, so any replica may serve any request (D9).

## The `productos` package (P3; D10, C1–C3)

Node CLI on npm (name to confirm availability; fallback `@d3/productos`). Commands:

- `connect [workspace]`: pairing → stores the AI key in the OS keychain; offers to connect the member's own Claude
  account (opens Settings → My AI) and, if they have one, a **separate local OAuth grant used only for direct mode**;
  writes Claude Code settings: `ANTHROPIC_BASE_URL=http://127.0.0.1:<port>`, `ANTHROPIC_AUTH_TOKEN=<AI key>`, and the
  `UserPromptSubmit` hook.
- `relay` (started on demand by a `claude` wrapper or as a login item): local HTTP relay. **Pool mode:** forwards to
  `team-ai.linkadz.store` byte for byte. **Direct mode:** entered after 2 consecutive connection failures/5xx from the
  gateway within 30 s (or `/healthz` failing); forwards to `api.anthropic.com` with the local grant; probes the gateway
  every 30 s and returns to pool mode on two healthy probes. Each switch → `POST /v1/ai/events/direct-mode` (queued
  locally if the backend is unreachable). Members without a local grant get a clear error instead (C3).
- Direct-mode usage: the relay parses usage and tool names from the stream (same parser as the gateway), writes
  metadata rows to a local file, and uploads them to `POST /v1/ai/usage/offline` when back; the backend writes them as
  `ai_requests` with `channel: 'direct'` and adds them to the daily totals.
- `ai status` (pool/direct, gateway health), `ai usage` (own spend today/week, budget), `ai pool` / `ai direct`
  (manual override).

Lark message (admins, `requires: ['ai.manage']`): "Minh chuyển sang đi thẳng lúc 14:02 (gateway không phản hồi) ·
quay lại pool lúc 14:31 · 38 request gửi bù."

**Verify first in P3:** a second, separate Claude OAuth grant on the member's machine coexists with the gateway's grant on the
same account (each refresh token independent). If not, direct mode uses Claude Code's own login by switching the
settings back for the duration (documented fallback).

## Attribution: session → branch → issue

The hook posts `{session_id, cwd, branch}` to `POST /v1/ai/sessions` with the AI key. The backend resolves
`parseRefs(branch)`: first **issue** ref → `issueId`, a roadmap-item ref → `roadmapItemId`; upserts `ai_sessions`
(`cwdName` = last path segment only). Requests copy the session's current `issueId`/`roadmapItemId` at write time.
No ref → unattributed (still per user/model/day). Roll-ups to parent issue, epic, cycle, roadmap item happen at read
time from current links.

**Verify first in P1:** the hook's `session_id` equals the session uuid in the request's `metadata.user_id`. Fallbacks:
a per-session header via `ANTHROPIC_CUSTOM_HEADERS` written by the hook, or attribution by user + time window.

## Metering, pricing, encryption

- Port TokenHub `pricing.ts` (list price, cache read/write, unknown model at the dearest entry) and `usage.ts` (SSE and
  JSON collectors). OpenAI table in P3. `count_tokens` unbilled.
- `secretBox`: AES-256-GCM, envelope `v1:<iv>:<tag>:<ct>`, key `SECRETS_ENCRYPTION_KEY` (32 bytes base64) in backend and
  gateway env; written in `backend/src/shared/utils/secret-box.ts`, copied to the gateway via the
  `collab/scripts/sync-shared.ts` pattern with `--check`. Startup refuses to run without the key. Runbook names where
  the key is backed up. GitHub/storage secrets: separate ticket.

## Data model (Mongo; every document has `tenantId`, every query filters by it)

- **`ai_accounts`**: `provider` (`anthropic`|`codex`), `kind` (`oauth`|`api_key`), `label`, `ownerUserId|null`,
  `status` (`active`|`paused`|`needs_reauth`|`suspended`), `statusReason`, `order`, `shareSpare`, `borrowCap5hPct`,
  `borrowCap7dPct`, `accessTokenEnc`, `refreshTokenEnc`, `accessTokenExpiresAt`, `tokenVersion`, `lockOwner`,
  `lockExpiresAt`, `cooldownUntil`, `quota5h {utilization, resetAt, at}`, `quota7d {…}`, `chatgptAccountId|null`,
  `createdBy`, timestamps. Unique `{tenantId, ownerUserId, provider}` when `ownerUserId` set.
- **`ai_settings`** (per tenant): `timeZone` (default `Asia/Ho_Chi_Minh`), per provider `{strategy, enabled}`,
  `quotaAlertPct` (80), `defaultBorrowCap5hPct`/`7dPct` (90), `routingRules` (P3).
- **`ai_member_limits`**: `userId`, `dailyUsd|null`, `weeklyUsd|null` (null = none, D12), `modelFamilies[]|null`,
  `providers[]|null`, `assignedAccountIds[]`.
- **`ai_devices`**: pairing codes (`codeHash`, `expiresAt` TTL, `confirmedBy`, `keyId`).
- **`ai_sessions`**: `userId`, `sessionId`, `accountId|null`, `bindExpiresAt` (TTL), `branch`, `cwdName`, `issueId`,
  `issueRef`, `roadmapItemId`, `updatedAt`.
- **`ai_requests`** (TTL **90 days**, D14): `at`, `userId`, `keyId`, `deviceName`, `channel` (`pool`|`direct`),
  `sessionId`, `issueId`, `roadmapItemId`, `accountId|null`, `accountTier` (`home`|`assigned`|`borrowed`), `provider`,
  `model`, `status`, `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `costUsd`, `latencyMs`,
  `ttfbMs`, `stream`, `attempts`, `toolNames[]`, `kind` (`main`|`subagent`|`classifier`|`count_tokens`), `error|null`
  (type + short message only). Indexes `{tenantId, at}`, `{tenantId, issueId, at}`, `{tenantId, userId, at}`.
- **`ai_usage_daily`** (kept forever, D14): key `{tenantId, day (tenant TZ), userId, issueId|null,
  roadmapItemId|null, provider, model, channel, accountTier}`, counters `requests, inputTokens, outputTokens,
  cacheReadTokens, cacheWriteTokens, costUsd`. Written with `$inc` upsert per request; budgets and all reports beyond 90
  days read from here.
- **`ai_events`**: outbox for alerts, `dedupKey` unique with TTL = cooldown.

## Permissions

| Permission | Meaning | admin | product | developer | tester | guest |
|---|---|---|---|---|---|---|
| `ai.use` | own AI keys, connect own account, use the gateway, see own usage and own accounts | ✔ | ✔ | ✔ | ✔ | |
| `ai.read` | workspace AI reports with per-person breakdowns | ✔ | ✔ | | | |
| `ai.manage` | all accounts, sharing, borrow caps, assignments, budgets, access | ✔ | | | | |

An issue's total AI cost is shown to anyone with read access to that issue (D11). Added to `Permission` and
`DEFAULT_ROLES`; the existing add-only `backfill-default-roles --apply` tops system roles up.

## Surfaces

**Gateway** `team-ai.linkadz.store`: `POST /v1/messages`, `POST /v1/messages/count_tokens`, `GET /v1/models`,
`GET /healthz`. Everything else 404 in Anthropic format.

**Backend** `/v1/ai/*`: `devices/pair` (+ confirm, poll); `keys` (own AI keys); `me` (own usage, budget, accounts with
windows and current borrowers); `me/accounts/oauth/{start,finish}`; `accounts` (admin list/edit/pause/resume/
clear-cooldown/refresh-usage/share/caps/order, admin-added shared accounts); `members/:userId/limits`; `settings`;
`usage?groupBy=issue|user|model|day|roadmapItem|cycle&from&to` (`ai.read`); `sessions` (hook, AI key);
`usage/offline` (package, AI key); `events/direct-mode` (package, AI key); `GET /v1/issues/:id/ai-cost` (issue read).

**MCP tools (phase 2):** `ai_pool_status` (counts for `ai.read`, per-account detail for `ai.manage`),
`ai_usage_report` (`ai.read`), `ai_issue_cost` (issue read), `ai_set_member_limits`, `ai_set_account_sharing`,
`ai_pause_account`, `ai_resume_account` (`ai.manage`, key scope ≥ read-write). Never returns a credential; never adds
an account.

**Frontend** (existing `src/components/ui/`, i18n en + ko, responsive):
- Settings → **My AI** (every `ai.use` member): own account(s) with 5h/7d bars, resets, who is borrowing now; connect /
  re-authorize; own machines and AI keys; own spend and budget.
- Settings → **AI accounts** (`ai.manage`): every account, owner, status, windows, sharing toggle, borrow caps, order,
  strategy per provider, admin-added shared accounts.
- Settings → **AI members** (`ai.manage`): budgets, model families, providers, assigned accounts.
- Issue detail: **AI cost** block (total USD, tokens, sessions, people count, by model; the list-price note).
- **AI usage** page (phase 2, `ai.read`): by day/user/model/issue/cycle/roadmap item, cache ratio, top tools,
  unattributed share, direct-mode share.

**Notifications** (`INotifier`, new `WebhookEvent`s, Lark): `ai_account_unhealthy` (owner inbox + admins),
`ai_quota_threshold` (admins), `ai_budget_reached` (member inbox at 80 %, admins at 100 %), `ai_direct_mode` (admins).

## Phases (five, agreed 2026-12-09) and what Lucas sees at each stop

All five phases are built on one branch, `feat/ai-gateway` (Lucas, 2026-12-09); each phase stops for Lucas to see the result before the next starts on the same branch.

| Phase | Scope | Lucas sees | Stop |
|---|---|---|---|
| **P1** (~1 wk) | Gateway skeleton (1 replica), AI key kind, `secretBox`, Lucas's own Anthropic account added by script, pass-through, metering, `ai_requests` + `ai_usage_daily`, hook (copy-paste) + `POST /v1/ai/sessions`, issue AI-cost block. Verify the session-id hypothesis first. AI-key minting temporarily gated on `apikey.manage`. | His own Claude Code through `team-ai…`; "AI cost: $x" on a real ENG ticket. | **Yes** |
| **P2** (~2 wk) | `ai.*` permissions; My AI page with self-connect; home/assigned/borrowed pool with stickiness in Mongo and return-home; settle fixes; token lease; quota reading; ≥ 2 replicas; AI accounts page (sharing, caps, order, pause, assignment, admin-only "simulate exhausted"). Pilot with 2–3 members. | Two members on their own accounts; one forced exhausted borrowing the other's spare and returning home; one replica killed without interrupting anyone. | Yes |
| **P3** (~1.5 wk) | **`productos` package** in `packages/productos-cli/` (macOS + Linux): pairing, keychain, Claude Code settings + hook, relay with direct mode, offline usage upload, Lark notice. Verify the second-OAuth-grant hypothesis first. | `npx productos connect` on a fresh machine; gateway stopped and Claude Code carrying on directly, Lark message, usage backfilled into the ticket cost. | Yes |
| **P4** (~1.5 wk) | Budgets enforced with 80/100 % notices; AI members page; AI usage page; MCP tools; alert dedup; read-time roll-ups. | A member stopped at budget with a clear message; spend by issue/cycle; "pause river-2" via Claude. | Yes |
| **P5** (~2 wk) | Codex: own-account OAuth (callback-URL paste), `openai-responses.ts` translation, `cx/` prefix, routing rules, OpenAI pricing. Direct mode stays Anthropic-only. | `cx/…` answering in Claude Code; Codex in the same reports. | Yes |

Estimates are Claude's, one builder, tests included, review not included. Total about 8 weeks. Plan per phase (2026-12-09 artifacts): P1 https://claude.ai/artifact/KeWYNMQPTSDvhDnYPUzvDB · P2 https://claude.ai/artifact/9VuA9F5fskxM3Q6wHnLgkp · P3 https://claude.ai/artifact/6MeULDwf42izbo1eZQC5zW · P4 https://claude.ai/artifact/CqsyFB5RsUR8uhEEEz6xJ3 · P5 https://claude.ai/artifact/Tv8TVc5mUA6ifiHAFGv8MJ

## Deployment

- Service `productos-ai` in `linkadz-devops/production/docker-compose.internal-tools.stack.yml`, image
  `tools:product-hub-ai-gateway` (new `build-and-push.sh` target), **replicas 2** (1 in P1), Traefik host
  `team-ai.linkadz.store`, no buffering, timeouts ≥ 15 min, `update_config.order: start-first`, graceful drain up to
  10 min on SIGTERM, healthcheck `GET /healthz` (Mongo ping). Devops change on a separate branch; Lucas commits.
- Known limit: the Swarm is one EC2 host; replicas cover process crashes and deploys, the package's direct mode covers
  host or Mongo outages.
- Prerequisites: roles release (PR #25) deployed to prod; `migrate:default-roles:apply` so TNG Group and E2E Login have
  roles.

## Testing

- Unit: tier order (home 100 %, assigned, borrowed under caps), return-home rule, strategies and weekly tiebreak,
  settle table row by row, lease, budget windows across midnight and Monday in `Asia/Ho_Chi_Minh`, pricing, SSE usage
  and tool-name parsing, `secretBox` round trip and tamper rejection, `ai_usage_daily` `$inc` idempotency per request id.
- Integration: gateway against a fake upstream (pass-through bytes, failover sequences, 529, client abort), two gateway
  replicas sharing one Mongo (one refresh, consistent stickiness), cross-tenant on every endpoint, MCP key refused at
  the gateway and AI key refused at MCP.
- Package: relay switching on simulated gateway failure and return, offline usage upload exactly once, queued Lark event.
- Manual exits per phase as in the table.

## Risks

| Risk | Mitigation |
|---|---|
| Consumer-terms breach when borrowing (accepted, D1) | Home-first keeps most traffic on the owner's account; borrow caps; admin can turn sharing off per account; sellable version API-key only. |
| Session-id hypothesis false | Verified first in P1; two fallbacks. |
| Separate local OAuth grant not allowed alongside the gateway's | Verified first in P3; fallback documented. |
| Direct mode used to dodge budgets | Usage still recorded and uploaded; every switch notified on Lark; manual `ai direct` is also notified. |
| Undocumented Anthropic headers / OAuth / body shape change | One parsing module each; unknown quota → usable, ranked 0 %. |
| `SECRETS_ENCRYPTION_KEY` lost | Runbook, backup location, refuse to start without it. |
| Gateway, backend and package drift on shared contracts | This document is the schema; shared code by sync + `--check`; package checks gateway protocol version on connect. |
| MIT licence | Ported files keep TokenHub's notice; `ai-gateway/THIRD_PARTY_NOTICES`. |

## Left to the builder

Gateway libraries (Hono + `mongodb` driver recommended, as `collab/`), file layout, npm package name if `productos` is
taken, relay port selection, UI composition within existing patterns, test names, pricing values (copy TokenHub's,
check dates).

## Open questions

None blocking P1.
