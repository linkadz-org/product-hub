import { SetMetadata } from '@nestjs/common';
import { Permission } from '@core/interfaces';

export const REQUIRES_ANY_KEY = 'requires_any';

/**
 * Restricts a route to callers holding **at least one** of the listed
 * permissions (OR), enforced by {@link PermissionGuard} alongside — not
 * instead of — `@Requires`.
 *
 * Opt-in per route, deliberately: `@Requires` stays AND everywhere. This
 * exists for the one shape AND cannot express — a route that serves two
 * kinds of thing behind two permissions (`GET /issues` serves tasks under
 * `issue.read.task` and bugs under `issue.read.bug`). Such a route admits a
 * caller holding either and then **narrows what it returns** to the subset
 * they may read; without that narrowing, OR at the door is a hole, not a
 * feature.
 */
export const RequiresAny = (...perms: Permission[]) => SetMetadata(REQUIRES_ANY_KEY, perms);
