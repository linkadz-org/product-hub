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

export const RoleErrorCode = {
  NOT_FOUND: 'ROLE_NOT_FOUND',
} as const;

export type RoleErrorCodeValue = (typeof RoleErrorCode)[keyof typeof RoleErrorCode];

/** Keyed by the message each rule fails with, so the two can never disagree. */
const CODE_BY_MESSAGE: Record<string, RoleErrorCodeValue> = {
  [ROLE_NOT_FOUND]: RoleErrorCode.NOT_FOUND,
};

/**
 * The error body for a rejected role-related write: always the message, plus
 * a `code` when the rejection is one a client can translate. Fed straight to
 * `BadRequestException`, whose object form is passed through by
 * `AllExceptionsFilter` (which copies `code` onto the envelope) — the same
 * path `teamErrorBody` uses.
 */
export function roleErrorBody(message: string): { message: string; code?: string } {
  const code = CODE_BY_MESSAGE[message];
  return code ? { message, code } : { message };
}
