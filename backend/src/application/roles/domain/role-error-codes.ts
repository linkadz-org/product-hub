/**
 * Stable, machine-readable names for the rejections a client has to *say*
 * something about — same shape as `team-error-codes.ts`.
 *
 * This file started minimal: Task 4b only needed `ROLE_NOT_FOUND` (a user
 * assigned a role key that doesn't exist in their tenant). Task 6 (roles CRUD)
 * extends this same map with the rest of the roles rejections — it must not
 * shrink or rename what's here.
 */
export const ROLE_NOT_FOUND = 'Role not found';

export const RoleErrorCode = {
  NOT_FOUND: 'ROLE_NOT_FOUND',
  LAST_ADMIN: 'ROLE_LAST_ADMIN',
  SYSTEM_LOCKED: 'ROLE_SYSTEM_LOCKED',
  IN_USE: 'ROLE_IN_USE',
  REPLACEMENT_NOT_FOUND: 'ROLE_REPLACEMENT_NOT_FOUND',
  KEY_TAKEN: 'ROLE_KEY_TAKEN',
  KEY_INVALID: 'ROLE_KEY_INVALID',
  NAME_REQUIRED: 'ROLE_NAME_REQUIRED',
  UNKNOWN_PERMISSION: 'UNKNOWN_PERMISSION',
} as const;

export type RoleErrorCodeValue = (typeof RoleErrorCode)[keyof typeof RoleErrorCode];

/**
 * Same map, under the name Task 6's brief and tests use. Kept as a plain
 * alias (not a re-declared object) so the two names can never drift apart.
 */
export const ROLE_ERRORS = RoleErrorCode;

/**
 * Keyed by the message each rule fails with, so the two can never disagree.
 *
 * Two shapes feed this map:
 *  - `ROLE_NOT_FOUND` is a human sentence ('Role not found') distinct from its
 *    code ('ROLE_NOT_FOUND') — Task 4b's convention.
 *  - Everything Task 6 adds is thrown as a bare `Error(<CODE>)` (the message
 *    *is* the code string) — `RoleEntity`'s convention for `ROLE_KEY_INVALID`,
 *    `ROLE_NAME_REQUIRED` and `UNKNOWN_PERMISSION`, and `RoleUseCaseError`'s
 *    convention for the rest. Each entry below is therefore just that code
 *    mapped to itself, so `roleErrorBody` produces `{ message: code, code }`
 *    for all of them.
 */
const CODE_BY_MESSAGE: Record<string, RoleErrorCodeValue> = {
  [ROLE_NOT_FOUND]: RoleErrorCode.NOT_FOUND,
  [RoleErrorCode.LAST_ADMIN]: RoleErrorCode.LAST_ADMIN,
  [RoleErrorCode.SYSTEM_LOCKED]: RoleErrorCode.SYSTEM_LOCKED,
  [RoleErrorCode.IN_USE]: RoleErrorCode.IN_USE,
  [RoleErrorCode.REPLACEMENT_NOT_FOUND]: RoleErrorCode.REPLACEMENT_NOT_FOUND,
  [RoleErrorCode.KEY_TAKEN]: RoleErrorCode.KEY_TAKEN,
  [RoleErrorCode.KEY_INVALID]: RoleErrorCode.KEY_INVALID,
  [RoleErrorCode.NAME_REQUIRED]: RoleErrorCode.NAME_REQUIRED,
  [RoleErrorCode.UNKNOWN_PERMISSION]: RoleErrorCode.UNKNOWN_PERMISSION,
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

/**
 * Thrown by the roles use-cases (Task 6) for every rejection above. Carries
 * `code` as a real property — not just baked into `message` — so a caller (a
 * test, or the controller in Task 7) can read `error.code` directly without
 * re-deriving it through `roleErrorBody`.
 *
 * `RoleEntity` (Task 2) throws bare `Error(<CODE>)` instead — deliberately,
 * per that task's scope. The use-cases in `role.use-cases.ts` catch those
 * entity errors and re-throw them as `RoleUseCaseError`s with the same code,
 * so every rejection leaving this layer has `.code` set the same way,
 * whether it originated in the entity or in a use-case invariant.
 */
export class RoleUseCaseError extends Error {
  constructor(public readonly code: RoleErrorCodeValue, message: string = code) {
    super(message);
    this.name = 'RoleUseCaseError';
  }
}

/** Entity errors are bare `Error(<CODE>)` whose message is one of these three. */
const ENTITY_ERROR_CODES: readonly string[] = [
  RoleErrorCode.KEY_INVALID,
  RoleErrorCode.NAME_REQUIRED,
  RoleErrorCode.UNKNOWN_PERMISSION,
];

/**
 * R3: maps a `RoleEntity` rejection to a `RoleUseCaseError` carrying the same
 * stable code, so the HTTP layer emits a coded 400 instead of an unhandled
 * 500. Rethrows anything that isn't one of the entity's own error messages
 * unchanged — this is a translation, not a catch-all.
 */
export function toRoleUseCaseError(error: unknown): RoleUseCaseError {
  if (error instanceof Error && ENTITY_ERROR_CODES.includes(error.message)) {
    return new RoleUseCaseError(error.message as RoleErrorCodeValue);
  }
  throw error;
}
