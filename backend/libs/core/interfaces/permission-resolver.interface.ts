import { Permission } from './permission.enum';

/**
 * Injection token for {@link IPermissionResolver}.
 *
 * Core owns this *contract*; the implementation lives in
 * `src/application/permissions/permission-resolver.service.ts` and is bound
 * to this token by `PermissionModule`, which is `@Global()` and exports it.
 * That inversion is the point: `libs/core` must not import `@application/*`,
 * so the guard — which lives in core — depends on the token, never on the
 * concrete class.
 *
 * **Never inject this `@Optional()`.** An optional dependency on an
 * authorization check is fail-open: a missing provider would make the check
 * evaluate to "no service, so allow". A required injection of an unbound
 * token fails loudly at boot instead, which is the behaviour we want.
 */
export const PERMISSION_RESOLVER = Symbol('PERMISSION_RESOLVER');

/**
 * Resolves what a user may do, right now, from the database — never from the
 * JWT (tokens live 7 days with no refresh path, so trusting one would delay
 * an admin's role edit by up to a week).
 *
 * Every implementation must **fail closed**: a missing tenant or user id, a
 * repository throw at either lookup, a missing role key, or an unknown role
 * key all resolve to a freshly allocated empty permission set — never a
 * permissive default, and never a shared instance a caller could mutate.
 */
export interface IPermissionResolver {
  /** The user's full permission set, resolved from the database. */
  permissionsFor(tenantId: string, userId: string): Promise<Set<Permission>>;

  /**
   * Whether the user holds `permission`. `scope` is accepted and currently
   * ignored — it reserves the call shape for per-team scoping later without
   * touching every call site.
   */
  can(tenantId: string, userId: string, permission: Permission, scope?: string): Promise<boolean>;

  /** Drop this process's cached set for one user. */
  invalidateUser(tenantId: string, userId: string): void;

  /** Drop this process's cached sets for every user of one tenant. */
  invalidateTenant(tenantId: string): void;
}
