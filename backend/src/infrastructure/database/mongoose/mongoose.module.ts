import { Global, Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import { DEFAULT_ROLES, SYSTEM_ROLE_KEYS } from '@application/roles/domain/default-roles';

/**
 * Root database connection. Global so any feature's `MongooseModule.forFeature`
 * resolves the same connection.
 */
@Global()
@Module({
  imports: [
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        uri: config.get<string>(
          'MONGODB_URI',
          'mongodb://producthub:producthub@localhost:27017/producthub?authSource=admin',
        ),
      }),
      inject: [ConfigService],
    }),
  ],
})
export class MongooseInfrastructureModule {}

const indexLogger = new Logger('MongoIndexes');

/**
 * Wait for every model's index build and say — loudly — if one failed.
 *
 * Mongoose builds indexes in the background on first use and swallows the
 * outcome (`Model.init().catch(() => {})` inside the Nest integration), so a
 * `createIndex` that fails on disk pressure, times out on a large collection, or
 * is killed by a concurrent build leaves the app booting green with nothing in
 * the log. That is not academic here: without the unique partial
 * `{tenantId, refPrefix}` on `teams`, two teams can take the same ticket prefix
 * and mint the same refs — damage no later fix untangles — and without
 * `{tenantId, refPrefix, refSeq, …}` on `issues` the ID sort is a collection scan.
 *
 * **Deliberately not fatal.** An index build failing is a serious operational
 * problem, but refusing to boot over it turns a degraded API into a total outage
 * — including for the read traffic that does not need the index at all, and for
 * the operator who now cannot use the app to look at the damage. The rule the
 * runbook enforces instead is "boot, then verify the indexes exist before opening
 * traffic"; this log is what makes that verifiable rather than assumed. Anything
 * that must not run without the index checks for it directly (as
 * `backfill-team-ref-prefix` does, refusing to `--apply` without it).
 */
export async function reportIndexBuildFailures(connection: Connection): Promise<void> {
  const names = Object.keys(connection.models);
  const results = await Promise.allSettled(
    names.map(async (name) => {
      await connection.models[name].init();
      return name;
    }),
  );

  const failures = results.flatMap((r, i) =>
    r.status === 'rejected' ? [{ name: names[i], reason: r.reason as unknown }] : [],
  );

  if (failures.length === 0) {
    indexLogger.log(`Indexes ready for ${names.length} model(s)`);
    return;
  }
  for (const { name, reason } of failures) {
    indexLogger.error(
      `INDEX BUILD FAILED for model "${name}" — queries relying on it will be slow, and any ` +
        'uniqueness it enforces is NOT being enforced. Fix and restart before opening traffic.',
      reason instanceof Error ? reason.stack : String(reason),
    );
  }
  indexLogger.error(`${failures.length} of ${names.length} model(s) failed to build their indexes`);
}

const searchLogger = new Logger('SearchBackfill');

/**
 * Deploy-order hazard, made loud instead of just commented: the issue board's
 * search and MCP's `search_issues` both read `searchText`, which only exists
 * on an issue once `backend/scripts/backfill-search-text.ts` has run against
 * it (every *new* issue gets it for free from `IssueRepository.toDocument()`,
 * but nothing backfills old rows automatically). Deploy this feature before
 * running that script and every pre-existing issue silently loses
 * title/shortId matching — the `description`/`_id` fallback branches still
 * match *something*, so it reads as flaky search rather than the systematic
 * regression it actually is.
 *
 * One indexed `countDocuments` (`{tenantId:1, searchText:1}` on `issues`, see
 * below) at boot, next to `reportIndexBuildFailures` — the app's other
 * "boot, then verify before opening traffic" check, same non-fatal shape: a
 * missing backfill degrades search, not the whole API, so this reports loudly
 * rather than refusing to start.
 *
 * Advisory, never fatal, under every failure mode — same rule
 * `reportIndexBuildFailures` follows via `Promise.allSettled`. The query is
 * wrapped in its own `try/catch` (a network blip, a replica-set election, or
 * a locked `issues` collection during the very deploy window this runs in
 * must not fail `bootstrap()` — `main.ts` calls it as a bare `bootstrap();`
 * with no `.catch()`, so an unhandled rejection here would stop `app.listen()`
 * from ever being reached) and bounded with `maxTimeMS` so a slow collection
 * can degrade this check instead of hanging boot.
 */
export async function reportSearchTextBackfillHazard(connection: Connection): Promise<void> {
  const Issue = connection.models['Issue'];
  if (!Issue) return; // Not every process registers the Issue model (e.g. collab).

  let missing: number;
  try {
    missing = await Issue.countDocuments({ searchText: '', title: { $ne: '' } })
      .maxTimeMS(5000)
      .exec();
  } catch (err) {
    searchLogger.error(
      'searchText backfill check failed to run (DB unavailable or too slow) — skipping, ' +
        'not blocking boot. Re-check manually once the DB is healthy.',
      err instanceof Error ? err.stack : String(err),
    );
    return;
  }

  if (missing === 0) {
    searchLogger.log('searchText backfill: no gap found on issues');
    return;
  }
  searchLogger.error(
    `${missing} issue(s) have a title but no searchText — they will not match by ` +
      'title/shortId in ⌘K or MCP search_issues until ' +
      '`npm run backfill:search-text -- --apply` (backend/scripts/backfill-search-text.ts) is run.',
  );
}

const roleSeedLogger = new Logger('RoleSeed');

/**
 * Deploy-order hazard for the custom-roles feature: every tenant created
 * through `RegisterUseCase` or the platform console's `CreateTenantUseCase`
 * gets its five default roles for free (`EnsureDefaultRolesUseCase`, called
 * right after `EnsureDefaultTeamsUseCase`), but a tenant that predates that
 * wiring has none until `backend/scripts/backfill-default-roles.ts` is run
 * against it.
 *
 * This is a **live tenant-wide lockout today**, not a future one — roughly
 * 145 of 199 routes already carry `@Requires`, so every user in an unseeded
 * tenant resolves zero permissions and gets 403 on every one of them right
 * now. So this is reported loudly at every boot: run
 * `npm run migrate:default-roles:apply` immediately against any tenant this
 * reports.
 *
 * Same non-fatal shape as `reportIndexBuildFailures`/
 * `reportSearchTextBackfillHazard`: one bounded aggregate with
 * `maxTimeMS(5000)`, wrapped in its own try/catch — `main.ts` calls
 * `bootstrap()` with no `.catch()`, so an unhandled rejection here would stop
 * `app.listen()` from ever being reached — and it never fails boot, only warns.
 */
export async function reportTenantsWithoutRoles(connection: Connection): Promise<void> {
  const Tenant = connection.models['Tenant'];
  const Role = connection.models['Role'];
  if (!Tenant || !Role) return; // Not every process registers both models.

  let missing: number;
  try {
    // A torn `insertMany` (or a tenant migrated before all five roles
    // existed) can leave a tenant with *some* but not all of the system
    // roles — `{ roles: { $size: 0 } }` only catches the zero case, so a
    // tenant sitting at 2 of 5 roles reports as healthy while three-fifths
    // of its users are locked out. Match on which system role *keys* are
    // present instead of how many role documents exist.
    const result = await Tenant.aggregate([
      {
        $lookup: {
          from: 'roles',
          localField: '_id',
          foreignField: 'tenantId',
          as: 'roles',
        },
      },
      {
        $addFields: {
          presentSystemKeys: {
            $setIntersection: [
              { $map: { input: '$roles', as: 'r', in: '$$r.key' } },
              SYSTEM_ROLE_KEYS,
            ],
          },
        },
      },
      {
        $match: {
          $expr: { $lt: [{ $size: '$presentSystemKeys' }, SYSTEM_ROLE_KEYS.length] },
        },
      },
      { $count: 'count' },
    ])
      .option({ maxTimeMS: 5000 })
      .exec();
    missing = result[0]?.count ?? 0;
  } catch (err) {
    roleSeedLogger.error(
      'tenants-without-roles check failed to run (DB unavailable or too slow) — skipping, ' +
        'not blocking boot. Re-check manually once the DB is healthy.',
      err instanceof Error ? err.stack : String(err),
    );
    return;
  }

  if (missing === 0) {
    roleSeedLogger.log('role seeding: every tenant has a roles document');
  } else {
    roleSeedLogger.warn(
      `${missing} tenant(s) are missing one or more system roles.\n` +
        '           Run `npm run migrate:default-roles:apply` immediately — users in these ' +
        'tenants are currently denied every permission-gated route.',
    );
  }

  await reportSystemRolesOutOfDate(Role);
}

/**
 * The *second*, quieter role hazard: the role document exists, but it was
 * written against an older permission catalogue and is now a strict subset of
 * what `DEFAULT_ROLES` names for its key.
 *
 * Deliberately a **separate warning with different wording** — "out of date",
 * never "missing". The two conditions look alike in a log and have different
 * remedies and different blast radii: a missing document denies a whole
 * tenant every gated route, while an out-of-date one silently removes a few
 * capabilities from the roles that have them (an admin seeded at 40
 * permissions against today's 44 loses comment moderation, key enumeration,
 * personal-issue access and bug deletion, with no error anywhere). An
 * operator must be able to tell them apart at a glance.
 *
 * Matching happens server-side: `$switch` maps each role's key to the
 * de-duped `DEFAULT_ROLES` permission list for that key, and `$setIsSubset`
 * asks whether the stored document already covers it. Only `isSystem: true`
 * documents are considered, exactly like the script's top-up — a custom role
 * is nobody's business but its admin's.
 */
async function reportSystemRolesOutOfDate(Role: Model<unknown>): Promise<void> {
  let tenants = 0;
  let roles = 0;
  try {
    const result = await Role.aggregate([
      { $match: { isSystem: true, key: { $in: SYSTEM_ROLE_KEYS } } },
      {
        $addFields: {
          expectedPermissions: {
            $switch: {
              branches: DEFAULT_ROLES.map((def) => ({
                case: { $eq: ['$key', def.key] },
                then: [...new Set<string>(def.permissions)],
              })),
              default: [],
            },
          },
        },
      },
      {
        $match: {
          $expr: {
            $not: [{ $setIsSubset: ['$expectedPermissions', { $ifNull: ['$permissions', []] }] }],
          },
        },
      },
      { $group: { _id: null, tenantIds: { $addToSet: '$tenantId' }, roles: { $sum: 1 } } },
      { $project: { _id: 0, tenants: { $size: '$tenantIds' }, roles: 1 } },
    ])
      .option({ maxTimeMS: 5000 })
      .exec();
    tenants = result[0]?.tenants ?? 0;
    roles = result[0]?.roles ?? 0;
  } catch (err) {
    roleSeedLogger.error(
      'system-roles-out-of-date check failed to run (DB unavailable or too slow) — skipping, ' +
        'not blocking boot. Re-check manually once the DB is healthy.',
      err instanceof Error ? err.stack : String(err),
    );
    return;
  }

  if (roles === 0) {
    roleSeedLogger.log('role seeding: every system role carries its full default permission set');
    return;
  }
  roleSeedLogger.warn(
    `${roles} system role(s) across ${tenants} tenant(s) are out of date — they exist, but ` +
      'hold fewer permissions than DEFAULT_ROLES now names.\n' +
      '           This is not the same hazard as a missing role: nobody is locked out of the ' +
      'workspace, but the affected roles have silently lost capabilities (an admin seeded ' +
      'before the catalogue grew loses comment moderation, key enumeration, personal-issue ' +
      'access and bug deletion).\n' +
      '           Run `npm run migrate:default-roles:apply` to top them up. The top-up is ' +
      'add-only and touches system roles only — but note it will restore a permission an ' +
      'admin deliberately stripped from a system role.',
  );
}
