import { isPermission, Permission } from './permission.js';
import { log, reason } from './log.js';

/**
 * How this server answers "what may this person do?".
 *
 * It used to answer from the JWT's `role` string against a hardcoded
 * `{admin, tester, product}` set. That mirrored the API's old
 * `@Roles(...)` decorator, and stopped being true the moment the API moved to
 * `@Requires(Permission.DOC_WRITE)` and let a tenant edit what each role
 * holds. The two consequences were both silent: a custom role holding
 * `doc.write` was read-only here, and a seeded role *stripped* of `doc.write`
 * kept writing through the CRDT — with `mirror.ts` persisting it.
 *
 * So the resolution is the same two reads the API's `PermissionResolver` makes:
 * the user's `role` is a key into its tenant's `roles`, and that document holds
 * the permission list. Same documents, same answer. The permission *names* come
 * from `permission.ts`, copied verbatim from the API's catalogue under
 * `npm run sync -- --check`, so the strings cannot drift either.
 */

/**
 * The two lookups resolution needs. Declared here and implemented in
 * `mongo.ts` (`mongoPermissionSource`) so this module imports no database and
 * no environment — the fail-closed logic below is the part worth testing, and
 * it stays testable without either.
 */
export interface PermissionSource {
  findRoleKey(tenantId: string, userId: string): Promise<string | null>;
  findPermissions(tenantId: string, roleKey: string): Promise<string[] | null>;
}

/** Matches the API's `PERMISSION_CACHE_TTL_MS`. */
export const PERMISSION_CACHE_TTL_MS = 30_000;

/**
 * A genuinely immutable view over a Set.
 *
 * `Object.freeze(set)` does **not** do this: a Set's entries live in internal
 * slots, not in own properties, so `freeze` leaves `.add()` working and the
 * "frozen" set is frozen in name only. One cached entry is shared by every
 * caller for the life of its TTL, so a single `.add()` would hand the whole
 * process a permission nobody granted. Exposing only the read half removes the
 * method rather than trusting the type system to hide it.
 */
function readonlySet<T>(inner: Set<T>): ReadonlySet<T> {
  return {
    has: (value: T) => inner.has(value),
    get size() {
      return inner.size;
    },
    keys: () => inner.keys(),
    values: () => inner.values(),
    entries: () => inner.entries(),
    forEach: (fn, thisArg?: unknown) => inner.forEach(fn, thisArg),
    [Symbol.iterator]: () => inner[Symbol.iterator](),
  };
}

const DENY: ReadonlySet<Permission> = readonlySet(new Set<Permission>());

interface CacheEntry {
  at: number;
  perms: ReadonlySet<Permission>;
}

/**
 * Resolves a caller's permissions, fail-closed on every branch — a missing id,
 * an absent user, an unknown role key, or a database that threw all answer
 * "holds nothing", because the alternative to an answer here is unauthorized
 * editing.
 *
 * Denials are deliberately **not** cached: an admin who has just fixed a role
 * should not wait out a TTL, and a denial is cheap to recompute.
 */
export function createPermissionReader(
  source: PermissionSource,
  ttlMs: number = PERMISSION_CACHE_TTL_MS,
): (tenantId: string, userId: string) => Promise<ReadonlySet<Permission>> {
  const cache = new Map<string, CacheEntry>();

  return async function read(tenantId, userId) {
    if (!tenantId || !userId) {
      log.warn('permission lookup without ids — denying all', { tenantId, userId });
      return DENY;
    }

    const key = `${tenantId}:${userId}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.perms;

    let roleKey: string | null;
    try {
      roleKey = await source.findRoleKey(tenantId, userId);
    } catch (error) {
      log.warn('role key lookup failed — denying all', { userId, error: reason(error) });
      return DENY;
    }
    if (!roleKey) {
      log.warn('no role key for user — denying all', { tenantId, userId });
      return DENY;
    }

    let granted: string[] | null;
    try {
      granted = await source.findPermissions(tenantId, roleKey);
    } catch (error) {
      log.warn('role lookup failed — denying all', { roleKey, error: reason(error) });
      return DENY;
    }
    if (!granted) {
      log.warn('unknown role key — denying all', { tenantId, userId, roleKey });
      return DENY;
    }

    // `isPermission` drops anything not in the catalogue: a stale or hand-edited
    // role document cannot introduce a permission this build has never heard of.
    const perms = readonlySet(new Set(granted.filter(isPermission)));
    cache.set(key, { at: Date.now(), perms });
    return perms;
  };
}

/** May this caller open a doc page at all? */
/**
 * The user lookup every permission read starts from. Same rule as the API's
 * `PermissionUserAdapter`: a suspended account (`isActive: false`) has no role,
 * so it resolves to no permissions and cannot open — or keep writing to — a
 * doc page. `$ne: false`, never `true`: users written before the field existed
 * carry none and must still match.
 */
export function activeUserFilter(tenantId: string, userId: string) {
  return { _id: userId, tenantId, isActive: { $ne: false } } as const;
}

export function mayReadDocs(perms: ReadonlySet<string>): boolean {
  return perms.has(Permission.DOC_READ);
}

/**
 * May this caller change a doc page's body? The API gates
 * `PATCH /docs/:id/pages/:pageId` on exactly this, and a CRDT edit reaches the
 * same field through `mirror.ts`, so the two must ask the same question.
 */
export function mayWriteDocs(perms: ReadonlySet<string>): boolean {
  return perms.has(Permission.DOC_WRITE);
}
