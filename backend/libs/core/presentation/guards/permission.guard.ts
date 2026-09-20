import { CanActivate, ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  IPermissionResolver,
  PERMISSION_RESOLVER,
  Permission,
  Role,
} from '@core/interfaces';
import { AUTHENTICATED_ONLY_KEY } from '@core/decorators/authenticated-only.decorator';
import { IS_PUBLIC_KEY } from '@core/decorators/public.decorator';
import { REQUIRES_ANY_KEY } from '@core/decorators/requires-any.decorator';
import { REQUIRES_KEY } from '@core/decorators/requires.decorator';
import { ROLES_KEY } from '@core/decorators/roles.decorator';

/**
 * The shape a denial leaves on the request object, for {@link AllExceptionsFilter}
 * to fold into the 403 body it renders for Nest's own generic `ForbiddenException`
 * (`canActivate` returning `false` gives the guards pipeline no way to carry a
 * custom body — see `router-execution-context.js` — so this is the handoff).
 */
export interface PermissionDenial {
  permission?: Permission;
  code: 'PERMISSION_DENIED' | 'NOT_AUTHENTICATED' | 'ROLE_DENIED';
}

/**
 * The global authorization guard. Decides, in order:
 *
 * 1. `@Public()` → allow immediately, before anything else — a later change
 *    flips the final fallback (5) to deny, and every public route depends on
 *    this step running first.
 * 2. `@Requires(...)` → every listed permission must be held (AND), checked
 *    against {@link IPermissionResolver}. A route may additionally (or
 *    instead) carry `@RequiresAny(...)`, which admits a caller holding **at
 *    least one** of its permissions — opt-in per route, for the routes that
 *    then narrow their result to the subset the caller may read (see
 *    `RequiresAny`). Both apply when both are present.
 * 3. else `@AuthenticatedOnly()` → allow if and only if there is an
 *    authenticated user — checked before legacy `@Roles` because a bare
 *    "logged in" declaration is meant to be simpler than a role check, not
 *    to override it.
 * 4. else `@Roles(...)` → legacy role-name check, identical to the old
 *    `RolesGuard`.
 * 5. else → **deny**. A route that declares nothing is not a public route;
 *    it is an undeclared one, and the only safe reading of an undeclared
 *    route is that nobody may call it. The boot check
 *    (`assert-route-access.ts`) is the pair to this step: it refuses to start
 *    the app outside production when any route would land here, so a missing
 *    declaration is caught at boot rather than as a 403 in production.
 *
 * Metadata is always read from both the handler and the class, matching the
 * old `RolesGuard` — several controllers decorate at class level only.
 *
 * `backend/test/permissions-parity.spec.ts`'s `decideVerdict` hand-mirrors
 * this decision order against every route; keep the two in step.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  private readonly logger = new Logger(PermissionGuard.name);

  constructor(
    private readonly reflector: Reflector,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open — a missing provider would make the
    // check evaluate to "no service, so allow". Unbound, this fails loudly
    // at boot instead.
    @Inject(PERMISSION_RESOLVER) private readonly permissionResolver: IPermissionResolver,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requires = this.reflector.getAllAndOverride<Permission[]>(REQUIRES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const requiresAny = this.reflector.getAllAndOverride<Permission[]>(REQUIRES_ANY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context
      .switchToHttp()
      .getRequest<{
        user?: { userId?: string; tenantId?: string; role?: Role };
        method?: string;
        originalUrl?: string;
        url?: string;
        permissionDenial?: PermissionDenial;
      }>();
    const { user } = request;

    // A brand-new authorization system whose 403s name no user, no route, and
    // no permission is not operable — a tenant reporting "the buttons don't
    // work" would otherwise leave nothing in the logs and nothing in the
    // response to act on.
    const deny = (denial: PermissionDenial): false => {
      this.logger.warn({
        message: 'Permission denied',
        userId: user?.userId,
        tenantId: user?.tenantId,
        permission: denial.permission,
        method: request.method,
        path: request.originalUrl ?? request.url,
      });
      // `canActivate` returning `false` gives Nest's own guards pipeline no
      // way to carry a custom body (it always throws a bare, generic
      // `ForbiddenException('Forbidden resource')` — see
      // `router-execution-context.js`), so the denial detail is handed off
      // via the request object for `AllExceptionsFilter` to fold into that
      // response's body once Nest throws it.
      request.permissionDenial = denial;
      return false;
    };

    const hasAll = (requires?.length ?? 0) > 0;
    const hasAny = (requiresAny?.length ?? 0) > 0;
    if (hasAll || hasAny) {
      if (!user) {
        return deny({ code: 'NOT_AUTHENTICATED' });
      }
      const held = async (permission: Permission): Promise<boolean> =>
        this.permissionResolver.can(user.tenantId, user.userId, permission, undefined);

      for (const permission of requires ?? []) {
        // eslint-disable-next-line no-await-in-loop
        if (!(await held(permission))) {
          return deny({ code: 'PERMISSION_DENIED', permission });
        }
      }

      if (hasAny) {
        let anyHeld = false;
        for (const permission of requiresAny as Permission[]) {
          // eslint-disable-next-line no-await-in-loop
          if (await held(permission)) {
            anyHeld = true;
            break;
          }
        }
        if (!anyHeld) {
          // Name the first of the set: a denial that names nothing is not
          // operable, and any one of them would have admitted the caller.
          return deny({ code: 'PERMISSION_DENIED', permission: (requiresAny as Permission[])[0] });
        }
      }
      return true;
    }

    const authenticatedOnly = this.reflector.getAllAndOverride<boolean>(AUTHENTICATED_ONLY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (authenticatedOnly) {
      if (!user) {
        return deny({ code: 'NOT_AUTHENTICATED' });
      }
      return true;
    }

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (roles && roles.length > 0) {
      if (!user || !roles.includes(user.role)) {
        return deny({ code: 'ROLE_DENIED' });
      }
      return true;
    }

    // Deny by default. Reaching here means the route declared no access
    // control at all — which the boot check will not let happen outside
    // production — so this is a wiring bug, not a caller's fault. Say so
    // separately from the ordinary permission denial above, because the fix
    // is a decorator on a controller and not a role edit for the user.
    this.logger.error({
      message: 'Route declares no access control — denying by default',
      method: request.method,
      path: request.originalUrl ?? request.url,
    });
    return deny({ code: 'PERMISSION_DENIED' });
  }
}
