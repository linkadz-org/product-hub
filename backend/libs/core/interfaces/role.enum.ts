/**
 * The five built-in role keys. Originally an authorization concept owned by
 * the deleted `RolesGuard`; authorization is now decided by
 * `PermissionGuard` against a tenant's `roles` collection, so what is left
 * here is the *identity* of the system roles, not a permission model.
 *
 * Every member is still load-bearing: each one is the `key` of a role
 * `DEFAULT_ROLES` seeds into every tenant (`default-roles.ts`), and the type
 * of `user.role` in the JWT payload and the users domain. None of them is
 * unused, so none was removed with the guard — dropping one would leave a
 * seeded role the type cannot name.
 */
export enum Role {
  ADMIN = 'admin',
  TESTER = 'tester',
  GUEST = 'guest',
  /** Product manager: full access to Delivery (Testing, Bugs, Tasks) plus
   *  create/edit of Roadmaps & OKRs (but not deleting them). */
  PRODUCT = 'product',
  /** Developer: maintain Delivery work items (test cases, bugs, tasks) only —
   *  no project management, Roadmaps/OKRs, or workspace admin. */
  DEVELOPER = 'developer',
}
