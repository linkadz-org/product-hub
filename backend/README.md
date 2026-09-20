# product-hub · Backend

NestJS 11 + TypeORM (PostgreSQL) API, built with a clean/hexagonal **DDD** architecture
(rich domain aggregates → repository ports → adapters → thin controllers). Multi-tenant
(`tenantId` from JWT) with `admin | tester | guest` roles.

See the architecture rationale in `../docs/02-architecture.md` and the plan in
`~/.claude/plans/adaptive-leaping-dusk.md`.

## Layers

| Layer | Path | Holds |
|---|---|---|
| Framework primitives | `libs/core`, `libs/shared` | `Entity`/`AggregateRoot`/`ValueObject`, `Result`, `Guard`, `BaseRepository`, filters, interceptors, guards |
| Application | `src/application/<feature>` | domain aggregate, repository **port** (abstract), use-cases (`Result<T>`), DTOs, mappers |
| Infrastructure | `src/infrastructure/<feature>` | TypeORM ORM entity, repository **adapter**, module binding port→adapter |
| Presentation | `src/presentation/<feature>` | thin controller + module, mounted via router at a path prefix |

## Getting started

```bash
# 1. Start PostgreSQL
docker compose up -d db

# 2. Install deps
yarn        # or npm install

# 3. Configure env
cp .env.example .env

# 4. Run (schema auto-syncs in dev)
yarn start:dev
```

- API: `http://localhost:3000/v1`
- Swagger: `http://localhost:3000/swagger`

## Smoke test

```bash
curl -X POST http://localhost:3000/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"tenantName":"Acme","name":"Aaron","email":"aaron@acme.co","password":"secret123"}'

curl -X POST http://localhost:3000/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"aaron@acme.co","password":"secret123"}'
# → { token }, then send: Authorization: Bearer <token>
```

## Upgrading to per-tenant roles

Tenants created before the custom-roles feature landed have no `roles`
collection document. Deploying the permission-checking code without seeding
those tenants first locks every one of their users out of every
permission-gated route (roughly 145 of 199).

1. **Run the dry run first and confirm the target database:**
   ```bash
   npm run migrate:default-roles
   ```
   Check the printed `Mongo:` line matches the database you intend to
   change before reading anything else. `Tenants scanned: 0` means the
   target is wrong, not that the work is done — a healthy workspace always
   has at least one tenant.
2. **Run the backfill against production before deploying this code:**
   ```bash
   npm run migrate:default-roles:apply
   ```
   The script only writes a `roles` collection the old code never reads, so
   it is forward-compatible — running it ahead of the release removes the
   lockout window entirely.
3. **After deploying, check the boot log:** `[RoleSeed]` must report zero
   tenants without roles, and `[RouteAccess]` must report `0 of N`.
4. **A tenant backfilled after the deploy** stays denied for up to
   `PERMISSION_CACHE_TTL_MS` (30s) more per running instance, because
   permission-cache invalidation (`PermissionResolver`) is process-local.

See `backend/scripts/backfill-default-roles.ts` for the script itself.

**Custom roles must not be assigned to real users yet.** 22 sites still branch
on the JWT role string instead of the resolved permission set — the three
activity comment use-cases, api-key use-cases, saved-view use-cases, mcp
use-cases, plus the `isAdmin`/`canDeleteBug` plumbing in
`issues.controller.ts` and `activity-log.controller.ts` — and the frontend
derives `isAdmin`/`canWrite`/`canManageDelivery` the same way. A user on a
custom role holding all 40 permissions still cannot moderate comments, see
workspace API keys, edit a shared saved view, or delete a bug over MCP. The
five seeded roles (`admin` · `product` · `tester` · `developer` · `guest`)
are unaffected.
