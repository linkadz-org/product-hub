import { ALL_PERMISSIONS, Permission } from '@core/interfaces';

export interface DefaultRole {
  key: string;
  name: string;
  description: string;
  permissions: Permission[];
  order: number;
}

const COMMON_SIX = [
  Permission.UPLOAD_CREATE,
  Permission.SAVEDVIEW_WRITE,
  Permission.SAVEDVIEW_SHARE,
  Permission.ISSUELINK_WRITE,
  Permission.REACTION_WRITE,
  Permission.ACTIVITY_READ,
];

/**
 * Every `*.read` that is ungated today, split into two explicit,
 * exhaustively-tested lists (see default-roles.spec.ts) rather than a
 * `.filter(p => p.includes('.read'))` denylist. A denylist fails open: a new
 * `foo.read` permission would be silently granted to guest/tester/developer
 * the moment it's added to the catalogue, with nothing forcing a human to
 * decide whether it belongs there — which is exactly how `mcp.read` almost
 * leaked to guest. Every `Permission` must appear in exactly one of these
 * two lists; the exhaustiveness test fails, naming the permission, until
 * someone classifies it.
 */
export const OPEN_READS_GRANTED: Permission[] = [
  Permission.ISSUE_READ_TASK,
  Permission.ISSUE_READ_BUG,
  Permission.REPORT_READ,
  Permission.PROJECT_READ,
  Permission.DOC_READ,
  Permission.ROADMAP_READ,
  Permission.OKR_READ,
  Permission.TEAM_READ,
  Permission.CYCLE_READ,
  Permission.ACTIVITY_READ,
];

/**
 * `*.read` permissions that stay gated (@Roles) rather than flowing to
 * every read-open role. USER_READ / USER_READ_DETAIL are user-management
 * reads; MCP_READ is `@Roles(ADMIN, PRODUCT, DEVELOPER)` today, so tester
 * and guest must not get it.
 */
export const OPEN_READS_DENIED: Permission[] = [
  Permission.USER_READ,
  Permission.USER_READ_DETAIL,
  Permission.MCP_READ,
];

const OPEN_READS = OPEN_READS_GRANTED;

/**
 * `product`'s permission set, split into two explicit, exhaustively-tested
 * lists rather than `ALL_PERMISSIONS.filter(p => !EXCLUDED.includes(p))`.
 * That denylist shape fails open: a permission added to the catalogue and
 * forgotten here is silently handed to `product` by default. Every
 * `Permission` must appear in exactly one of these two lists; the
 * exhaustiveness test in default-roles.spec.ts fails, naming the
 * permission, until someone decides which list it belongs in.
 */
export const PRODUCT_GRANTED: Permission[] = [
  Permission.ISSUE_READ_TASK,
  Permission.ISSUE_READ_BUG,
  Permission.ISSUE_WRITE,
  Permission.ISSUE_DELETE,
  Permission.ISSUE_DELETE_BUG,
  Permission.COMMENT_WRITE,
  Permission.COMMENT_MODERATE,
  Permission.REPORT_READ,
  Permission.REPORT_WRITE,
  Permission.REPORT_DELETE,
  Permission.PROJECT_READ,
  Permission.PROJECT_WRITE,
  Permission.PROJECT_MANAGE,
  Permission.GROUP_WRITE,
  Permission.DOC_READ,
  Permission.DOC_WRITE,
  Permission.DOC_MANAGE,
  Permission.ROADMAP_READ,
  Permission.ROADMAP_WRITE,
  Permission.ROADMAP_MANAGE,
  Permission.OKR_READ,
  Permission.OKR_WRITE,
  Permission.TEAM_READ,
  Permission.TEAM_MANAGE,
  Permission.CYCLE_READ,
  Permission.CYCLE_MANAGE,
  Permission.USER_READ,
  Permission.USER_READ_DETAIL,
  Permission.APIKEY_MANAGE,
  Permission.MCP_READ,
  Permission.UPLOAD_CREATE,
  Permission.SAVEDVIEW_WRITE,
  Permission.SAVEDVIEW_SHARE,
  Permission.ISSUELINK_WRITE,
  Permission.REACTION_WRITE,
  Permission.ACTIVITY_READ,
];

/** Admin-only powers withheld from `product`. See PRODUCT_GRANTED above. */
export const PRODUCT_DENIED: Permission[] = [
  Permission.SETTINGS_MANAGE,
  Permission.INTEGRATION_MANAGE,
  Permission.USER_MANAGE,
  Permission.ROADMAP_DELETE,
  Permission.OKR_DELETE,
  Permission.ISSUE_PERSONAL_ANY,
  Permission.SAVEDVIEW_MANAGE,
  Permission.ACCESS_AUDIT_ALL,
];

export const DEFAULT_ROLES: DefaultRole[] = [
  {
    key: 'admin', name: 'Admin', order: 0,
    description: 'Full access to the workspace and its settings.',
    permissions: [...ALL_PERMISSIONS],
  },
  {
    key: 'product', name: 'Product', order: 1,
    description: 'Runs delivery and planning; cannot change workspace settings.',
    permissions: [...PRODUCT_GRANTED],
  },
  {
    key: 'tester', name: 'Tester', order: 2,
    description: 'Authors test cases and delivery work.',
    permissions: [
      ...OPEN_READS, ...COMMON_SIX,
      Permission.ISSUE_WRITE, Permission.ISSUE_DELETE, Permission.COMMENT_WRITE,
      Permission.REPORT_WRITE, Permission.REPORT_DELETE, Permission.GROUP_WRITE,
      Permission.PROJECT_WRITE, Permission.DOC_WRITE,
      Permission.ROADMAP_WRITE, Permission.OKR_WRITE,
      Permission.USER_READ,
    ],
  },
  {
    key: 'developer', name: 'Developer', order: 3,
    description: 'Maintains delivery work items and programmatic access.',
    permissions: [
      ...OPEN_READS, ...COMMON_SIX,
      Permission.ISSUE_WRITE, Permission.ISSUE_DELETE, Permission.COMMENT_WRITE,
      Permission.REPORT_WRITE, Permission.REPORT_DELETE, Permission.GROUP_WRITE,
      Permission.USER_READ, Permission.APIKEY_MANAGE, Permission.MCP_READ,
    ],
  },
  {
    key: 'guest', name: 'Guest', order: 4,
    description: 'Read-only on content; can react, link, upload and save views. '
      + 'Review and tighten after upgrade.',
    permissions: [...OPEN_READS, ...COMMON_SIX],
  },
];

export const SYSTEM_ROLE_KEYS: readonly string[] =
  DEFAULT_ROLES.map((r) => r.key);
