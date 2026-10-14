import { Inject, Injectable, Logger } from '@nestjs/common';
import { IPermissionResolver, Permission } from '@core/interfaces';
import { IRoleRepository, ROLE_REPOSITORY } from '@application/roles/repositories/role.repository';
import { IPermissionUserPort, PERMISSION_USER_PORT } from './permission-user.port';

/** Cache lifetime for a resolved permission set. See `PermissionResolver` for why. */
export const PERMISSION_CACHE_TTL_MS = 30_000;

interface CacheEntry {
  at: number;
  perms: Set<Permission>;
}

/**
 * A fresh, empty permission set for a fail-closed resolution. `Object.freeze`
 * on a `Set` only freezes its *properties* — the internal slots `.add()`/
 * `.delete()` mutate are untouched, so a frozen shared instance would still
 * let a caller mutate it (and corrupt every other cached fail-closed entry).
 * Returning a new `Set` per call is what actually makes each resolution
 * independent.
 */
function emptyPermissionSet(): Set<Permission> {
  return new Set<Permission>();
}

/**
 * Resolves what a user may do, right now, from the database — never from the
 * JWT. `JwtPayload` carries `role`, but tokens live 7 days with no refresh
 * path (`JWT_EXPIRES_IN=7d`); trusting the token would delay an admin's role
 * edit by up to a week. So every call re-derives the user's role key via
 * `IPermissionUserPort` and looks up that role's permissions via
 * `IRoleRepository`, behind a short in-memory cache so a request storm
 * doesn't turn into a repository storm.
 *
 * **Fails closed.** An unknown role key, or a user that no longer exists,
 * resolves to an empty permission set — never a permissive default.
 *
 * **Cache is process-local.** `invalidateUser`/`invalidateTenant` only clear
 * this process's `Map`; in a multi-instance deployment another instance can
 * keep serving a stale (over-broad, or now-revoked) set until its own copy
 * expires. `PERMISSION_CACHE_TTL_MS` (30s) is the real cross-instance bound —
 * invalidation is a same-process optimization on top of it, not a substitute
 * for it.
 */
@Injectable()
export class PermissionResolver implements IPermissionResolver {
  private readonly logger = new Logger(PermissionResolver.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    @Inject(PERMISSION_USER_PORT) private readonly users: IPermissionUserPort,
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
  ) {}

  async permissionsFor(tenantId: string, userId: string): Promise<Set<Permission>> {
    // Structural tenant boundary: Mongoose strips `undefined` filter keys, so
    // a principal missing either id would make `findByKey` match another
    // tenant's role of the same key. Unreachable today (`JwtPayload` always
    // carries both), but fail closed rather than rely on that staying true.
    if (!tenantId || !userId) {
      this.logger.warn(
        `Missing tenantId or userId (tenant=${tenantId || '<empty>'}, user=${userId || '<empty>'}) — denying all`,
      );
      return emptyPermissionSet();
    }

    const cacheKey = `${tenantId}:${userId}`;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.at < PERMISSION_CACHE_TTL_MS) {
      return cached.perms;
    }

    const perms = await this.resolve(tenantId, userId);
    this.cache.set(cacheKey, { at: Date.now(), perms });
    return perms;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async can(
    tenantId: string,
    userId: string,
    permission: Permission,
    _scope?: string,
  ): Promise<boolean> {
    // `_scope` is accepted and deliberately ignored — it reserves the call
    // shape for per-team scoping later without touching every call site.
    const perms = await this.permissionsFor(tenantId, userId);
    return perms.has(permission);
  }

  invalidateUser(tenantId: string, userId: string): void {
    this.cache.delete(`${tenantId}:${userId}`);
  }

  invalidateTenant(tenantId: string): void {
    const prefix = `${tenantId}:`;
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
  }

  /**
   * The permissions a role key carries, for an audience that is a role rather
   * than a person (a webhook's channel). Not cached; empty — deny all — when
   * the role is gone or can't be loaded.
   */
  async permissionsForRole(tenantId: string, roleKey: string): Promise<Set<Permission>> {
    if (!tenantId || !roleKey) return emptyPermissionSet();
    try {
      const role = await this.roles.findByKey(tenantId, roleKey);
      return role ? new Set(role.permissions as Permission[]) : emptyPermissionSet();
    } catch {
      return emptyPermissionSet();
    }
  }

  /**
   * The display name of a role key, or null when the tenant has no such role.
   * Not cached and not an authorization answer — it labels the role a person
   * is on, and tells them when that role is gone.
   */
  async roleNameFor(tenantId: string, roleKey: string): Promise<string | null> {
    try {
      return (await this.roles.findByKey(tenantId, roleKey))?.name ?? null;
    } catch {
      return null;
    }
  }

  private async resolve(tenantId: string, userId: string): Promise<Set<Permission>> {
    let roleKey: string | null;
    try {
      roleKey = await this.users.findRoleKey(tenantId, userId);
    } catch (err) {
      this.logger.error(
        `Failed to look up role key (tenant=${tenantId}, user=${userId}) — denying all`,
        err instanceof Error ? err.stack : String(err),
      );
      return emptyPermissionSet();
    }

    if (!roleKey) {
      this.logger.warn(`No role key for user (tenant=${tenantId}, user=${userId}) — denying all`);
      return emptyPermissionSet();
    }

    let role;
    try {
      role = await this.roles.findByKey(tenantId, roleKey);
    } catch (err) {
      this.logger.error(
        `Failed to load role "${roleKey}" (tenant=${tenantId}, user=${userId}) — denying all`,
        err instanceof Error ? err.stack : String(err),
      );
      return emptyPermissionSet();
    }

    if (!role) {
      this.logger.warn(
        `Unknown role key "${roleKey}" (tenant=${tenantId}, user=${userId}) — denying all`,
      );
      return emptyPermissionSet();
    }

    return new Set(role.permissions as Permission[]);
  }
}
