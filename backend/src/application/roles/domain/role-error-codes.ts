/**
 * Stable, machine-readable names for the rejections a client has to *say*
 * something about — same shape as `team-error-codes.ts`.
 *
 * This file is deliberately minimal: Task 4b only needs `ROLE_NOT_FOUND` (a
 * user assigned a role key that doesn't exist in their tenant). Task 6 (roles
 * CRUD) extends this same map with the rest of the roles rejections — it must
 * not shrink or rename what's here.
 */
export const ROLE_NOT_FOUND = 'Role not found';

export const ROLE_ERRORS = {
  NOT_FOUND: 'ROLE_NOT_FOUND',
} as const;

export type RoleErrorCodeValue = (typeof ROLE_ERRORS)[keyof typeof ROLE_ERRORS];

/** Keyed by the message each rule fails with, so the two can never disagree. */
const CODE_BY_MESSAGE: Record<string, RoleErrorCodeValue> = {
  [ROLE_NOT_FOUND]: ROLE_ERRORS.NOT_FOUND,
};

/**
 * The error body for a rejected role-related write: always the message, plus
 * a `code` when the rejection is one a client can translate.
 */
export function roleErrorBody(message: string): { message: string; code?: string } {
  const code = CODE_BY_MESSAGE[message];
  return code ? { message, code } : { message };
}
