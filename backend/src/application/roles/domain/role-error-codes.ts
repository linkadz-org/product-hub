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
  SELF_REPLACEMENT: 'ROLE_SELF_REPLACEMENT',
  KEY_TAKEN: 'ROLE_KEY_TAKEN',
  KEY_INVALID: 'ROLE_KEY_INVALID',
  NAME_REQUIRED: 'ROLE_NAME_REQUIRED',
  UNKNOWN_PERMISSION: 'UNKNOWN_PERMISSION',
  ESCALATION: 'ROLE_ESCALATION',
  OUT_OF_REACH: 'ROLE_OUT_OF_REACH',
  SELF_CHANGE: 'ROLE_SELF_CHANGE',
} as const;

export type RoleErrorCodeValue = (typeof RoleErrorCode)[keyof typeof RoleErrorCode];

/**
 * Same map, under the name Task 6's brief and tests use. Kept as a plain
 * alias (not a re-declared object) so the two names can never drift apart.
 */
export const ROLE_ERRORS = RoleErrorCode;

/**
 * Human-English messages for the errors `role.use-cases.ts` throws itself
 * (as opposed to the three it catches from `RoleEntity` — see below). Same
 * convention as `team-error-codes.ts`/`team.use-cases.ts`: the frontend
 * renders `message` verbatim, so it must be a real sentence, not the code.
 * `LAST_ADMIN` gets two, because editing a role and deleting one are
 * different situations for the person reading the error.
 */
export const ROLE_LAST_ADMIN_ON_UPDATE =
  'This change would leave no role granting "Manage settings" to any user, ' +
  'locking the workspace out of its own settings. Keep this permission on ' +
  'the role, or make sure another role that grants it still has a member.';
export const ROLE_LAST_ADMIN_ON_DELETE =
  'Deleting this role would leave no role granting "Manage settings" to any ' +
  'user, locking the workspace out of its own settings. Choose a ' +
  'replacement role that still grants it to someone, or keep this role.';
export const ROLE_SYSTEM_LOCKED_MESSAGE = 'System roles cannot be deleted, only edited.';
export const ROLE_IN_USE_MESSAGE =
  'This role still has members. Provide a replacement role to move them to before deleting it.';
export const ROLE_REPLACEMENT_NOT_FOUND_MESSAGE = "The replacement role wasn't found in this workspace.";
export const ROLE_SELF_REPLACEMENT_MESSAGE =
  'A role cannot be its own replacement. Choose a different role to move its members to.';
export const ROLE_KEY_TAKEN_MESSAGE = 'A role with this key already exists.';
export const ROLE_SELF_CHANGE_MESSAGE =
  'You cannot change your own role. Ask another admin to make this change.';

/**
 * Nobody may grant a permission they do not hold themselves.
 *
 * `settings.manage` is one switch and it gates this whole screen, so without
 * this rule its holder could tick every box onto their own role — making the
 * catalogue describe two tiers of trust rather than forty-four. Phrased as
 * "cannot grant what you lack" rather than "cannot edit your own role" because
 * the latter still permits building a more powerful role for someone else.
 *
 * Takes the permission away: giving up access needs no privilege.
 */
export const roleEscalationMessage = (permissions: readonly string[]): string =>
  `You cannot grant a permission you do not hold yourself: ${permissions.join(', ')}. ` +
  'Ask someone who holds it to make this change.';

/**
 * Keyed by the message each rule fails with, so the two can never disagree.
 *
 * Two shapes feed this map:
 *  - `ROLE_NOT_FOUND` and the constants above are human sentences, distinct
 *    from their codes — Task 4b's convention, `team-error-codes.ts`'s
 *    convention.
 *  - The three `RoleEntity` rejections are thrown as bare `Error(<CODE>)`
 *    (the message *is* the code string) — deliberately, per Task 2's scope —
 *    so those three entries map each code to itself.
 */
const CODE_BY_MESSAGE: Record<string, RoleErrorCodeValue> = {
  [ROLE_NOT_FOUND]: RoleErrorCode.NOT_FOUND,
  [ROLE_LAST_ADMIN_ON_UPDATE]: RoleErrorCode.LAST_ADMIN,
  [ROLE_LAST_ADMIN_ON_DELETE]: RoleErrorCode.LAST_ADMIN,
  [ROLE_SYSTEM_LOCKED_MESSAGE]: RoleErrorCode.SYSTEM_LOCKED,
  [ROLE_IN_USE_MESSAGE]: RoleErrorCode.IN_USE,
  [ROLE_REPLACEMENT_NOT_FOUND_MESSAGE]: RoleErrorCode.REPLACEMENT_NOT_FOUND,
  [ROLE_SELF_REPLACEMENT_MESSAGE]: RoleErrorCode.SELF_REPLACEMENT,
  [ROLE_KEY_TAKEN_MESSAGE]: RoleErrorCode.KEY_TAKEN,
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

/**
 * The other half of the grant rule: a role that holds something you lack is
 * out of your reach — you cannot strip it, rename it or delete it. Without
 * this, a `settings.manage`-only role could strip `admin` down to nothing and
 * the real admin, now lacking what they used to hold, could not put it back.
 */
export const roleOutOfReachMessage = (missing: readonly string[]): string =>
  `You cannot change a role that holds permissions you do not hold yourself: ${missing.join(', ')}. ` +
  'Ask someone who holds them to make this change.';

export const personOutOfReachMessage = (missing: readonly string[]): string =>
  `You cannot manage someone whose role holds permissions you do not hold yourself: ${missing.join(', ')}. ` +
  'Ask someone who holds them to make this change.';
