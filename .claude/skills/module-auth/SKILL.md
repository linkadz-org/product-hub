---
name: module-auth
description: Use when working on Auth — JWT login/register/me at backend/src/{presentation,application}/auth (global JwtAuthGuard + PermissionGuard) and frontend/src/lib/auth.tsx. Related to module-tenants, module-users, module-teams.
---

# Module: Auth

**Apps/paths:** `backend/src/presentation/auth`, `backend/src/application/auth`, `backend/libs/core/{decorators,presentation/guards,interfaces}`, `frontend/src/features/auth`, `frontend/src/lib/auth.tsx`

## Purpose
Email/password authentication that doubles as workspace bootstrap: `register` creates a brand-new tenant (workspace) plus its first `admin` user in one call, `login` authenticates against an existing tenant, and both return a signed JWT the SPA stores and replays. There is no separate `infrastructure/auth` layer — persistence is delegated to the existing users/tenants repositories.

## Where it lives
- Backend: `presentation/auth/auth.controller.ts` (routes) → `application/auth/use-cases/{register,login,get-me}.use-case.ts` → `IUserRepository`/`ITenantRepository`. JWT signing config in `application/auth/constants.ts` (`JWT_SECRET`, `JWT_EXPIRES_IN` env, defaults `dev-secret-change-me` / `7d`). Passport strategy in `application/auth/services/jwt.strategy.ts`. Cross-cutting guards/decorators live in `backend/libs/core` (shared lib, not this module's own folder): `presentation/guards/jwt-auth.guard.ts`, `presentation/guards/permission.guard.ts`, `decorators/{public,requires,requires-any,authenticated-only,auth-user}.decorator.ts`, `interfaces/{role.enum,permission.enum,permission-resolver,jwt-payload}.ts`.
- Frontend: `features/auth/{LoginPage,RegisterPage}.tsx` (forms) drive `lib/auth.tsx`'s `AuthProvider`/`useAuth()`, which calls `/auth/login`, `/auth/register`, `/auth/me` and derives role gates (`isAdmin`, `canWrite`, `canEditDelivery`, `canManageDelivery`, `canAccessIntegrations`) used app-wide instead of components re-checking `user.role`. The `AuthState` interface is **exported** so consumers can type a narrowed slice of it (`AdminSettingsPage`'s `visible: (auth: Pick<AuthState, …>) => boolean` tab predicate).

## Data model & key fields
No auth-owned collection. `JwtPayload` (`backend/libs/core/interfaces/jwt-payload.interface.ts`): `userId, tenantId, email, name, role` — this is exactly what's signed into the token and exactly what's attached to `request.user`. `Role` enum (`core/interfaces/role.enum.ts`): `admin | tester | guest | product | developer`, shared as the single source of truth by the users domain.

## API surface
- `POST /v1/register` — `@Public()`. `RegisterDto {tenantName, name, email, password(min 6)}` → creates `TenantEntity`, seeds its default teams (`EnsureDefaultTeamsUseCase`), creates the first user as `Role.ADMIN`, returns `AuthResponseDto {token, user}`.
- `POST /v1/login` — `@Public()`. `LoginDto {email, password}` → same invalid-credentials message for unknown email and wrong password (anti-enumeration); fails distinctly if `tenant.isSuspended`. Returns `{token, user}`.
- `GET /v1/me` — requires bearer token; returns `UserResponseDto` for `auth.userId`.

## Relationships to other modules
- [[module-tenants]] — `register` creates the `TenantEntity`; `login` and `JwtStrategy` both re-check `tenant.isSuspended` (login rejects outright, the strategy enforces it mid-session, see Gotchas).
- [[module-users]] — auth use-cases read/write through `IUserRepository`; `Role` on the user entity comes from this module's enum; `GetMeUseCase` + `UserMapper` back `GET /me`.
- [[module-teams]] — registration calls `EnsureDefaultTeamsUseCase` so a new workspace never starts with zero teams.
- Every other protected controller — `JwtAuthGuard` and `PermissionGuard` are registered as global `APP_GUARD`s in `backend/src/app.module.ts`, so all routes are locked down by default. Every route must declare its access: `@Public()` opts out of auth entirely, `@Requires(...)` demands **all** of the listed `Permission`s (AND), `@RequiresAny(...)` admits a caller holding **at least one** of them (OR), and `@AuthenticatedOnly()` asks only for a signed-in user. A route that declares none of the four is **denied by default** (`ROUTE_UNDECLARED`) — there is no "open to any authenticated user" fallback. `@AuthUser()` reads `JwtPayload` off `request.user` (this is how every other module gets `tenantId`/`role`).
- [[module-collab]] — the Hocuspocus WebSocket server verifies the same access token via `jwt.verify(token, env.jwtSecret)` (`collab/src/auth.ts`), so `collab`'s `JWT_SECRET` must stay byte-identical to this module's (`collab/src/env.ts`); it also mirrors `Role` and the write-role set against this module's `Role` enum and the API's `@Requires(Permission.DOC_WRITE)` guard on the doc-page `PATCH` route, so the two must be kept in sync by hand.

## Gotchas & conventions
- Global guard order matters: `JwtAuthGuard` runs first (populates `request.user` or short-circuits on `@Public()`), then `PermissionGuard`, which decides in order — `@Public()` → allow; `@Requires`/`@RequiresAny` → resolve the caller's permissions via `IPermissionResolver`; else `@AuthenticatedOnly()` → any signed-in user; else **deny**. Missing metadata is a denial, not a pass: an undeclared route is a wiring bug, and the 403 says so with the `ROUTE_UNDECLARED` code.
- A declaration gap is caught at boot, not in a support ticket: `assertRouteAccessDeclared` (`src/shared/bootstrap/assert-route-access.ts`) scans every route at startup and logs `[RouteAccess] N of 199 route(s) declare no access control`. Outside production a non-zero `N` **throws** and the process never listens; in production it only logs, because refusing to boot would turn one unreachable route into a total outage. "Production" there means either `NODE_ENV=prod` or `NODE_ENV=production` (`isProductionNodeEnv`, `libs/shared/utils/dotenv.ts`).
- Suspension is enforced twice for different reasons: `LoginUseCase` blocks a suspended tenant from getting a new token; `JwtStrategy.isSuspended` re-checks on every request (30s in-memory memo per tenant) because tokens live 7 days — a workspace suspended mid-session is cut off within ~30s, not instantly. A tenant that no longer exists is treated as not-suspended (deletion is a separate concern).
- `AuthResponseDto`/`UserResponseDto` are flat per CLAUDE.md convention — no nested DTO wrapping.
- Frontend never reads `user.role` directly in feature code — it consumes the derived booleans off `useAuth()`, which mirror the backend's permission matrix and must be kept in sync with it by hand (no shared source between the BE `@Requires` declarations and this FE mirror). The full set, with the roles each resolves to (`lib/auth.tsx`):
  - `isAdmin` = `admin` — people, settings, deleting Roadmaps/OKRs
  - `canWrite` = `admin | tester | product`
  - `canEditDelivery` = `canWrite || developer`
  - `canManageDelivery` = `admin | product` — archive/delete/share projects, delete bugs, assign work
  - `canAccessIntegrations` = `canManageDelivery || developer` — Settings → API keys / MCP
- `canAccessIntegrations` is the one gate that **widens** access to an otherwise admin-only page, so it has a matching nav concept: `NavItem.integrationsAlso` / `NavArea.integrationsAlso` (`layouts/sidebar/menuConfig.ts`, `classicMenuConfig.ts`). `adminOnly` alone would hide the Settings row from Product/Developer even though `AdminSettingsPage` shows them the API-keys and MCP tabs; `integrationsAlso` re-admits them while People and Design patterns stay `adminOnly`. Both sidebars and `ProfileMenu` filter with the same `!item.adminOnly || isAdmin || (item.integrationsAlso && canAccessIntegrations)` expression — change one and change all three. `Sidebar.tsx` additionally retargets the `more` area's landing path to `/admin/settings` for a non-admin who has it.
- Errors from the API arrive as `ApiError` (`lib/api.ts`), an `Error` subclass that also carries the backend's stable `code` alongside `message`. Every existing `e.message` call site still works; only the handful of places that want a translated string branch on `code`, and they must fall back to `message` for codes they don't know.
- Session hydration on load is a `GET /auth/me` call gated by a stored token (`lib/api`'s `setToken`); a failed call clears the token rather than erroring the app.

## Related skills
[[module-tenants]] [[module-users]] [[module-teams]] [[module-collab]] [[module-admin]] [[module-api-keys]] [[module-mcp]]
