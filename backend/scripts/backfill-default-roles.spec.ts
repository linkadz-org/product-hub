import { DEFAULT_ROLES } from '../src/application/roles/domain/default-roles';
import { run, RolesBackfillDb } from './backfill-default-roles';

/**
 * A minimal in-memory stand-in for the two Mongo collections this script
 * touches, matching `RolesBackfillDb`. No real MongoClient/mongodb-memory-server
 * involved — this repo's plain `jest` (as opposed to `test:e2e`) never opens a
 * real database, matching `backfill-search-text.spec.ts`'s convention of
 * testing the script's pure/injectable logic in isolation.
 */
function fakeDb() {
  const tenants: { _id: string }[] = [];
  const roles: Record<string, unknown>[] = [];

  const insertMany = jest.fn(async (docs: Record<string, unknown>[]) => {
    roles.push(...docs);
    return { insertedCount: docs.length };
  });

  const db: RolesBackfillDb = {
    collection: ((name: 'tenants' | 'roles') => {
      if (name === 'tenants') {
        return { find: () => ({ toArray: async () => [...tenants] }) };
      }
      return {
        find: (filter: { tenantId?: string }) => ({
          toArray: async () =>
            roles.filter((r) => !filter?.tenantId || r.tenantId === filter.tenantId) as {
              key: string;
            }[],
        }),
        insertMany,
      };
    }) as RolesBackfillDb['collection'],
  };

  return {
    db,
    insertMany,
    seedTenant: (id: string) => tenants.push({ _id: id }),
    seedRole: (tenantId: string, key: string, overrides: Record<string, unknown> = {}) =>
      roles.push({ tenantId, key, permissions: [], ...overrides }),
    getRole: (tenantId: string, key: string) =>
      roles.find((r) => r.tenantId === tenantId && r.key === key),
  };
}

describe('backfill-default-roles', () => {
  it('lists tenants missing roles without writing, by default', async () => {
    const { db, insertMany, seedTenant } = fakeDb();
    seedTenant('t1');
    seedTenant('t2');

    const res = await run(db, { apply: false });

    expect(res.wouldCreate).toBe(2);
    expect(insertMany).not.toHaveBeenCalled();
  });

  it('creates the five roles per tenant with --apply', async () => {
    const { db, seedTenant } = fakeDb();
    seedTenant('t1');
    seedTenant('t2');

    const res = await run(db, { apply: true });

    expect(res.created).toBe(10); // 2 tenants × 5 roles
  });

  it('is idempotent — a second --apply run writes nothing', async () => {
    const { db, seedTenant } = fakeDb();
    seedTenant('t1');
    seedTenant('t2');

    await run(db, { apply: true });
    const res = await run(db, { apply: true });

    expect(res.created).toBe(0);
  });

  it('never overwrites an existing role document', async () => {
    const { db, seedTenant, seedRole, getRole } = fakeDb();
    seedTenant('t1');
    seedRole('t1', 'guest', { permissions: [] });

    await run(db, { apply: true });

    expect(getRole('t1', 'guest')).toMatchObject({ permissions: [] });
  });

  it('scopes to one tenant with --tenant', async () => {
    const { db, seedTenant } = fakeDb();
    seedTenant('t1');
    seedTenant('t2');

    const res = await run(db, { apply: true, tenant: 't1' });

    expect(res.created).toBe(5);
  });

  it('R8: de-dupes permissions before persisting, even where DEFAULT_ROLES carries a duplicate', async () => {
    // Permission.ACTIVITY_READ appears in both OPEN_READS and COMMON_SIX for
    // tester/developer/guest, so the raw DEFAULT_ROLES arrays for those three
    // each carry one duplicate entry. RoleEntity.setPermissions() de-dupes on
    // the use-case path; this script writes straight to Mongo and must de-dupe
    // itself, or the duplicate string would be persisted verbatim.
    const tester = DEFAULT_ROLES.find((r) => r.key === 'tester')!;
    expect(tester.permissions.length).not.toBe(new Set(tester.permissions).size); // sanity: source has a dup

    const { db, insertMany, seedTenant } = fakeDb();
    seedTenant('t1');

    await run(db, { apply: true });

    const testerDoc = insertMany.mock.calls
      .flat(2)
      .find((d: any) => d.key === 'tester') as { permissions: string[] };
    expect(testerDoc.permissions.length).toBe(new Set(testerDoc.permissions).size);
  });
});
