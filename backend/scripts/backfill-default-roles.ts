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
 * of the five roles **by key**, exactly like `EnsureDefaultRolesUseCase`.
 * Re-running after a partial failure, or forever, is always safe.
 *
 * ── SYSTEM-ROLE PERMISSION TOP-UP (new: this release) ──
 *
 * Creating the missing documents is no longer enough. The permission
 * catalogue grew after the first seed: role documents written by the earlier
 * migration hold 40 permissions, while `DEFAULT_ROLES` now names 44. Left
 * alone, every already-seeded admin silently loses comment moderation, key
 * enumeration, personal-issue access and bug deletion the moment the new code
 * deploys — no error, just denial.
 *
 * So `--apply` now also **tops up** existing role documents. The top-up is
 * deliberately narrow, and is the one exception to Part 1 ruling R8
 * ("the migration must never overwrite"):
 *
 *   - only documents with `isSystem: true`;
 *   - only permissions listed in `DEFAULT_ROLES` for that **same role key**;
 *   - add-only — it never removes a permission, never rewrites `name`,
 *     `description` or `order`, and never touches a custom role.
 *
 * Be honest about the cost: **an admin who deliberately stripped a permission
 * from a system role will see that permission come back.** That is the
 * accepted trade — the alternative silently breaks every admin in every
 * already-seeded tenant. An admin who wants a tighter system role should
 * create a custom role (`isSystem: false`), which this script never touches.
 *
 * The dry run prints every addition, per tenant and per role, before anything
 * is written. Read that list first.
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
 * **This release requires re-running the migration even on tenants that
 * already have roles.** "Already seeded" is no longer the same as "up to
 * date": those tenants hold 40-permission documents against a 44-permission
 * catalogue. Skipping the re-run does not lock them out wholesale — it
 * quietly strips four capabilities from every admin instead, which is harder
 * to notice and just as wrong.
 *
 * Deploying first means every user in an unseeded tenant is denied every
 * permission-gated route (roughly 145 of 199) until the migration runs.
 *
 * After deploying, check the boot log: `[RoleSeed]` must report zero tenants
 * without roles **and zero system roles out of date**, and `[RouteAccess]`
 * must report `0 of N`.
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

/** One system role that is missing permissions its `DEFAULT_ROLES` entry names. */
export interface RoleTopUp {
  tenantId: string;
  /**
   * The `_id` of the exact document that was planned from. The write filters
   * by this and never re-resolves by `key`: `roles` is a new collection and
   * `mongoose.module.ts` ships `reportIndexBuildFailures` because index builds
   * fail silently in this system, so the unique {tenantId, key} index may not
   * be built on production. If two documents ever shared a key and one were
   * `isSystem: false`, a key-based lookup could land the write on the custom
   * role — defeating the system-roles-only guard in both directions at once.
   */
  id?: string;
  key: string;
  /** Permissions that would be (or were) added. Never a removal. */
  adding: string[];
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
  /**
   * Tenant-level hazard count for the *other* failure mode: tenants whose
   * role documents exist but are out of date (a system role holding fewer
   * permissions than `DEFAULT_ROLES` now names). Disjoint from `wouldCreate`
   * only by accident — a tenant can be both.
   */
  wouldTopUp: number;
  /** Exact number of role documents actually updated (only nonzero with --apply). */
  updated: number;
  /** Every addition, per tenant and per role — printed verbatim on a dry run. */
  topUps: RoleTopUp[];
  /** Planned additions the driver reported as not applied. Always empty on a dry run. */
  unapplied: RoleTopUp[];
  tenantsScanned: number;
}

interface RoleFilter {
  tenantId?: string;
}

/**
 * The part of the driver's `UpdateResult` this script reads. Both fields are
 * optional so an older driver (or a stub) that omits them is treated as "did
 * not confirm a write" rather than silently counted as success.
 */
interface UpdateOutcome {
  matchedCount?: number;
  modifiedCount?: number;
}

/** The fields of a stored role document the top-up reads. */
interface StoredRole {
  _id?: string;
  key: string;
  permissions?: string[];
  isSystem?: boolean;
}

/** Minimal shape of the collections this script touches — real or faked in tests. */
export interface RolesBackfillDb {
  collection(name: 'tenants'): {
    find(filter?: RoleFilter): { toArray(): Promise<{ _id: string }[]> };
  };
  collection(name: 'roles'): {
    find(filter: RoleFilter): { toArray(): Promise<StoredRole[]> };
    insertMany(docs: Record<string, unknown>[]): Promise<unknown>;
    updateOne(
      filter: { _id?: string },
      update: {
        $addToSet?: { permissions: { $each: string[] } };
        $set?: Record<string, unknown>;
      },
    ): Promise<UpdateOutcome>;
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
 * Which permissions each stored system role is missing relative to its
 * `DEFAULT_ROLES` entry.
 *
 * The three guards that keep this inside R8's spirit live here and nowhere
 * else: `isSystem === true` (a custom role is never touched, even one that
 * borrowed a system key), the candidate set comes only from `DEFAULT_ROLES`
 * for the *same* key, and the result is expressed as an addition — there is
 * no code path in this script that removes a permission.
 */
function planTopUps(tenantId: string, stored: StoredRole[]): RoleTopUp[] {
  const plans: RoleTopUp[] = [];
  for (const role of stored) {
    if (role.isSystem !== true) continue;
    const def = DEFAULT_ROLES.find((d) => d.key === role.key);
    if (!def) continue;
    const have = new Set(role.permissions ?? []);
    const adding = [...new Set<string>(def.permissions)].filter((p) => !have.has(p));
    if (adding.length > 0) plans.push({ tenantId, id: role._id, key: role.key, adding });
  }
  return plans;
}

/** An error thrown mid-run, carrying what the run had achieved up to that point. */
export type PartialRunError = Error & { partial: RunResult };

/**
 * Attach the run's progress to whatever was thrown, so `main()` can print a
 * real summary instead of a bare stack. A non-`Error` throw is wrapped.
 */
function withPartialResult(e: unknown, partial: RunResult): PartialRunError {
  const err = e instanceof Error ? e : new Error(String(e));
  return Object.assign(err, { partial });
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
  let wouldTopUp = 0;
  let updated = 0;
  /** Planned, for a dry run's report. */
  const planned: RoleTopUp[] = [];
  /** Confirmed written, for an --apply report. */
  const applied: RoleTopUp[] = [];
  const unapplied: RoleTopUp[] = [];

  /**
   * Built eagerly and kept in sync as the run proceeds, so a mid-run failure
   * can hand the operator the state of production up to the throw instead of a
   * bare stack — see `withPartialResult` below.
   */
  const snapshot = (): RunResult => ({
    wouldCreate,
    created,
    wouldTopUp,
    updated,
    topUps: opts.apply ? applied : planned,
    unapplied,
    tenantsScanned: tenants.length,
  });

  try {
    for (const tenant of tenants) {
      const tenantId = tenant._id;
      const existing = await rolesCol.find({ tenantId }).toArray();
      const existingKeys = new Set(existing.map((r) => r.key));
      const missing = DEFAULT_ROLES.filter((def) => !existingKeys.has(def.key));
      // A tenant missing any system role (not just all of them) is the same
      // hazard `reportTenantsWithoutRoles` flags at boot.
      if (missing.length > 0) wouldCreate++;

      if (opts.apply && missing.length > 0) {
        const docs = missing.map((def) => toDoc(tenantId, def));
        await rolesCol.insertMany(docs);
        created += docs.length;
      }

      // Top-up. Only documents that already existed before this run are
      // considered — anything just inserted above is complete by construction.
      const tenantTopUps = planTopUps(tenantId, existing);
      if (tenantTopUps.length > 0) {
        wouldTopUp++;
        planned.push(...tenantTopUps);
      }
      if (!opts.apply) continue;

      for (const topUp of tenantTopUps) {
        // No `_id` means no safe filter: `{ _id: undefined }` matches every
        // document in the collection. Report it, never write it.
        if (topUp.id === undefined) {
          unapplied.push(topUp);
          continue;
        }
        const res = await rolesCol.updateOne(
          { _id: topUp.id },
          {
            $addToSet: { permissions: { $each: topUp.adding } },
            $set: { updatedAt: new Date() },
          },
        );
        // Count what the driver says it changed, not what we asked for. An
        // operator reads `Topped up N` as "N documents changed"; a write that
        // matched nothing must not be reported as applied.
        if ((res?.modifiedCount ?? 0) > 0) {
          updated++;
          applied.push(topUp);
        } else {
          unapplied.push(topUp);
        }
      }
    }
  } catch (e) {
    // A write threw partway through. Re-running is idempotent, so this is
    // recoverable — but the operator should not have to re-run the dry run to
    // learn which tenants were already topped up.
    throw withPartialResult(e, snapshot());
  }

  return snapshot();
}

/**
 * The top-up list, printed in full. An operator authorising a live run has to
 * be able to see exactly which permissions would move, per tenant and per
 * role — a summary count is not enough to approve a write against production.
 */
function printTopUps(topUps: { tenantId: string; key: string; adding: string[] }[], applied: boolean): void {
  if (topUps.length === 0) {
    console.log('\nNo existing system role is missing a DEFAULT_ROLES permission.');
    return;
  }

  console.log(`\n──── SYSTEM-ROLE PERMISSION TOP-UP (${applied ? 'applied' : 'would apply'}) ────`);
  const byTenant = new Map<string, { key: string; adding: string[] }[]>();
  for (const t of topUps) {
    const list = byTenant.get(t.tenantId) ?? [];
    list.push({ key: t.key, adding: t.adding });
    byTenant.set(t.tenantId, list);
  }
  for (const [tenantId, roles] of byTenant) {
    console.log(`\nTenant ${tenantId}`);
    for (const r of roles) {
      console.log(`  ${r.key}: +${r.adding.length} permission(s)`);
      for (const p of [...r.adding].sort()) console.log(`    + ${p}`);
    }
  }
  console.log(
    '\n⚠️  ADD-ONLY, AND IT OVERRIDES A DELIBERATE TIGHTENING.\n' +
      '   This only ever ADDS permissions, only to roles with isSystem: true, and\n' +
      '   only permissions that DEFAULT_ROLES names for that same role key. It\n' +
      '   never removes one and never rewrites a role\'s name or description.\n' +
      '   But be clear about the cost: if an admin deliberately STRIPPED one of\n' +
      '   the permissions listed above from a system role, it WILL come back.\n' +
      '   That is the accepted trade — the alternative silently breaks every\n' +
      '   admin in every already-seeded tenant. An admin who wants a tighter\n' +
      '   system role should use a custom role (isSystem: false), which this\n' +
      '   script never touches.',
  );
  console.log('──────────────────────────────────────────────');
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

  let result: RunResult;
  try {
    result = await run(db, { apply: APPLY, tenant: TENANT });
  } catch (e) {
    // A write failed partway through. Print what DID happen before rethrowing:
    // re-running is idempotent, so this is recoverable — but the operator must
    // not have to re-run the dry run to learn the state of production.
    const partial = (e as PartialRunError).partial;
    console.error('\n✋ THE RUN FAILED PARTWAY THROUGH.');
    console.error(e);
    if (partial) {
      console.error(
        '\n   The summary below covers everything completed BEFORE the failure.\n' +
          '   Every write this script makes is idempotent and add-only, so\n' +
          '   re-running it after fixing the cause is safe and will finish the job.',
      );
      printSummary(partial, maskedUri);
    }
    await client.close().catch(() => undefined);
    process.exit(1);
  }

  await client.close();

  printSummary(result, maskedUri);
}

/** Everything an operator reads after a run — printed on success AND on failure. */
function printSummary(result: RunResult, maskedUri: string): void {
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
    console.log(
      `✅ Topped up ${result.updated} existing system role document(s) ` +
        '(confirmed by the driver, not attempted).',
    );
    if (result.unapplied.length > 0) {
      console.log(
        `\n⚠️  ${result.unapplied.length} planned top-up(s) were NOT applied — the write\n` +
          '   matched no document (a concurrent delete, or a document that moved).\n' +
          '   These roles are still missing permissions. Re-run this script.',
      );
      for (const t of result.unapplied) console.log(`   · ${t.tenantId} / ${t.key}`);
    }
    printTopUps(result.topUps, true);
  } else {
    console.log(`${result.wouldCreate} tenant(s) are missing one or more system roles.`);
    console.log(
      `${result.wouldTopUp} tenant(s) have system roles that exist but are OUT OF DATE ` +
        '(fewer permissions than DEFAULT_ROLES now names).',
    );
    printTopUps(result.topUps, false);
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
    console.log('2. THIS RELEASE REQUIRES RE-RUNNING THE MIGRATION EVEN ON TENANTS THAT');
    console.log('   ALREADY HAVE ROLES. "Already seeded" is no longer "up to date": the');
    console.log('   permission catalogue grew from 40 to 44 after the first seed, so an');
    console.log('   already-seeded admin silently loses four capabilities on deploy —');
    console.log('   no error, just denial. The top-up above is what closes that gap.');
    console.log('3. Deploying first means every user in an unseeded tenant is denied');
    console.log('   every permission-gated route (roughly 145 of 199) until the');
    console.log('   migration runs.');
    console.log('4. After deploying, check the boot log: `[RoleSeed]` must report zero');
    console.log('   tenants without roles AND zero system roles out of date, and');
    console.log('   `[RouteAccess]` must report `0 of N`.');
    console.log('5. A tenant backfilled AFTER the deploy stays denied for up to');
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
