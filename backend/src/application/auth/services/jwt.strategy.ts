import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { JwtPayload, Role } from '@core/interfaces';
import { ITenantRepository } from '@application/tenants/repositories/tenant.repository';
import { IPermissionUserPort, PERMISSION_USER_PORT } from '@application/permissions/permission-user.port';
import { jwtConstants } from '../constants';
import { fileSessionToken } from '../file-session';

/** How long a tenant's status — and a user's role — is trusted before it's re-read. */
const STATUS_TTL_MS = 30_000;

/**
 * Validates the bearer token and returns the payload that becomes `request.user`.
 * Registered under the name 'jwt', which the global {@link JwtAuthGuard} uses.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  /** tenantId → { suspended, expires } — see {@link isSuspended}. */
  private readonly statusCache = new Map<string, { suspended: boolean; expires: number }>();
  /** `${tenantId}:${userId}` → { role, expires } — see {@link currentRole}. */
  private readonly roleCache = new Map<string, { role: string; expires: number }>();

  constructor(
    @Inject(ITenantRepository) private readonly tenants: ITenantRepository,
    @Inject(PERMISSION_USER_PORT) private readonly users: IPermissionUserPort,
  ) {
    super({
      // The bearer header, or — on a file read only — the session cookie an
      // `<img>` tag carries for it (see `file-session.ts`).
      jwtFromRequest: ExtractJwt.fromExtractors([
        ExtractJwt.fromAuthHeaderAsBearerToken(),
        (req) => fileSessionToken(req),
      ]),
      ignoreExpiration: false,
      secretOrKey: jwtConstants.secret,
    });
  }

  async validate(payload: JwtPayload): Promise<JwtPayload> {
    if (payload.tenantId && (await this.isSuspended(payload.tenantId))) {
      throw new UnauthorizedException('This workspace is suspended');
    }
    const role = await this.currentRole(payload.tenantId, payload.userId);
    return {
      userId: payload.userId,
      tenantId: payload.tenantId,
      email: payload.email,
      name: payload.name,
      role,
    };
  }

  /**
   * Tokens live for days, so checking suspension only at login would leave a
   * suspended workspace working for the rest of the week. Checking it here makes
   * suspension bite mid-session; the 30-second memo keeps that from costing a
   * database read on every single request. The trade-off is the one worth
   * stating: suspending a workspace takes effect within 30 seconds, not instantly.
   */
  private async isSuspended(tenantId: string): Promise<boolean> {
    const now = Date.now();
    const cached = this.statusCache.get(tenantId);
    if (cached && cached.expires > now) return cached.suspended;

    const tenant = await this.tenants.findById(tenantId);
    // A token for a tenant that no longer exists isn't "suspended" — leaving it
    // false keeps deletion semantics out of this check.
    const suspended = tenant?.isSuspended ?? false;
    this.statusCache.set(tenantId, { suspended, expires: now + STATUS_TTL_MS });
    return suspended;
  }

  /**
   * `PermissionResolver`/`PermissionGuard` never trust `payload.role` — they
   * re-derive it from the roles collection on every request. But roughly
   * twenty other call sites across the app (API keys, issues, comments,
   * activity, saved views) still branch on `auth.role` read straight off this
   * payload for ADMIN/PRODUCT overrides, and a 7-day token with no refresh
   * path means a demoted admin would keep those overrides for up to a week.
   * Same shape as {@link isSuspended}: a 30-second memo makes a role change
   * bite mid-session without a database read on every request — the two
   * caches are one pattern, applied to the two token fields that go stale.
   */
  private async currentRole(tenantId: string, userId: string): Promise<Role> {
    const now = Date.now();
    const key = `${tenantId}:${userId}`;
    const cached = this.roleCache.get(key);
    if (cached && cached.expires > now) return cached.role as Role;

    const role = await this.users.findRoleKey(tenantId, userId);
    // Unlike a suspended tenant, a token whose user no longer exists must not
    // be allowed through with some fallback role — fail closed the same way
    // an unknown/garbled token would.
    if (role === null) {
      throw new UnauthorizedException('User no longer exists');
    }
    this.roleCache.set(key, { role, expires: now + STATUS_TTL_MS });
    return role as Role;
  }
}
