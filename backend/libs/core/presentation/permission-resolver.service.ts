import { Inject, Injectable, Logger } from '@nestjs/common';
import { Permission } from '@core/interfaces';
import { IRoleRepository, ROLE_REPOSITORY } from '@application/roles/repositories/role.repository';
import { IPermissionUserPort, PERMISSION_USER_PORT } from './permission-user.port';

/** Cache lifetime for a resolved permission set. See `PermissionResolver` for why. */
export const PERMISSION_CACHE_TTL_MS = 30_000;

interface CacheEntry {
  at: number;
  perms: Set<Permission>;
}

const EMPTY: Set<Permission> = new Set();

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
export class PermissionResolver {
  private readonly logger = new Logger(PermissionResolver.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    @Inject(PERMISSION_USER_PORT) private readonly users: IPermissionUserPort,
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
  ) {}

  async permissionsFor(tenantId: string, userId: string): Promise<Set<Permission>> {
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

  private async resolve(tenantId: string, userId: string): Promise<Set<Permission>> {
    const roleKey = await this.users.findRoleKey(tenantId, userId);
    if (!roleKey) {
      this.logger.warn(`No role key for user (tenant=${tenantId}, user=${userId}) — denying all`);
      return EMPTY;
    }

    const role = await this.roles.findByKey(tenantId, roleKey);
    if (!role) {
      this.logger.warn(
        `Unknown role key "${roleKey}" (tenant=${tenantId}, user=${userId}) — denying all`,
      );
      return EMPTY;
    }

    return new Set(role.permissions as Permission[]);
  }
}
