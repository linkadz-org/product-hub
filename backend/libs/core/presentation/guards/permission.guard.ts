import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Permission, Role } from '@core/interfaces';
import { IS_PUBLIC_KEY } from '@core/decorators/public.decorator';
import { REQUIRES_KEY } from '@core/decorators/requires.decorator';
import { ROLES_KEY } from '@core/decorators/roles.decorator';
import { PermissionResolver } from '@core/presentation/permission-resolver.service';

/**
 * The global authorization guard. Decides, in order:
 *
 * 1. `@Public()` → allow immediately, before anything else — a later change
 *    flips the final fallback (4) to deny, and every public route depends on
 *    this step running first.
 * 2. `@Requires(...)` → every listed permission must be held (AND), checked
 *    against {@link PermissionResolver}.
 * 3. else `@Roles(...)` → legacy role-name check, identical to the old
 *    `RolesGuard`.
 * 4. else → allow (unchanged for now; a later change flips this to deny).
 *
 * Metadata is always read from both the handler and the class, matching the
 * old `RolesGuard` — several controllers decorate at class level only.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissionResolver: PermissionResolver,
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

    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: { userId?: string; tenantId?: string; role?: Role } }>();

    if (requires && requires.length > 0) {
      if (!user) {
        return false;
      }
      for (const permission of requires) {
        // eslint-disable-next-line no-await-in-loop
        const allowed = await this.permissionResolver.can(
          user.tenantId,
          user.userId,
          permission,
          undefined,
        );
        if (!allowed) {
          return false;
        }
      }
      return true;
    }

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (roles && roles.length > 0) {
      return !!user && roles.includes(user.role);
    }

    return true;
  }
}
