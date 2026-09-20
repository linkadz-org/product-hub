import { ALL_PERMISSIONS, Permission } from '@core/interfaces';

export interface DefaultRole {
  key: string;
  name: string;
  description: string;
  permissions: Permission[];
  order: number;
}

export const COMMON_SIX = [
  Permission.UPLOAD_CREATE,
  Permission.SAVEDVIEW_WRITE,
  Permission.SAVEDVIEW_SHARE,
  Permission.ISSUELINK_WRITE,
  Permission.REACTION_WRITE,
  Permission.ACTIVITY_READ,
];

/**
 * Every `*.read` that is ungated today — user reads are @Roles-gated, so excluded.
 * MCP_READ ('mcp.read') is also excluded: GET /v1/mcp/events is
 * @Roles(ADMIN, PRODUCT, DEVELOPER) today, so tester and guest must not get it.
 */
const OPEN_READS = ALL_PERMISSIONS.filter(
  (p) => p.includes('.read')
    && p !== Permission.USER_READ
    && p !== Permission.USER_READ_DETAIL
    && p !== Permission.MCP_READ,
);

export const DEFAULT_ROLES: DefaultRole[] = [
  {
    key: 'admin', name: 'Admin', order: 0,
    description: 'Full access to the workspace and its settings.',
    permissions: [...ALL_PERMISSIONS],
  },
  {
    key: 'product', name: 'Product', order: 1,
    description: 'Runs delivery and planning; cannot change workspace settings.',
    permissions: ALL_PERMISSIONS.filter((p) => ![
      Permission.SETTINGS_MANAGE, Permission.INTEGRATION_MANAGE,
      Permission.USER_MANAGE, Permission.ROADMAP_DELETE, Permission.OKR_DELETE,
      Permission.ISSUE_PERSONAL_ANY, Permission.SAVEDVIEW_MANAGE,
      Permission.ACCESS_AUDIT_ALL,
    ].includes(p)),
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
