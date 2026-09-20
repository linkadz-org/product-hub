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

  /** Only the one update shape the top-up uses: `$addToSet` + `$each`, plus `$set`. */
  const updateOne = jest.fn(
    async (
      filter: { _id?: string },
      update: {
        $addToSet?: { permissions: { $each: string[] } };
        $set?: Record<string, unknown>;
      },
    ) => {
      const doc = roles.find((r) => r['_id'] === filter._id);
      if (!doc) return { modifiedCount: 0 };
      const add = update.$addToSet?.permissions.$each ?? [];
      doc['permissions'] = [...new Set([...((doc['permissions'] as string[]) ?? []), ...add])];
      Object.assign(doc, update.$set ?? {});
      return { modifiedCount: 1 };
    },
  );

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
        updateOne,
      };
    }) as RolesBackfillDb['collection'],
  };

  return {
    db,
    insertMany,
    updateOne,
    seedTenant: (id: string) => tenants.push({ _id: id }),
    seedRole: (tenantId: string, key: string, overrides: Record<string, unknown> = {}) =>
      roles.push({
        _id: `${tenantId}:${key}`,
        tenantId,
        key,
        permissions: [],
        isSystem: true,
        ...overrides,
      }),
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

  it('never removes a permission an admin added on top of a system role', async () => {
    // The top-up is add-only. A permission an admin granted `guest` that is
    // NOT in DEFAULT_ROLES survives untouched — R8 still holds for removals.
    const { db, seedTenant, seedRole, getRole } = fakeDb();
    seedTenant('t1');
    seedRole('t1', 'guest', { permissions: ['settings.manage'] });

    await run(db, { apply: true });

    expect((getRole('t1', 'guest') as { permissions: string[] }).permissions).toContain(
      'settings.manage',
    );
  });

  it('never rewrites name/description/order on an existing role', async () => {
    const { db, seedTenant, seedRole, getRole } = fakeDb();
    seedTenant('t1');
    seedRole('t1', 'admin', { name: 'Owner', description: 'renamed by the admin', order: 9 });

    await run(db, { apply: true });

    expect(getRole('t1', 'admin')).toMatchObject({
      name: 'Owner',
      description: 'renamed by the admin',
      order: 9,
    });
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

describe('backfill-default-roles: system-role permission top-up', () => {
  const adminDefaults = [...new Set(DEFAULT_ROLES.find((r) => r.key === 'admin')!.permissions)];
  /** The four permissions Task 2 added to the catalogue after the 40-permission seed. */
  const NEW_FOUR = [
    'issue.personal.any',
    'issue.delete.bug',
    'savedview.manage',
    'access.audit.all',
  ];

  function seedAllButNewFour() {
    const f = fakeDb();
    f.seedTenant('t1');
    for (const def of DEFAULT_ROLES) {
      f.seedRole('t1', def.key, {
        permissions: [...new Set(def.permissions)].filter((p) => !NEW_FOUR.includes(p)),
      });
    }
    return f;
  }

  it('sanity: the four new permissions really are in admin DEFAULT_ROLES', () => {
    for (const p of NEW_FOUR) expect(adminDefaults).toContain(p);
  });

  it('adds exactly the four new permissions to a stored 40-permission admin', async () => {
    const f = seedAllButNewFour();

    const res = await run(f.db, { apply: true });

    const admin = f.getRole('t1', 'admin') as { permissions: string[] };
    expect(new Set(admin.permissions)).toEqual(new Set(adminDefaults));
    expect(res.updated).toBeGreaterThan(0);
    const adminTopUp = res.topUps.find((t) => t.tenantId === 't1' && t.key === 'admin')!;
    expect(new Set(adminTopUp.adding)).toEqual(new Set(NEW_FOUR));
  });

  it('reports the top-up on a dry run without writing anything', async () => {
    const f = seedAllButNewFour();

    const res = await run(f.db, { apply: false });

    expect(f.updateOne).not.toHaveBeenCalled();
    expect(res.updated).toBe(0);
    expect(res.wouldTopUp).toBe(1); // one tenant
    expect(res.topUps.map((t) => t.key)).toContain('admin');
  });

  it('never re-expands a tightened guest beyond its DEFAULT_ROLES set', async () => {
    const guestDefaults = [...new Set(DEFAULT_ROLES.find((r) => r.key === 'guest')!.permissions)];
    const { db, seedTenant, seedRole, getRole } = fakeDb();
    seedTenant('t1');
    seedRole('t1', 'guest', { permissions: guestDefaults.slice(0, 3) });

    await run(db, { apply: true });

    const guest = getRole('t1', 'guest') as { permissions: string[] };
    for (const p of guest.permissions) expect(guestDefaults).toContain(p);
    expect(new Set(guest.permissions)).toEqual(new Set(guestDefaults));
  });

  it('never touches a custom (isSystem: false) role, even one sharing a system key', async () => {
    const { db, seedTenant, seedRole, getRole, updateOne } = fakeDb();
    seedTenant('t1');
    seedRole('t1', 'admin', { isSystem: false, permissions: ['issue.read'] });
    seedRole('t1', 'reviewer', { isSystem: false, permissions: ['issue.read'] });
    // Keep the four real system roles complete so only the customs could move.
    for (const def of DEFAULT_ROLES.filter((d) => d.key !== 'admin')) {
      seedRole('t1', def.key, { permissions: [...new Set(def.permissions)] });
    }

    const res = await run(db, { apply: true });

    expect(updateOne).not.toHaveBeenCalled();
    expect(res.topUps).toEqual([]);
    expect(getRole('t1', 'reviewer')).toMatchObject({ permissions: ['issue.read'] });
  });

  it('is idempotent — a second run tops up nothing', async () => {
    const f = seedAllButNewFour();

    await run(f.db, { apply: true });
    const res = await run(f.db, { apply: true });

    expect(res.updated).toBe(0);
    expect(res.topUps).toEqual([]);
  });

  it('does not top up roles it just created in the same run', async () => {
    const { db, seedTenant, updateOne } = fakeDb();
    seedTenant('t1');

    const res = await run(db, { apply: true });

    expect(res.created).toBe(5);
    expect(updateOne).not.toHaveBeenCalled();
    expect(res.topUps).toEqual([]);
  });
});
