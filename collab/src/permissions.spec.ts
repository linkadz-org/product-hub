import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createPermissionReader,
  mayReadDocs,
  mayWriteDocs,
  type PermissionSource,
} from './permissions.js';
import { Permission } from './permission.js';

/**
 * A `PermissionSource` over plain maps, so these tests exercise the real
 * resolution and caching logic without a database. The Mongo-backed source is
 * a two-line projection over `users` and `roles` (see `mongoPermissionSource`);
 * what matters here is every fail-closed branch above it.
 */
function source(opts: {
  roleKey?: string | null;
  permissions?: string[] | null;
  throwOn?: 'roleKey' | 'permissions';
  countCalls?: { n: number };
}): PermissionSource {
  return {
    async findRoleKey(tenantId, userId) {
      if (opts.throwOn === 'roleKey') throw new Error('mongo down');
      if (opts.countCalls) opts.countCalls.n += 1;
      assert.ok(tenantId, 'source must never be asked with an empty tenantId');
      assert.ok(userId, 'source must never be asked with an empty userId');
      return opts.roleKey ?? null;
    },
    async findPermissions() {
      if (opts.throwOn === 'permissions') throw new Error('mongo down');
      return opts.permissions ?? null;
    },
  };
}

describe('doc gates read a permission set, never a role string', () => {
  it('grants write only on doc.write', () => {
    assert.equal(mayWriteDocs(new Set([Permission.DOC_WRITE])), true);
    assert.equal(mayWriteDocs(new Set([Permission.DOC_READ])), false);
    assert.equal(mayWriteDocs(new Set()), false);
  });

  it('grants read only on doc.read', () => {
    assert.equal(mayReadDocs(new Set([Permission.DOC_READ])), true);
    assert.equal(mayReadDocs(new Set([Permission.DOC_WRITE])), false);
    assert.equal(mayReadDocs(new Set()), false);
  });

  /**
   * The bug this whole module exists to fix: `admin`/`tester`/`product` were a
   * hardcoded set here, so an admin who revoked `doc.write` from Tester left
   * that role still able to write through the CRDT. A seeded role key must now
   * carry no weight of its own.
   */
  it('ignores the role key entirely — tester without doc.write cannot write', async () => {
    const read = createPermissionReader(
      source({ roleKey: 'tester', permissions: [Permission.DOC_READ] }),
    );
    const perms = await read('t1', 'u1');
    assert.equal(mayWriteDocs(perms), false);
    assert.equal(mayReadDocs(perms), true);
  });

  it('grants write to a custom role key that holds doc.write', async () => {
    const read = createPermissionReader(
      source({ roleKey: 'qa-lead', permissions: [Permission.DOC_READ, Permission.DOC_WRITE] }),
    );
    assert.equal(mayWriteDocs(await read('t1', 'u1')), true);
  });
});

describe('the reader fails closed on every branch', () => {
  it('denies all when tenantId is empty', async () => {
    const read = createPermissionReader(source({ roleKey: 'admin', permissions: ['doc.write'] }));
    assert.equal((await read('', 'u1')).size, 0);
  });

  it('denies all when userId is empty', async () => {
    const read = createPermissionReader(source({ roleKey: 'admin', permissions: ['doc.write'] }));
    assert.equal((await read('t1', '')).size, 0);
  });

  it('denies all when the user carries no role key', async () => {
    const read = createPermissionReader(source({ roleKey: null }));
    assert.equal((await read('t1', 'u1')).size, 0);
  });

  it('denies all when the role key matches no role in the tenant', async () => {
    const read = createPermissionReader(source({ roleKey: 'ghost', permissions: null }));
    assert.equal((await read('t1', 'u1')).size, 0);
  });

  it('denies all when the role lookup throws', async () => {
    const read = createPermissionReader(source({ roleKey: 'admin', throwOn: 'permissions' }));
    assert.equal((await read('t1', 'u1')).size, 0);
  });

  it('denies all when the user lookup throws', async () => {
    const read = createPermissionReader(source({ throwOn: 'roleKey' }));
    assert.equal((await read('t1', 'u1')).size, 0);
  });

  it('keeps unknown permission strings out of the resolved set', async () => {
    const read = createPermissionReader(
      source({ roleKey: 'admin', permissions: [Permission.DOC_READ, 'doc.write.evil', 'nonsense'] }),
    );
    const perms = await read('t1', 'u1');
    assert.deepEqual([...perms], [Permission.DOC_READ]);
  });
});

describe('caching', () => {
  it('serves a repeat lookup from cache within the TTL', async () => {
    const countCalls = { n: 0 };
    const read = createPermissionReader(
      source({ roleKey: 'admin', permissions: [Permission.DOC_WRITE], countCalls }),
      60_000,
    );
    await read('t1', 'u1');
    await read('t1', 'u1');
    assert.equal(countCalls.n, 1);
  });

  it('re-reads once the TTL has passed', async () => {
    const countCalls = { n: 0 };
    const read = createPermissionReader(
      source({ roleKey: 'admin', permissions: [Permission.DOC_WRITE], countCalls }),
      -1,
    );
    await read('t1', 'u1');
    await read('t1', 'u1');
    assert.equal(countCalls.n, 2);
  });

  it('never caches a denial, so a fixed role takes effect at once', async () => {
    const countCalls = { n: 0 };
    const read = createPermissionReader(source({ roleKey: null, countCalls }), 60_000);
    await read('t1', 'u1');
    await read('t1', 'u1');
    assert.equal(countCalls.n, 2);
  });

  it('keys the cache per user, not per tenant', async () => {
    const countCalls = { n: 0 };
    const read = createPermissionReader(
      source({ roleKey: 'admin', permissions: [Permission.DOC_WRITE], countCalls }),
      60_000,
    );
    await read('t1', 'u1');
    await read('t1', 'u2');
    assert.equal(countCalls.n, 2);
  });

  it('hands back a set a caller cannot mutate into the cache', async () => {
    const read = createPermissionReader(
      source({ roleKey: 'admin', permissions: [Permission.DOC_READ] }),
      60_000,
    );
    const first = await read('t1', 'u1');
    assert.throws(() => (first as Set<string>).add(Permission.DOC_WRITE));
    assert.equal(mayWriteDocs(await read('t1', 'u1')), false);
  });
});
