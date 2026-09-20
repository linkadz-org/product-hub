import { DEFAULT_ROLES } from '../src/application/roles/domain/default-roles';
import { run, RolesBackfillDb, RunResult } from './backfill-default-roles';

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
      if (!doc) return { matchedCount: 0, modifiedCount: 0 };
      const add = update.$addToSet?.permissions.$each ?? [];
      doc['permissions'] = [...new Set([...((doc['permissions'] as string[]) ?? []), ...add])];
      Object.assign(doc, update.$set ?? {});
      return { matchedCount: 1, modifiedCount: 1 };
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
    getRole: (tenantId: string, key: string, id?: string) =>
      roles.find(
        (r) => r.tenantId === tenantId && r.key === key && (id === undefined || r['_id'] === id),
      ),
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

  it('writes to the SYSTEM document when a custom role shares its key, not whichever came first', async () => {
    // F1. `RoleSchema`'s unique {tenantId, key} index should make this
    // unreachable — but `mongoose.module.ts` ships `reportIndexBuildFailures`
    // precisely because index builds fail silently here, and `roles` is a
    // brand-new collection whose unique index may not be built on production
    // yet. If the write re-resolves its target by `key`, the driver's document
    // order decides which document is written: here the custom `admin` is
    // returned first, so a key-based lookup grants IT the four new permissions
    // and leaves the real system admin short.
    const { db, seedTenant, seedRole, getRole, updateOne } = fakeDb();
    seedTenant('t1');
    // Custom first — this is what a `find(r => r.key === 'admin')` would hit.
    seedRole('t1', 'admin', {
      _id: 't1:admin:custom',
      isSystem: false,
      permissions: ['issue.read'],
    });
    seedRole('t1', 'admin', {
      _id: 't1:admin:system',
      permissions: adminDefaults.filter((p) => !NEW_FOUR.includes(p)),
    });
    for (const def of DEFAULT_ROLES.filter((d) => d.key !== 'admin')) {
      seedRole('t1', def.key, { permissions: [...new Set(def.permissions)] });
    }

    const res = await run(db, { apply: true });

    expect(updateOne).toHaveBeenCalledTimes(1);
    expect(updateOne).toHaveBeenCalledWith({ _id: 't1:admin:system' }, expect.anything());
    expect(res.updated).toBe(1);

    const system = getRole('t1', 'admin', 't1:admin:system') as { permissions: string[] };
    expect(new Set(system.permissions)).toEqual(new Set(adminDefaults));

    const custom = getRole('t1', 'admin', 't1:admin:custom') as { permissions: string[] };
    expect(custom.permissions).toEqual(['issue.read']);
  });

  it('skips an isSystem role whose key is not in DEFAULT_ROLES', async () => {
    // F4. A system-flagged document for a key the catalogue no longer names
    // (a renamed or retired role) has no `def` to compare against — it must be
    // left entirely alone rather than compared to some other role's set.
    const { db, seedTenant, seedRole, getRole, updateOne } = fakeDb();
    seedTenant('t1');
    seedRole('t1', 'legacy-owner', { isSystem: true, permissions: ['issue.read'] });
    for (const def of DEFAULT_ROLES) {
      seedRole('t1', def.key, { permissions: [...new Set(def.permissions)] });
    }

    const res = await run(db, { apply: true });

    expect(updateOne).not.toHaveBeenCalled();
    expect(res.topUps).toEqual([]);
    expect(res.updated).toBe(0);
    expect(getRole('t1', 'legacy-owner')).toMatchObject({ permissions: ['issue.read'] });
  });

  it('counts writes the driver actually made, not attempts', async () => {
    // F2. An operator reads `Topped up N` as "N documents changed". If the
    // update matched nothing (a concurrent delete, a filter that missed), the
    // count must not include it, and the addition must not be reported as
    // applied.
    const f = seedAllButNewFour();
    f.updateOne.mockResolvedValue({ matchedCount: 0, modifiedCount: 0 });

    const res = await run(f.db, { apply: true });

    expect(f.updateOne).toHaveBeenCalled();
    expect(res.updated).toBe(0);
    expect(res.topUps).toEqual([]);
    expect(res.unapplied.length).toBeGreaterThan(0);
  });

  it('carries the partial result on the error when a write fails mid-run', async () => {
    // F3. Three tenants, tenant 2 throws. The operator must still be able to
    // learn that tenant 1 was topped up — without re-running the dry run.
    const f = seedAllButNewFour();
    f.seedTenant('t2');
    f.seedTenant('t3');
    for (const id of ['t2', 't3']) {
      for (const def of DEFAULT_ROLES) {
        f.seedRole(id, def.key, {
          permissions: [...new Set(def.permissions)].filter((p) => !NEW_FOUR.includes(p)),
        });
      }
    }
    const real = f.updateOne.getMockImplementation()!;
    f.updateOne.mockImplementation(async (filter: { _id?: string }, update: never) => {
      if (String(filter._id).startsWith('t2:')) throw new Error('write failed on tenant 2');
      return real(filter, update);
    });

    const err = await run(f.db, { apply: true }).then(
      () => null,
      (e: Error & { partial?: RunResult }) => e,
    );

    expect(err).toBeInstanceOf(Error);
    expect(err!.partial).toBeDefined();
    // Tenant 1 finished; tenant 2 threw on its first write, tenant 3 never ran.
    expect(err!.partial!.updated).toBeGreaterThan(0);
    expect(err!.partial!.topUps).toHaveLength(err!.partial!.updated);
    expect(err!.partial!.topUps.every((t) => t.tenantId === 't1')).toBe(true);
    expect(err!.partial!.tenantsScanned).toBe(3);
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
