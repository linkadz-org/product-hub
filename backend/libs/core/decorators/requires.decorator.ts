import { SetMetadata } from '@nestjs/common';
import { Permission } from '@core/interfaces';

export const REQUIRES_KEY = 'requires';

/**
 * Restricts a route to callers holding every listed permission (AND, not
 * OR), enforced by {@link PermissionGuard}.
 */
export const Requires = (...perms: Permission[]) => SetMetadata(REQUIRES_KEY, perms);
