import type { I18nKey } from '@/i18n/en';
import { Permission } from '@/types/enums';

/**
 * Access **levels** — a reading of a role's flat `permissions[]`, and nothing
 * more. The stored document is unchanged by this file: the API, the resolver
 * and the database never see a level. Forty-four checkboxes became eleven
 * area ladders and ten switches because that is how an admin thinks about access;
 * the projection is what makes both true at once.
 *
 * Two rules hold the projection together, and `role-levels.spec.ts` pins both:
 *
 *  - **Exhaustive and disjoint.** Every catalogue permission belongs to
 *    exactly one control. A permission in none would be dropped by
 *    `fromLevels` the first time anyone pressed Save; one in two would have
 *    two controls fighting over it.
 *  - **Never round.** A stored set need not match any level — `issue.write`
 *    without the two `issue.read.*` sits between levels 1 and 2. Such an area
 *    reads as `CUSTOM` and `fromLevels` writes its permissions back exactly as
 *    they were. Opening the editor on a role and pressing Save must not change
 *    what that role can do.
 *
 * Each level is **cumulative**: level *n* grants its own `adds` plus every
 * level below it. Level 0 is always "none" and always grants nothing.
 */

export interface AreaLevelConfig {
  /** The level's name, shared across areas ("View", "Edit", "Full"). */
  labelKey: I18nKey;
  /** What this level adds to the one below it. Empty for level 0. */
  adds: Permission[];
}

export interface AreaConfig {
  /** Stable id — the form's state key, never shown. */
  key: string;
  labelKey: I18nKey;
  levels: AreaLevelConfig[];
}

export interface SwitchConfig {
  permission: Permission;
}

/**
 * The i18n key naming a single permission ("View tasks" for `issue.read.task`).
 * Every catalogue permission has one, in both dictionaries — `role-levels.spec.ts`
 * asserts it, so a 45th permission cannot ship showing a bare identifier.
 *
 * Derived from the identifier rather than listed in a 44-row map: one source
 * for the key means a switch and its Advanced checkbox can never drift into
 * two different wordings for the same permission.
 */
export function permissionLabelKey(permission: string): I18nKey {
  return `roles.permission.${permission}` as I18nKey;
}

const NONE: AreaLevelConfig = { labelKey: 'roles.level.none', adds: [] };

export const PERMISSION_AREAS: AreaConfig[] = [
  {
    key: 'issue',
    labelKey: 'roles.area.issue',
    levels: [
      NONE,
      {
        labelKey: 'roles.level.view',
        adds: [Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG],
      },
      { labelKey: 'roles.level.edit', adds: [Permission.ISSUE_WRITE] },
      { labelKey: 'roles.level.deleteTasks', adds: [Permission.ISSUE_DELETE] },
      { labelKey: 'roles.level.deleteBugs', adds: [Permission.ISSUE_DELETE_BUG] },
      { labelKey: 'roles.level.full', adds: [Permission.ISSUE_PERSONAL_ANY] },
    ],
  },
  {
    key: 'comment',
    labelKey: 'roles.area.comment',
    levels: [
      NONE,
      { labelKey: 'roles.level.write', adds: [Permission.COMMENT_WRITE] },
      { labelKey: 'roles.level.moderate', adds: [Permission.COMMENT_MODERATE] },
    ],
  },
  {
    key: 'report',
    labelKey: 'roles.area.report',
    levels: [
      NONE,
      { labelKey: 'roles.level.view', adds: [Permission.REPORT_READ] },
      { labelKey: 'roles.level.edit', adds: [Permission.REPORT_WRITE] },
      { labelKey: 'roles.level.full', adds: [Permission.REPORT_DELETE] },
    ],
  },
  {
    key: 'project',
    labelKey: 'roles.area.project',
    levels: [
      NONE,
      { labelKey: 'roles.level.view', adds: [Permission.PROJECT_READ] },
      { labelKey: 'roles.level.edit', adds: [Permission.PROJECT_WRITE] },
      { labelKey: 'roles.level.full', adds: [Permission.PROJECT_MANAGE] },
    ],
  },
  {
    key: 'doc',
    labelKey: 'roles.area.doc',
    levels: [
      NONE,
      { labelKey: 'roles.level.view', adds: [Permission.DOC_READ] },
      { labelKey: 'roles.level.edit', adds: [Permission.DOC_WRITE] },
      { labelKey: 'roles.level.full', adds: [Permission.DOC_MANAGE] },
    ],
  },
  {
    key: 'roadmap',
    labelKey: 'roles.area.roadmap',
    levels: [
      NONE,
      { labelKey: 'roles.level.view', adds: [Permission.ROADMAP_READ] },
      { labelKey: 'roles.level.edit', adds: [Permission.ROADMAP_WRITE] },
      { labelKey: 'roles.level.manage', adds: [Permission.ROADMAP_MANAGE] },
      { labelKey: 'roles.level.full', adds: [Permission.ROADMAP_DELETE] },
    ],
  },
  {
    key: 'okr',
    labelKey: 'roles.area.okr',
    levels: [
      NONE,
      { labelKey: 'roles.level.view', adds: [Permission.OKR_READ] },
      { labelKey: 'roles.level.edit', adds: [Permission.OKR_WRITE] },
      { labelKey: 'roles.level.full', adds: [Permission.OKR_DELETE] },
    ],
  },
  {
    key: 'team',
    labelKey: 'roles.area.team',
    levels: [
      NONE,
      { labelKey: 'roles.level.view', adds: [Permission.TEAM_READ] },
      { labelKey: 'roles.level.manage', adds: [Permission.TEAM_MANAGE] },
    ],
  },
  {
    key: 'cycle',
    labelKey: 'roles.area.cycle',
    levels: [
      NONE,
      { labelKey: 'roles.level.view', adds: [Permission.CYCLE_READ] },
      { labelKey: 'roles.level.manage', adds: [Permission.CYCLE_MANAGE] },
    ],
  },
  {
    key: 'user',
    labelKey: 'roles.area.user',
    levels: [
      NONE,
      { labelKey: 'roles.level.viewList', adds: [Permission.USER_READ] },
      { labelKey: 'roles.level.viewDetail', adds: [Permission.USER_READ_DETAIL] },
      { labelKey: 'roles.level.manage', adds: [Permission.USER_MANAGE] },
    ],
  },
  {
    key: 'view',
    labelKey: 'roles.area.view',
    levels: [
      NONE,
      { labelKey: 'roles.level.own', adds: [Permission.SAVEDVIEW_WRITE] },
      { labelKey: 'roles.level.share', adds: [Permission.SAVEDVIEW_SHARE] },
      { labelKey: 'roles.level.full', adds: [Permission.SAVEDVIEW_MANAGE] },
    ],
  },
];

/** The ten permissions that are simply on or off — no ladder to climb. */
export const PERMISSION_SWITCHES: SwitchConfig[] = [
  { permission: Permission.GROUP_WRITE },
  { permission: Permission.UPLOAD_CREATE },
  { permission: Permission.ISSUELINK_WRITE },
  { permission: Permission.REACTION_WRITE },
  { permission: Permission.ACTIVITY_READ },
  { permission: Permission.MCP_READ },
  { permission: Permission.APIKEY_MANAGE },
  { permission: Permission.ACCESS_AUDIT_ALL },
  { permission: Permission.INTEGRATION_MANAGE },
  { permission: Permission.SETTINGS_MANAGE },
];

/** An area whose stored permissions match no level — see the file header. */
export const CUSTOM = 'custom';
export type AreaLevel = number | typeof CUSTOM;

export interface LevelSelection {
  /** Area key → the chosen level, or `CUSTOM`. */
  levels: Record<string, AreaLevel>;
  /** Switch permission → on. Every switch is present, so `false` is explicit. */
  switches: Record<string, boolean>;
  /**
   * Area key → the exact permissions that area holds. Only read back by
   * `fromLevels` for an area still at `CUSTOM`; kept for every area so the
   * editor can show a custom area's contents and so switching *back* to
   * custom (from the Advanced checkboxes) has somewhere to put the truth.
   */
  custom: Record<string, string[]>;
  /**
   * Stored permissions that belong to no area and no switch — a string the
   * catalogue does not know. The projection has nowhere to show them, but
   * dropping them would make Save a silent rewrite: a permission *removed*
   * from the catalogue while legacy role documents still hold it would be
   * erased by the first person who opened the editor. `fromLevels` appends
   * this bucket back verbatim, the same contract the `CUSTOM` sentinel keeps
   * inside an area, applied at the catalogue boundary.
   */
  unknown: string[];
}

/** Everything an area grants at `level`, cumulatively. */
export function permissionsAtLevel(area: AreaConfig, level: number): Permission[] {
  return area.levels.slice(0, level + 1).flatMap((l) => l.adds);
}

/** Every permission this area owns, at any level. */
export function areaPermissions(area: AreaConfig): Permission[] {
  return area.levels.flatMap((l) => l.adds);
}

/** The area a permission belongs to, or `undefined` if it is a switch. */
export function areaOf(permission: string): AreaConfig | undefined {
  return PERMISSION_AREAS.find((a) => (areaPermissions(a) as string[]).includes(permission));
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

/**
 * Read a stored permission list as levels + switches. An area whose held
 * permissions match no level exactly reads as `CUSTOM` — never as the nearest
 * level, which would make Save a silent capability change.
 */
export function toLevels(permissions: readonly string[]): LevelSelection {
  const held = new Set(permissions);
  const levels: Record<string, AreaLevel> = {};
  const custom: Record<string, string[]> = {};

  for (const area of PERMISSION_AREAS) {
    // Kept in catalogue order, not the caller's, so two equal sets render the
    // same hint text.
    const heldHere = areaPermissions(area).filter((p) => held.has(p));
    custom[area.key] = heldHere;
    const match = area.levels.findIndex((_, i) => sameSet(heldHere, permissionsAtLevel(area, i)));
    levels[area.key] = match === -1 ? CUSTOM : match;
  }

  const switches: Record<string, boolean> = {};
  for (const s of PERMISSION_SWITCHES) switches[s.permission] = held.has(s.permission);

  const known = new Set<string>([
    ...PERMISSION_AREAS.flatMap((a) => areaPermissions(a) as string[]),
    ...PERMISSION_SWITCHES.map((s) => s.permission as string),
  ]);
  const unknown = [...new Set(permissions)].filter((p) => !known.has(p));

  return { levels, switches, custom, unknown };
}

/**
 * Write a selection back out as a flat permission list. An area at `CUSTOM`
 * contributes its original permissions unchanged — `fromLevels` never invents
 * or drops one for an area the admin has not deliberately re-levelled.
 */
export function fromLevels(selection: LevelSelection): string[] {
  const out: string[] = [];

  for (const area of PERMISSION_AREAS) {
    const level = selection.levels[area.key];
    if (level === CUSTOM) out.push(...(selection.custom[area.key] ?? []));
    else if (typeof level === 'number') out.push(...permissionsAtLevel(area, level));
  }

  for (const s of PERMISSION_SWITCHES) {
    if (selection.switches[s.permission]) out.push(s.permission);
  }

  // Off-catalogue strings ride along untouched — see `LevelSelection.unknown`.
  out.push(...(selection.unknown ?? []));

  // A permission can only reach `out` once (the mapping is disjoint, and each
  // area contributes one branch), but de-duplicating is cheap insurance
  // against a future area that overlaps.
  return [...new Set(out)];
}

/**
 * Apply one raw checkbox from the Advanced disclosure. Toggling a permission
 * directly is what *puts* its area into `CUSTOM` — unless the result happens
 * to land exactly on a level, in which case the area reads as that level
 * again, because it genuinely is one.
 */
export function toggleRawPermission(
  selection: LevelSelection,
  permission: string,
  on: boolean,
): LevelSelection {
  const next = new Set(fromLevels(selection));
  if (on) next.add(permission);
  else next.delete(permission);
  return toLevels([...next]);
}
