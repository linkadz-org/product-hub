/**
 * BACKFILL: seed the five default roles (admin · product · tester · developer ·
 * guest) for every tenant that predates the roles feature.
 *
 * New tenants get their roles for free — `EnsureDefaultRolesUseCase` runs
 * right after `EnsureDefaultTeamsUseCase` on both live creation paths
 * (`RegisterUseCase`, the platform console's `CreateTenantUseCase`). This
 * script exists only to catch up tenants that were created before that wiring
 * landed. There is deliberately no boot hook that does this automatically —
 * see `reportTenantsWithoutRoles` in `mongoose.module.ts`, which only *warns*
 * at boot; this script is what actually fixes it.
 *
 *   npm run migrate:default-roles                    # DRY RUN — report only
 *   npm run migrate:default-roles:apply               # write, every tenant
 *   npm run migrate:default-roles:apply -- --tenant=t1  # write, one tenant
 *
 * Idempotent and never destructive: for each tenant it finds-or-creates each
 * of the five roles **by key**, exactly like `EnsureDefaultRolesUseCase` — a
 * role that already exists (including one an admin has since edited) is never
 * touched. Re-running after a partial failure, or forever, is always safe.
 *
 * R8 dedup: `Permission.ACTIVITY_READ` appears in both `OPEN_READS` and
 * `COMMON_SIX` inside `default-roles.ts`, so the raw `permissions` array for
 * `tester`/`developer`/`guest` each carries one duplicate entry. The
 * application-layer use-case is safe because `RoleEntity.setPermissions()`
 * de-dupes — but this script writes documents straight to Mongo and must
 * de-dupe itself before persisting (`[...new Set(permissions)]`), or the
 * duplicate string would be stored verbatim.
 *
 * A prod run needs an explicit MONGODB_URI (it won't silently hit localhost).
 *
 * Before trusting any output: check the printed `Mongo:` line matches the
 * database you intend to change. `Tenants scanned: 0` means you're pointed
 * at the wrong database, not that the work is done — a healthy workspace
 * always has at least one tenant.
 *
 * ── DEPLOY ORDER (read this before shipping the custom-roles-permissions code) ──
 *
 * Run `npm run migrate:default-roles:apply` against production **before**
 * deploying this code. This backfill only writes a `roles` collection the old
 * code never reads, so it is forward-compatible — running it ahead of the
 * release removes the lockout window entirely.
 *
 * Deploying first means every user in an unseeded tenant is denied every
 * permission-gated route (roughly 145 of 199) until the migration runs.
 *
 * After deploying, check the boot log: `[RoleSeed]` must report zero tenants
 * without roles, and `[RouteAccess]` must report `0 of N`.
 *
 * A tenant backfilled *after* the deploy stays denied for up to
 * `PERMISSION_CACHE_TTL_MS` (30s) more per running instance, because
 * permission-cache invalidation (`PermissionResolver`) is process-local.
 * ──────────────────────────────────────────────────────────────────────────
 */
import '@shared/utils/dotenv';
import { MongoClient } from 'mongodb';
import { v4 as uuid } from 'uuid';
import { DEFAULT_ROLES } from '../src/application/roles/domain/default-roles';

const APPLY = process.argv.includes('--apply');
const TENANT = process.argv.find((a) => a.startsWith('--tenant='))?.split('=')[1];

const NODE_ENV = process.env['NODE_ENV'] || 'local';
const IS_PROD = NODE_ENV === 'prod' || NODE_ENV === 'production';
const DEFAULT_MONGODB_URI =
  'mongodb://producthub:producthub@localhost:27017/producthub?authSource=admin';
const MONGODB_URI = process.env.MONGODB_URI || DEFAULT_MONGODB_URI;

export interface RunOptions {
  /** Write missing role documents. Defaults (conceptually) to false — dry run. */
  apply: boolean;
  /** Scope the run to a single tenant instead of every tenant in the database. */
  tenant?: string;
}

export interface RunResult {
  /**
   * Tenant-level hazard count: tenants missing one or more of the system
   * roles — the same condition the boot check (`reportTenantsWithoutRoles`)
   * warns about (it also matches partial sets, not just zero-role tenants,
   * since a torn `insertMany` can leave a tenant with some but not all five).
   * This is the number to read at a glance in a dry run; it is not a
   * role-document count.
   */
  wouldCreate: number;
  /** Exact number of role documents actually inserted (only nonzero with --apply). */
  created: number;
  tenantsScanned: number;
}

interface RoleFilter {
  tenantId?: string;
}

/** Minimal shape of the collections this script touches — real or faked in tests. */
export interface RolesBackfillDb {
  collection(name: 'tenants'): {
    find(filter?: RoleFilter): { toArray(): Promise<{ _id: string }[]> };
  };
  collection(name: 'roles'): {
    find(filter: RoleFilter): { toArray(): Promise<{ key: string }[]> };
    insertMany(docs: Record<string, unknown>[]): Promise<unknown>;
  };
}

/** One role document, matching `RoleSchema` — but written by the raw driver. */
function toDoc(tenantId: string, def: (typeof DEFAULT_ROLES)[number]) {
  const now = new Date();
  return {
    _id: uuid(),
    tenantId,
    key: def.key,
    name: def.name,
    description: def.description,
    // R8: de-dupe before persisting — see file header. `RoleEntity` would do
    // this for us on the use-case path, but this script writes documents
    // directly and must do it itself.
    permissions: [...new Set(def.permissions)],
    isSystem: true,
    order: def.order,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * The backfill itself, independent of how the `Db` was obtained — a real
 * MongoClient in production, a fake in-memory one in tests.
 */
export async function run(db: RolesBackfillDb, opts: RunOptions): Promise<RunResult> {
  const tenants = opts.tenant
    ? [{ _id: opts.tenant }]
    : await db.collection('tenants').find({}).toArray();

  const rolesCol = db.collection('roles');
  let wouldCreate = 0;
  let created = 0;

  for (const tenant of tenants) {
    const tenantId = tenant._id;
    const existing = await rolesCol.find({ tenantId }).toArray();
    const existingKeys = new Set(existing.map((r) => r.key));
    const missing = DEFAULT_ROLES.filter((def) => !existingKeys.has(def.key));
    // A tenant missing any system role (not just all of them) is the same
    // hazard `reportTenantsWithoutRoles` flags at boot.
    if (missing.length > 0) wouldCreate++;
    if (!opts.apply || missing.length === 0) continue;

    const docs = missing.map((def) => toDoc(tenantId, def));
    await rolesCol.insertMany(docs);
    created += docs.length;
  }

  return { wouldCreate, created, tenantsScanned: tenants.length };
}

async function main(): Promise<void> {
  if (IS_PROD && !process.env.MONGODB_URI) {
    console.error(
      '✋ NODE_ENV=prod but MONGODB_URI is not set (would fall back to localhost).\n' +
        '   Set the production MONGODB_URI before seeding any roles.',
    );
    process.exit(1);
  }

  const maskedUri = MONGODB_URI.replace(/\/\/[^@]*@/, '//***@');

  console.log('──── migrate:default-roles ────');
  console.log(APPLY ? '🚚 APPLY — writing missing default roles' : '🔎 DRY RUN — report only, no changes');
  console.log(`Env:   ${NODE_ENV}`);
  console.log('┌──────────────────────────────────────────────────────────');
  console.log(`│ Mongo: ${maskedUri}`);
  console.log('│ ⤷ confirm this is the database you intend to change');
  console.log('└──────────────────────────────────────────────────────────');
  if (TENANT) console.log(`Tenant: ${TENANT}`);

  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  const db = client.db() as unknown as RolesBackfillDb;

  const result = await run(db, { apply: APPLY, tenant: TENANT });

  await client.close();

  console.log('\n────────────────────────────────');
  console.log(`Tenants scanned: ${result.tenantsScanned}`);
  if (result.tenantsScanned === 0) {
    console.log(
      `\n⚠️  Zero tenants scanned against ${maskedUri} — this almost always means\n` +
        '   you are pointed at the wrong database, NOT that there is nothing to do.\n' +
        '   Re-check the `Mongo:` line above against the database you intend to\n' +
        '   change (e.g. export MONGODB_URI from the target config/.env.* file).',
    );
  }
  if (APPLY) {
    console.log(`✅ Created ${result.created} role document(s).`);
  } else {
    console.log(`${result.wouldCreate} tenant(s) are missing one or more system roles.`);
    console.log('\nDry run — nothing written. To seed for real:');
    console.log('  npm run migrate:default-roles:apply');
    console.log('\n──── DEPLOY ORDER ────');
    console.log('0. Confirm the `Mongo:` line above matches the database you intend');
    console.log('   to change. `Tenants scanned: 0` means the target is wrong, not');
    console.log('   that the work is done.');
    console.log('1. Run `npm run migrate:default-roles:apply` against production');
    console.log('   BEFORE deploying this code. This backfill only writes a `roles`');
    console.log('   collection the old code never reads, so it is forward-compatible —');
    console.log('   running it ahead of the release removes the lockout window entirely.');
    console.log('2. Deploying first means every user in an unseeded tenant is denied');
    console.log('   every permission-gated route (roughly 145 of 199) until the');
    console.log('   migration runs.');
    console.log('3. After deploying, check the boot log: `[RoleSeed]` must report zero');
    console.log('   tenants without roles, and `[RouteAccess]` must report `0 of N`.');
    console.log('4. A tenant backfilled AFTER the deploy stays denied for up to');
    console.log('   PERMISSION_CACHE_TTL_MS (30s) more per running instance, because');
    console.log('   permission-cache invalidation is process-local.');
    console.log('──────────────────────');
  }
}

// Guarded so `run`/`toDoc` above can be imported by the unit test without this
// script trying to open a database connection.
if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
