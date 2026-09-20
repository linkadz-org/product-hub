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
  /** Reserved — not yet enforced; the check still reads the role string
   *  (`role !== ADMIN && role !== PRODUCT` in the `*-comment.use-cases.ts`
   *  files). See backend/README.md ("Upgrading to per-tenant roles"). */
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
   * Escalation-equivalent to `SETTINGS_MANAGE`, same as `USER_MANAGE` above:
   * its holder can mint an API key with `read-write-delete` scope, and every
   * MCP route is `@Public()` + `ApiKeyGuard` — `PermissionResolver` is never
   * consulted there, so the key's own scope (chosen by whoever minted it) is
   * the *only* gate on what it can do over MCP. A custom role granted only
   * `APIKEY_MANAGE` can therefore mint itself a key with roadmap and doc
   * writes it is denied over HTTP. Treat it as equivalent to
   * `SETTINGS_MANAGE` when composing custom roles.
   *
   * Also note: a key authenticates on its hash alone and is never re-checked
   * against its owner's *current* role — a key minted while its owner held
   * `APIKEY_MANAGE` keeps working after that role is taken away. Capping
   * mintable scope and re-checking the owner on each use are tracked as
   * Part 2 work, not fixed here.
   */
  APIKEY_MANAGE = 'apikey.manage',
  MCP_READ = 'mcp.read',
  SETTINGS_MANAGE = 'settings.manage',
  INTEGRATION_MANAGE = 'integration.manage',
  UPLOAD_CREATE = 'upload.create',

  SAVEDVIEW_WRITE = 'savedview.write',
  /** Reserved — not yet enforced; the check still reads the role string
   *  (`actor.role === Role.ADMIN` in saved-view.use-cases.ts). See
   *  backend/README.md ("Upgrading to per-tenant roles"). */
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
