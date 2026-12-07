// The five derived gates, now computed from the caller's *permission set*
// rather than their role string.
//
// Two kinds of assertion live here, and they pin different things:
//
//  1. Synthetic sets — one permission at a time — pin *which* permission each
//     gate reads. A role-set test can't do this: with only five seeded roles,
//     `roadmap.write`, `doc.write`, `project.write` and `okr.write` all select
//     exactly {admin, product, tester}, so every one of them would pass. Only a
//     single-permission set can tell them apart.
//
//  2. The five seeded roles — pin that *nothing moved*. Each seeded role's
//     permission set must produce exactly the booleans the old role-string
//     logic produced. This is the regression net for the whole migration.
//
// The seeded sets are rebuilt here from the `Permission` catalogue the same way
// backend/src/application/roles/domain/default-roles.ts builds them (`product`
// as "everything except the admin-only powers", so a permission added to the
// catalogue flows into it automatically) rather than hand-copied as a flat list
// that would quietly drift.
import { describe, expect, it } from 'vitest';
import { deriveGates, endsSession } from './auth';
import { ApiError } from './api';
import { Permission, Role } from '@/types/enums';

const ALL_PERMISSIONS = Object.values(Permission);

const OPEN_READS: Permission[] = [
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

const COMMON_SIX: Permission[] = [
  Permission.UPLOAD_CREATE,
  Permission.SAVEDVIEW_WRITE,
  Permission.SAVEDVIEW_SHARE,
  Permission.ISSUELINK_WRITE,
  Permission.REACTION_WRITE,
  Permission.ACTIVITY_READ,
];

/** Admin-only powers withheld from `product` (PRODUCT_DENIED, backend). */
const PRODUCT_DENIED: Permission[] = [
  Permission.SETTINGS_MANAGE,
  Permission.INTEGRATION_MANAGE,
  Permission.USER_MANAGE,
  Permission.ROADMAP_DELETE,
  Permission.OKR_DELETE,
  Permission.ISSUE_PERSONAL_ANY,
  Permission.SAVEDVIEW_MANAGE,
  Permission.ACCESS_AUDIT_ALL,
];

/** The five seeded roles' permission sets, mirroring DEFAULT_ROLES. */
const SEEDED: Record<Role, Permission[]> = {
  [Role.ADMIN]: ALL_PERMISSIONS,
  // Backend states `product` as an exhaustive GRANTED list whose complement is
  // PRODUCT_DENIED; the catalogue minus the denied list is the same set.
  [Role.PRODUCT]: ALL_PERMISSIONS.filter((p) => !PRODUCT_DENIED.includes(p)),
  [Role.TESTER]: [
    ...OPEN_READS, ...COMMON_SIX,
    Permission.ISSUE_WRITE, Permission.ISSUE_DELETE, Permission.COMMENT_WRITE,
    Permission.REPORT_WRITE, Permission.REPORT_DELETE, Permission.GROUP_WRITE,
    Permission.PROJECT_WRITE, Permission.DOC_WRITE,
    Permission.ROADMAP_WRITE, Permission.OKR_WRITE,
    Permission.USER_READ,
  ],
  [Role.DEVELOPER]: [
    ...OPEN_READS, ...COMMON_SIX,
    Permission.ISSUE_WRITE, Permission.ISSUE_DELETE, Permission.COMMENT_WRITE,
    Permission.REPORT_WRITE, Permission.REPORT_DELETE, Permission.GROUP_WRITE,
    Permission.USER_READ, Permission.APIKEY_MANAGE, Permission.MCP_READ,
  ],
  [Role.GUEST]: [...OPEN_READS, ...COMMON_SIX],
};

/**
 * The gate logic exactly as it stood before Part 2, for comparison. `isAdmin`
 * is still computed here because the other four were defined in terms of it —
 * it is just no longer one of the gates, every one of its call sites having
 * moved to the permission it actually gated.
 */
function legacyGates(role: Role) {
  const isAdmin = role === Role.ADMIN;
  const canWrite = isAdmin || role === Role.TESTER || role === Role.PRODUCT;
  const canEditDelivery = canWrite || role === Role.DEVELOPER;
  const canManageDelivery = isAdmin || role === Role.PRODUCT;
  const canAccessIntegrations = canManageDelivery || role === Role.DEVELOPER;
  return { canWrite, canEditDelivery, canManageDelivery, canAccessIntegrations };
}

const GATES = ['canWrite', 'canEditDelivery', 'canManageDelivery',
  'canAccessIntegrations'] as const;

function booleansOf(g: ReturnType<typeof deriveGates>) {
  return Object.fromEntries(GATES.map((k) => [k, g[k]]));
}

describe('deriveGates — which permission each gate reads', () => {
  // A custom role holding exactly one permission. If a gate read a different
  // permission that merely happens to select the same seeded roles, it fails.
  const only = (p: Permission) => deriveGates([p]);

  it('canEditDelivery reads issue.write and nothing else', () => {
    expect(only(Permission.ISSUE_WRITE).canEditDelivery).toBe(true);
    for (const p of [Permission.PROJECT_WRITE, Permission.DOC_WRITE,
      Permission.ROADMAP_WRITE, Permission.OKR_WRITE, Permission.REPORT_WRITE]) {
      expect(only(p).canEditDelivery).toBe(false);
    }
  });

  it('canAccessIntegrations reads apikey.manage and nothing else', () => {
    expect(only(Permission.APIKEY_MANAGE).canAccessIntegrations).toBe(true);
    for (const p of [Permission.MCP_READ, Permission.INTEGRATION_MANAGE,
      Permission.SETTINGS_MANAGE, Permission.TEAM_MANAGE]) {
      expect(only(p).canAccessIntegrations).toBe(false);
    }
  });

  it('canWrite reads roadmap.write, not the other planning writes', () => {
    expect(only(Permission.ROADMAP_WRITE).canWrite).toBe(true);
    // The three candidates that select the same seeded roles. Task 8 split the
    // Docs / OKR / Projects call sites onto these, each on its own permission —
    // none of them opens the roadmap gate.
    for (const p of [Permission.DOC_WRITE, Permission.OKR_WRITE,
      Permission.PROJECT_WRITE]) {
      expect(only(p).canWrite).toBe(false);
    }
  });

  it('canManageDelivery reads team.manage, not cycle.manage', () => {
    expect(only(Permission.TEAM_MANAGE).canManageDelivery).toBe(true);
    for (const p of [Permission.CYCLE_MANAGE, Permission.PROJECT_MANAGE,
      Permission.DOC_MANAGE, Permission.ROADMAP_MANAGE]) {
      expect(only(p).canManageDelivery).toBe(false);
    }
  });

  // QA 2026-10-14: a "tasks only" role saw New bug, filed one, and landed on
  // "Bug not found"; Guest saw both buttons and met a raw permission error.
  // Creating a kind needs issue.write AND the read permission for that kind —
  // the same rule the API enforces.
  it('canCreateBug needs issue.write and issue.read.bug together', () => {
    expect(deriveGates([Permission.ISSUE_WRITE, Permission.ISSUE_READ_BUG]).canCreateBug).toBe(true);
    expect(deriveGates([Permission.ISSUE_WRITE, Permission.ISSUE_READ_TASK]).canCreateBug).toBe(false);
    expect(deriveGates([Permission.ISSUE_READ_BUG]).canCreateBug).toBe(false);
  });

  it('canCreateTask needs issue.write and issue.read.task together', () => {
    expect(deriveGates([Permission.ISSUE_WRITE, Permission.ISSUE_READ_TASK]).canCreateTask).toBe(true);
    expect(deriveGates([Permission.ISSUE_WRITE, Permission.ISSUE_READ_BUG]).canCreateTask).toBe(false);
    expect(deriveGates([Permission.ISSUE_READ_TASK]).canCreateTask).toBe(false);
  });

  it('there is no isAdmin gate, and no role string reaches deriveGates', () => {
    // It was the last gate that read the role key. Collapsing it onto any one
    // permission would have handed every holder of that permission all the
    // others — settings.manage would have lit up the Roadmap and OKR delete
    // buttons, which PRODUCT_DENIED keeps separate precisely so it cannot.
    // Each call site now asks for what it gates; this asserts none can come
    // back by accident.
    expect('isAdmin' in deriveGates(ALL_PERMISSIONS)).toBe(false);
    expect(deriveGates.length).toBe(1);
  });

  it('has() answers the raw permission set', () => {
    const { has } = deriveGates([Permission.DOC_WRITE, Permission.OKR_DELETE]);
    expect(has(Permission.DOC_WRITE)).toBe(true);
    expect(has(Permission.OKR_DELETE)).toBe(true);
    expect(has(Permission.DOC_MANAGE)).toBe(false);
  });
});

describe('deriveGates — fail-closed', () => {
  const allFalse = Object.fromEntries(GATES.map((k) => [k, false]));

  it('an empty permission set closes every gate', () => {
    // The backend hands back `[]` when a role fails to resolve. "Nothing loaded,
    // so allow" is the one answer that must never happen.
    expect(booleansOf(deriveGates([]))).toEqual(allFalse);
  });

  it('no user at all closes every gate', () => {
    expect(booleansOf(deriveGates([]))).toEqual(allFalse);
    expect(deriveGates([]).has(Permission.ISSUE_READ_TASK)).toBe(false);
  });
});

describe('deriveGates — the five seeded roles are unchanged', () => {
  it('admin holds the whole catalogue', () => {
    expect(SEEDED[Role.ADMIN]).toHaveLength(ALL_PERMISSIONS.length);
  });

  for (const role of Object.values(Role)) {
    it(`${role}: every gate matches the old role-string logic`, () => {
      expect(booleansOf(deriveGates(SEEDED[role]))).toEqual(legacyGates(role));
    });
  }
});

describe('endsSession', () => {
  // A permission refresh that 401s means the account went away mid-session
  // (suspended while a doc was open): sign out, don't sit there tokenless.
  it('treats only a 401 as the end of the session', () => {
    expect(endsSession(new ApiError('gone', undefined, 401))).toBe(true);
    expect(endsSession(new ApiError('nope', 'PERMISSION_DENIED', 403))).toBe(false);
    expect(endsSession(new ApiError('offline'))).toBe(false);
    expect(endsSession(new Error('boom'))).toBe(false);
  });
});
