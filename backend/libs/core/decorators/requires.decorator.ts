import { SetMetadata } from '@nestjs/common';
import { Permission } from '@core/interfaces';

export const REQUIRES_KEY = 'requires';

/**
 * Restricts a route to callers holding every listed permission (AND, not
 * OR), enforced by {@link PermissionGuard}. Takes precedence over a legacy
 * `@Roles(...)` on the same handler/class.
 */
export const Requires = (...perms: Permission[]) => SetMetadata(REQUIRES_KEY, perms);
