import { SetMetadata } from '@nestjs/common';

export const AUTHENTICATED_ONLY_KEY = 'authenticatedOnly';

/**
 * Declares that a route needs a signed-in caller and nothing more — typically
 * because it only ever touches the caller's own data.
 *
 * This is a declaration, not an omission: the boot-time route-access scan
 * counts it as declared, and it keeps working when the guard's final step
 * flips from allow to deny.
 */
export const AuthenticatedOnly = () => SetMetadata(AUTHENTICATED_ONLY_KEY, true);
