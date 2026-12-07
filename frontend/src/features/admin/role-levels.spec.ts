// `role-levels.ts` is a *projection*: it reads a role's flat `permissions[]`
// as eleven access levels plus ten switches, and writes that reading back out
// as the same flat list. Two properties make it safe to open the editor on a
// role you did not mean to change:
//
//  1. **Exhaustive and disjoint.** Every permission in the catalogue is
//     reachable through exactly one control. If a permission belonged to no
//     level and no switch, `fromLevels` would silently DROP it the first time
//     anyone pressed Save. If it belonged to two, the two controls would fight.
//
//  2. **Round-trips.** `fromLevels(toLevels(p))` is `p`, as a set, for every
//     seeded role — and for a set that matches no level at all, which is the
//     whole reason `'custom'` exists. Rounding a between-levels role to the
//     nearest level would rewrite capabilities nobody asked to change.
//
// Named `.spec.ts`, not the brief's `__tests__/role-levels.test.ts`: vitest's
// include is `src/**/*.spec.ts` (vite.config.ts), so a `.test.ts` file would
// never run.
import { describe, expect, it } from 'vitest';
import { Permission, Role } from '@/types/enums';
import { en } from '@/i18n/en';
import { ko } from '@/i18n/ko';
import {
  CUSTOM,
  PERMISSION_AREAS,
  PERMISSION_SWITCHES,
  fromLevels,
  permissionLabelKey,
  toLevels,
} from './role-levels';

const ALL_PERMISSIONS = Object.values(Permission);

const sorted = (xs: readonly string[]) => [...xs].sort();

/** Every permission any level of any area grants, in order. */
function areaPermissions(): string[] {
  return PERMISSION_AREAS.flatMap((a) => a.levels.flatMap((l) => l.adds));
}

// The five seeded roles, rebuilt the way `lib/auth.spec.ts` rebuilds them —
// from the catalogue, mirroring backend `default-roles.ts`, rather than
// hand-copied as a flat list that would drift the moment a permission lands.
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

const SEEDED: Record<Role, Permission[]> = {
  [Role.ADMIN]: ALL_PERMISSIONS,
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

/** Duplicates removed — COMMON_SIX and OPEN_READS overlap on `activity.read`. */
const seededSet = (role: Role) => [...new Set<string>(SEEDED[role])];

describe('role-levels — the mapping is exhaustive and disjoint', () => {
  it('covers every permission in the catalogue exactly once', () => {
    const covered = [...areaPermissions(), ...PERMISSION_SWITCHES.map((s) => s.permission)];
    // Named, not counted, so a failure says which permission drifted.
    const uncovered = ALL_PERMISSIONS.filter((p) => !covered.includes(p));
    expect(uncovered).toEqual([]);
    expect(sorted(covered)).toEqual(sorted(ALL_PERMISSIONS));
  });

  it('lists no permission twice', () => {
    const covered = [...areaPermissions(), ...PERMISSION_SWITCHES.map((s) => s.permission)];
    const duplicated = covered.filter((p, i) => covered.indexOf(p) !== i);
    expect(duplicated).toEqual([]);
  });

  it('starts every area at a "none" level that grants nothing', () => {
    for (const area of PERMISSION_AREAS) {
      expect(area.levels.length).toBeGreaterThanOrEqual(3);
      expect(area.levels[0].adds).toEqual([]);
    }
  });
});

describe('role-levels — round trip', () => {
  it.each(Object.values(Role))('preserves the seeded %s role exactly', (role) => {
    const permissions = seededSet(role);
    expect(sorted(fromLevels(toLevels(permissions)))).toEqual(sorted(permissions));
  });

  it('reads the empty set as level 0 everywhere and writes it back empty', () => {
    const selection = toLevels([]);
    for (const area of PERMISSION_AREAS) expect(selection.levels[area.key]).toBe(0);
    expect(fromLevels(selection)).toEqual([]);
  });

  it('reads a full set as the top level of every area', () => {
    const selection = toLevels(ALL_PERMISSIONS);
    for (const area of PERMISSION_AREAS) {
      expect(selection.levels[area.key]).toBe(area.levels.length - 1);
    }
    expect(sorted(fromLevels(selection))).toEqual(sorted(ALL_PERMISSIONS));
  });
});

describe("role-levels — the 'custom' sentinel", () => {
  // `issue.write` without `issue.read.task`/`issue.read.bug` is between level 1
  // and level 2. This is the case that would be silently rewritten if the
  // projection rounded.
  const between = [Permission.ISSUE_WRITE];

  it('marks a between-levels area custom rather than rounding it', () => {
    expect(toLevels(between).levels.issue).toBe(CUSTOM);
  });

  it('remembers exactly which permissions the custom area holds', () => {
    expect(toLevels(between).custom.issue).toEqual([Permission.ISSUE_WRITE]);
  });

  it('passes a custom area through untouched — Save changes nothing', () => {
    expect(sorted(fromLevels(toLevels(between)))).toEqual(sorted(between));
  });

  it('leaves the other areas alone when one is custom', () => {
    const mixed = [Permission.ISSUE_WRITE, Permission.DOC_READ, Permission.COMMENT_WRITE];
    const selection = toLevels(mixed);
    expect(selection.levels.issue).toBe(CUSTOM);
    expect(selection.levels.doc).toBe(1);
    expect(selection.levels.comment).toBe(1);
    expect(sorted(fromLevels(selection))).toEqual(sorted(mixed));
  });

  it('overwrites a custom area once a real level is chosen', () => {
    const selection = toLevels(between);
    selection.levels.issue = 1;
    const out = fromLevels(selection);
    expect(out).toContain(Permission.ISSUE_READ_TASK);
    expect(out).toContain(Permission.ISSUE_READ_BUG);
    expect(out).not.toContain(Permission.ISSUE_WRITE);
  });

  it('reads switches independently of any level', () => {
    const selection = toLevels([Permission.SETTINGS_MANAGE]);
    expect(selection.switches[Permission.SETTINGS_MANAGE]).toBe(true);
    expect(selection.switches[Permission.MCP_READ]).toBe(false);
    expect(fromLevels(selection)).toEqual([Permission.SETTINGS_MANAGE]);
  });
});


// The level ladders exist to *describe* the roles this workspace actually
// ships. A seeded role reading as `Custom` means the ladder was cut in the
// wrong place — the projection is not wrong (the passthrough keeps it safe),
// but the screen is lying about a role nobody customised. Three of five did
// exactly that before the Issues and Roadmap ladders were split.
describe('role-levels — every seeded role sits on a real level', () => {
  it.each(Object.values(Role))('resolves %s to a named level in every area', (role) => {
    const { levels } = toLevels(seededSet(role));
    const custom = Object.entries(levels)
      .filter(([, level]) => level === CUSTOM)
      .map(([area]) => area);
    // Named, not counted, so a failure says which ladder drifted.
    expect(custom).toEqual([]);
  });

  it('places the re-cut Issues and Roadmap ladders where the seeds fall', () => {
    const at = (role: Role) => toLevels(seededSet(role)).levels;
    expect(at(Role.ADMIN).issue).toBe(5);
    expect(at(Role.ADMIN).roadmap).toBe(4);
    expect(at(Role.PRODUCT).issue).toBe(4);
    expect(at(Role.PRODUCT).roadmap).toBe(3);
    expect(at(Role.TESTER).issue).toBe(3);
    expect(at(Role.DEVELOPER).issue).toBe(3);
    expect(at(Role.GUEST).issue).toBe(1);
  });
});

// A permission the catalogue does not know has no control to live in. Filtered
// out on the way in and never re-emitted, it would be erased by the first Save
// — the same silent rewrite the `CUSTOM` sentinel prevents inside an area,
// happening instead at the catalogue's edge.
describe('role-levels — off-catalogue permissions survive a round trip', () => {
  const legacy = 'legacy.permission.removed';

  it('collects an unknown permission rather than dropping it', () => {
    expect(toLevels([legacy]).unknown).toEqual([legacy]);
  });

  it('writes it back out untouched', () => {
    const stored = [legacy, Permission.DOC_READ];
    expect(sorted(fromLevels(toLevels(stored)))).toEqual(sorted(stored));
  });

  it('keeps it while the admin changes a level around it', () => {
    const selection = toLevels([legacy, Permission.DOC_READ]);
    selection.levels.doc = 2;
    const out = fromLevels(selection);
    expect(out).toContain(legacy);
    expect(out).toContain(Permission.DOC_WRITE);
  });

  it('leaves `unknown` empty for a catalogue-only role', () => {
    expect(toLevels(seededSet(Role.ADMIN)).unknown).toEqual([]);
  });
});

// Without this, the 45th permission ships showing a bare identifier — or
// worse, the raw i18n key — and nothing fails.
describe('role-levels — every permission has a name in both languages', () => {
  it.each(ALL_PERMISSIONS)('names %s in en and ko', (permission) => {
    const key = permissionLabelKey(permission);
    expect(Object.prototype.hasOwnProperty.call(en, key)).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(ko, key)).toBe(true);
    expect((en as Record<string, string>)[key]).toBeTruthy();
    expect((ko as Record<string, string>)[key]).toBeTruthy();
  });

  it('carries no label for a permission that is not in the catalogue', () => {
    const labelled = Object.keys(en)
      .filter((k) => k.startsWith('roles.permission.'))
      .map((k) => k.slice('roles.permission.'.length));
    expect(sorted(labelled)).toEqual(sorted(ALL_PERMISSIONS));
  });

  it('gives every switch the same name its permission has — one wording, not two', () => {
    for (const s of PERMISSION_SWITCHES) {
      const key = permissionLabelKey(s.permission);
      expect(Object.prototype.hasOwnProperty.call(en, key)).toBe(true);
    }
  });
});
