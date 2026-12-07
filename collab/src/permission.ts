/* GENERATED FILE — do not edit here.
 *
 * Copied verbatim from backend/libs/core/interfaces/permission.enum.ts by `npm run sync`.
 * Edit the source, run the script, commit both. `npm run typecheck` fails if
 * this copy and its source have drifted.
 */
/**
 * What a user may do. Assigned to roles (see the `roles` collection), never to
 * users directly. Resolved per request — never read from the JWT, which lives
 * 7 days and would delay an admin's edit by up to a week.
 */
export enum Permission {
  ISSUE_READ_TASK = 'issue.read.task',
  ISSUE_READ_BUG = 'issue.read.bug',
  ISSUE_WRITE = 'issue.write',
  ISSUE_DELETE = 'issue.delete',
  /** Own-item exception to the personal-board visibility rule — see the
   *  consuming site in module-tasks (Part 2, not this task). */
  ISSUE_PERSONAL_ANY = 'issue.personal.any',
  /** Delete specifically for the bug kind of issue — see the consuming site
   *  in module-bugs (Part 2, not this task). */
  ISSUE_DELETE_BUG = 'issue.delete.bug',

  COMMENT_WRITE = 'comment.write',
  /** Enforced. Moderating someone else's comment (edit/delete/resolve) is
   *  resolved through `PermissionResolver` at all seven sites in
   *  `issue-comment`, `doc-comment` and `roadmap-item-comment.use-cases.ts` —
   *  the old `role !== ADMIN && role !== PRODUCT` string comparison is gone.
   *  A comment's own author never needs it. */
  COMMENT_MODERATE = 'comment.moderate',

  REPORT_READ = 'report.read',
  REPORT_WRITE = 'report.write',
  REPORT_DELETE = 'report.delete',

  PROJECT_READ = 'project.read',
  PROJECT_WRITE = 'project.write',
  PROJECT_MANAGE = 'project.manage',

  GROUP_WRITE = 'group.write',

  DOC_READ = 'doc.read',
  DOC_WRITE = 'doc.write',
  DOC_MANAGE = 'doc.manage',

  ROADMAP_READ = 'roadmap.read',
  ROADMAP_WRITE = 'roadmap.write',
  ROADMAP_MANAGE = 'roadmap.manage',
  ROADMAP_DELETE = 'roadmap.delete',

  OKR_READ = 'okr.read',
  OKR_WRITE = 'okr.write',
  OKR_DELETE = 'okr.delete',

  TEAM_READ = 'team.read',
  TEAM_MANAGE = 'team.manage',

  CYCLE_READ = 'cycle.read',
  CYCLE_MANAGE = 'cycle.manage',

  USER_READ = 'user.read',
  USER_READ_DETAIL = 'user.read.detail',
  /**
   * Escalation-equivalent to `SETTINGS_MANAGE`: `PATCH /v1/users/:id` (the
   * only route this gates) can set any user's `role` field, including
   * `admin`, so a holder of `USER_MANAGE` can grant themselves (or anyone)
   * every permission there is. Parity with the pre-RBAC world holds today
   * only because the seeded `admin` role is the sole holder — the moment a
   * Settings UI lets someone build a "user manager" role from the permission
   * catalogue, granting just this one silently hands out full admin. Treat it
   * as equivalent to `SETTINGS_MANAGE` when composing custom roles.
   */
  USER_MANAGE = 'user.manage',

  /**
   * Lets its holder mint an API key (`POST /api-keys`) and choose its scope.
   * Seeded to admin, product and developer.
   *
   * It is **no longer escalation-equivalent to `SETTINGS_MANAGE`.** It was:
   * every MCP route is `@Public()` + `ApiKeyGuard`, and the tools were gated
   * on the key's three-tier `scope` alone, so a key could do over MCP what
   * its owner is refused over HTTP — a plain `developer` could create docs
   * and roadmap backlog items without `doc.write` or `roadmap.write`. Each
   * MCP write tool now also resolves the key OWNER's permission through
   * `PermissionResolver` — the same permission the equivalent HTTP route
   * declares with `@Requires` — so a key can no longer out-reach its owner
   * (see `presentation/mcp/mcp-scope.ts`). The mint-time scope cap that was
   * tried first has been removed: three scope tiers cannot project onto this
   * catalogue, and it stripped legitimate writes from roles it mis-modelled.
   *
   * What remains: the permission is resolved from the owner's *current* role
   * on every call, so revoking a role now shrinks a live key — but the key
   * itself still authenticates on its hash alone and is never re-checked for
   * `APIKEY_MANAGE`. A key minted while its owner held it keeps working (with
   * the owner's present reach) after that role is taken away; ending it needs
   * a revoke.
   */
  APIKEY_MANAGE = 'apikey.manage',
  MCP_READ = 'mcp.read',
  SETTINGS_MANAGE = 'settings.manage',
  INTEGRATION_MANAGE = 'integration.manage',
  UPLOAD_CREATE = 'upload.create',

  SAVEDVIEW_WRITE = 'savedview.write',
  /**
   * **Enforced.** Making a saved view visible to the whole workspace
   * (`shared: true`) is resolved through `canShareSavedView` in
   * `saved-view.use-cases.ts`, reached by both `POST /saved-views` and
   * `PATCH /saved-views/:id`. The check lives in the use-cases rather than in
   * a second `@Requires`, because the permission is only required when the
   * body actually asks to share — the routes themselves stay on
   * `SAVEDVIEW_WRITE`.
   *
   * A caller without it who sends `shared: true` is **refused** (403, stable
   * code `SAVEDVIEW_SHARE_FORBIDDEN`), never quietly saved as private: a 200
   * carrying `shared: false` would report a success that did not happen.
   * `shared: false` needs nothing — withdrawing access is not granting it.
   *
   * Distinct from `SAVEDVIEW_MANAGE`, which gates editing *someone else's*
   * view. This one is in `COMMON_SIX`, so every seeded role holds it and no
   * seeded role's behaviour changed when the check landed; what it closes is
   * a custom role built without it.
   */
  SAVEDVIEW_SHARE = 'savedview.share',
  /** Manage (edit/delete) another user's saved view — see the consuming
   *  site in module-saved-views (Part 2, not this task). */
  SAVEDVIEW_MANAGE = 'savedview.manage',
  ISSUELINK_WRITE = 'issuelink.write',
  REACTION_WRITE = 'reaction.write',
  ACTIVITY_READ = 'activity.read',
  /** Full workspace-wide audit log access — see the consuming site in
   *  module-audit-log / module-activity-log (Part 2, not this task). */
  ACCESS_AUDIT_ALL = 'access.audit.all',
}

export const ALL_PERMISSIONS: Permission[] = Object.values(Permission);

const PERMISSION_SET = new Set<string>(ALL_PERMISSIONS);

export function isPermission(value: string): value is Permission {
  return PERMISSION_SET.has(value);
}
