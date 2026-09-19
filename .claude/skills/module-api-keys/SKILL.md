---
name: module-api-keys
description: Use when working on API Keys — per-user, per-tenant programmatic access tokens with a scope (read-only | read-write | read-write-delete), generate/list/revoke plus `x-api-key` header auth via ApiKeyGuard, at backend/src/{presentation,application,infrastructure}/api-keys, surfaced in Settings → API Keys and Settings → MCP. Related to module-mcp, module-public, module-admin.
---

# Module: API Keys

**Apps/paths:** `backend/src/presentation/api-keys`, `backend/src/application/api-keys`, `backend/src/infrastructure/api-keys`, `frontend/src/features/api-keys` (+ UI in `frontend/src/features/admin/AdminSettingsPage.tsx`'s `ApiKeysSection` and `frontend/src/features/admin/McpSection.tsx`)

## Purpose
Lets a member mint a secret token (`phk_...`) that lets an external client — chiefly an AI assistant over MCP, or a public API caller — authenticate as a real user of the tenant without a JWT session. The plaintext is shown exactly once, at creation; only its SHA-256 hash is ever stored. Revoking deletes the key outright.

A key is **per person, not per workspace**: ADMIN, PRODUCT and DEVELOPER can each generate their own, and every key carries an `ApiKeyScope` ceiling (`read-only` default | `read-write` | `read-write-delete`) that [[module-mcp]] checks on every write.

## Where it lives
- Backend: `ApiKeysController` (`/api-keys`, CRUD open to ADMIN/PRODUCT/DEVELOPER) + `ApiKeyGuard` (`x-api-key` header auth, used by other modules) in `presentation/api-keys`; use-cases `GenerateApiKeyUseCase`/`GetApiKeysUseCase`/`RevokeApiKeyUseCase`/`AuthenticateApiKeyUseCase` in `application/api-keys/use-cases/api-key.use-cases.ts`; `ApiKeyEntity`/`ApiKeyProps` domain + `ApiKeyScope`/`API_KEY_SCOPES` in `domain/api-key.enums.ts`; `IApiKeyRepository` port + Mongoose `ApiKeyRepository` in infrastructure; `ApiKeySchema` (collection `ApiKey`, via `InjectModel('ApiKey')`).
- Frontend: `frontend/src/features/api-keys/api.ts` — `useApiKeys`, `useGenerateApiKey`, `useRevokeApiKey` (React Query, key `['api-keys']`). There are two UI surfaces, both tabs inside `AdminSettingsPage.tsx`: `ApiKeysSection` (Settings → API Keys) is the actual key-management page — name+generate, a list with prefix/last-used/revoke, and a one-time reveal dialog — plus a reference cURL snippet for the public test-case update endpoint; `frontend/src/features/admin/McpSection.tsx` (Settings → MCP) has its own, separate generate-only flow (only calls `useGenerateApiKey`, not `useApiKeys`/`useRevokeApiKey`): step 1 names+generates a key (with a scope `Select` from `API_KEY_SCOPES`), step 2 builds the connection snippet for the chosen client — `claude mcp add --transport http … --header "x-api-key: <key>"` for Claude Code, or an `mcpServers` JSON block with `serverUrl` + `headers` for Antigravity — and its own one-time reveal dialog shows the plaintext.

## Data model & key fields
`ApiKeyDoc` (Mongo collection `ApiKey`, `_id` = uuid, `timestamps: { createdAt: true, updatedAt: false }`):
- `tenantId` (indexed), `name`, `keyHash` (SHA-256, unique+indexed), `prefix` (masked display, first 12 chars of the plaintext e.g. `phk_ab12cd34…`), `createdBy` (user id — **the owner, and what the RBAC filters on**), `scope` (`ApiKeyScope`), `lastUsedAt` (nullable, set on each successful auth), `createdAt`.
- `ApiKeyScope`: `READ_ONLY = 'read-only'` (default for new keys) | `READ_WRITE = 'read-write'` | `READ_WRITE_DELETE = 'read-write-delete'`. Keys stored before the field existed carry no scope and are grandfathered to `read-write-delete` in the repository's `toDomain`, so old integrations keep working.
Plaintext format: `phk_` + 24 random bytes hex (`generateApiKey()` in `@module-shared/utils/api-key.util`). Never persisted — only `hashApiKey()` output is stored.

## API surface
All under `/v1/api-keys`, `@Roles(Role.ADMIN, Role.PRODUCT, Role.DEVELOPER)`, tenant-scoped from JWT:
- `GET /api-keys` — list masked keys (`ApiKeyResponseDto[]`: id, name, prefix, scope, lastUsedAt, createdAt — no secret, and **no `createdBy`**). **ADMIN gets every key in the tenant; PRODUCT and DEVELOPER get only the keys they created** — `GetApiKeysUseCase` takes `{ tenantId, userId, role }` and filters `k.createdBy === userId` for non-admins. A key list is a list of credentials, so no non-admin can enumerate another person's.
- `POST /api-keys` — body `CreateApiKeyDto { name, scope? }` (`scope` defaults to `ApiKeyScope.READ_ONLY`); returns `CreatedApiKeyResponseDto` = masked fields + `key` (plaintext, once). Any of the three roles can create one; it is owned by the creator (`createdBy = auth.userId`).
- `DELETE /api-keys/:id` — revoke (hard delete). `RevokeApiKeyUseCase` takes `{ id, tenantId, userId, role }`: ADMIN can revoke any key in the tenant, everyone else only their own. A cross-tenant id **and** someone else's key both fail with the same `'API key not found'` (mapped to `EntityNotFoundException`), deliberately — "forbidden" would let a non-admin probe which key ids exist.
- Covered by `application/api-keys/use-cases/api-key.use-cases.spec.ts` (admin sees all / non-admin sees own; non-admin revoking another's key is refused).

`ApiKeyGuard` (not a controller route) reads `x-api-key`, calls `AuthenticateApiKeyUseCase`, and on success attaches `req.apiAuth: { tenantId, name, keyId, userId, scope }` — `userId` is the key's `createdBy`, so a write made through the key is attributed to the real person who generated it, not a nameless robot, and `scope` is the ceiling [[module-mcp]]'s `assertCanWrite`/`assertCanDelete` enforce.

## Relationships to other modules
- [[module-mcp]] — `mcp.controller.ts` and `mcp-http.controller.ts` both `@UseGuards(ApiKeyGuard)` on every request (including session-bearing ones) and read `req.apiAuth` for `tenantId`/`userId`/`keyId`/`scope` to attribute MCP-created entities, gate writes (`mcp-scope.ts`) and log history events. `McpUploadsController`'s ticket-redeem route is the one MCP route with **no** `ApiKeyGuard` — it authenticates by a signed ticket instead. `GET /v1/mcp/events` uses the same admin-sees-all / others-see-own scoping as `GET /api-keys`, keyed on the event's `userId`.
- [[module-public]] — `public-testcases.controller.ts` also guards with `ApiKeyGuard` and destructures `req.apiAuth` for `tenantId`/`name`.
- [[module-admin]] — surfaced as two tabs inside `AdminSettingsPage.tsx`, both gated by `visible: (a) => a.canAccessIntegrations` (`useAuth`: `canManageDelivery || DEVELOPER`, i.e. ADMIN/PRODUCT/DEVELOPER — **not** `isAdmin`): the "API Keys" tab (`ApiKeysSection`) for full key management, and the "MCP" tab (`McpSection`) for generating a key as part of MCP setup.

## Gotchas & conventions
- `ApiKeysPresentationModule` does not export `ApiKeyGuard` — it only exports `useCases` transitively via `ApplicationApiKeysModule`. Every consuming module (`McpPresentationModule`, `PublicPresentationModule`) must import `ApplicationApiKeysModule` itself (for `AuthenticateApiKeyUseCase`) and list `ApiKeyGuard` in its own `providers` array before it can `@UseGuards(ApiKeyGuard)`.
- Repository `save()` is an upsert (`findByIdAndUpdate` with `upsert: true`), used both to create and to persist `markUsed()` timestamp bumps on every authenticate call.
- Revoke checks tenant ownership manually in the use-case (`key.tenantId !== tenantId`) rather than scoping the Mongo query — a cross-tenant `:id` fails closed with "API key not found".
- **Ownership is enforced in the use-case, not the guard.** `@Roles(ADMIN, PRODUCT, DEVELOPER)` only gets you through the door; `GetApiKeysUseCase` and `RevokeApiKeyUseCase` both take `{ userId, role }` and do the `createdBy` filtering themselves. Adding a new route or a new caller means passing those two through — forget them and every key in the tenant leaks to every member.
- **`ApiKeyResponseDto` intentionally has no `createdBy`.** The list is already filtered server-side, so the frontend never needs the owner id and can't be tricked into rendering another person's.
- **New keys default to `read-only`.** `GenerateApiKeyUseCase` applies `dto.scope ?? ApiKeyScope.READ_ONLY`, and `McpSection` seeds its scope `Select` with `ApiKeyScope.READ_ONLY` too. A user reporting "MCP can't create anything" almost always minted a read-only key.
- `McpSection`'s key-name field prefills with `user?.name` (from `useAuth()`) rather than a generic default, because keys are now per person.
- The frontend never stores/refetches the plaintext: `CreatedApiKeyDto` only exists transiently in each section's own local `created` state (`ApiKeysSection` and `McpSection` each keep and clear their own) for the one-time reveal dialog; the list view always uses the masked `prefix`.

## Related skills
[[module-mcp]] [[module-public]] [[module-admin]] [[module-auth]] [[module-storage]]
