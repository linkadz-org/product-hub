/**
 * The user-side dependency of `PermissionResolver` (and, in Task 6, of the
 * roles use-cases that manage role membership). Defined once here so both
 * consumers share the same contract.
 */
export const PERMISSION_USER_PORT = Symbol('PERMISSION_USER_PORT');

export interface IPermissionUserPort {
  /** The user's role key, or null when the user is gone or deactivated. */
  findRoleKey(tenantId: string, userId: string): Promise<string | null>;
  /** How many users hold this role key — the last-admin check in Task 6. */
  countByRoleKey(tenantId: string, roleKey: string): Promise<number>;
  /**
   * Every holder of this role key, suspended ones included — "is anyone still
   * on this role?", which a delete must answer before it can leave a member
   * pointing at a key that no longer exists.
   */
  countAllByRoleKey(tenantId: string, roleKey: string): Promise<number>;
  /** Move every holder of `fromKey` onto `toKey`, for role deletion in Task 6. */
  reassignRole(tenantId: string, fromKey: string, toKey: string): Promise<void>;
}
