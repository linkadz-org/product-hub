import { describe, expect, it } from 'vitest';
import { Permission } from '@/types/enums';
import { NAV_AREAS, NavItem, navVisible } from './menuConfig';

/** Every row the sidebar can draw, children included. */
function rows(): NavItem[] {
  return NAV_AREAS.flatMap((a) => a.sections)
    .flatMap((s) => s.items)
    .flatMap((i) => [i, ...(i.children ?? [])]);
}

function row(path: string, search?: string): NavItem {
  const found = rows().find((i) => i.path === path && i.search === search);
  if (!found) throw new Error(`no nav row ${path}${search ? `?${search}` : ''}`);
  return found;
}

/** A custom role holding only these. */
const holding =
  (...perms: Permission[]) =>
  (p: Permission) =>
    perms.includes(p);

describe('nav rows follow the read permission behind their page', () => {
  // A row that leads to a page its API refuses is a dead end: the page loads
  // empty ("No issues here yet") and reads as a bug, not as "not for you".
  const taskOnly = holding(Permission.ISSUE_READ_TASK);

  it('hides Bugs from a role that cannot read bugs', () => {
    expect(navVisible(row('/issues', 'kind=bug'), taskOnly)).toBe(false);
    expect(navVisible(row('/issues', 'kind=bug'), holding(Permission.ISSUE_READ_BUG))).toBe(true);
  });

  it('shows All issues to a reader of either kind', () => {
    expect(navVisible(row('/issues'), taskOnly)).toBe(true);
    expect(navVisible(row('/issues'), holding(Permission.ISSUE_READ_BUG))).toBe(true);
    expect(navVisible(row('/issues'), holding())).toBe(false);
  });

  it('hides My Tasks from a role that cannot read tasks', () => {
    expect(navVisible(row('/issues/me'), holding(Permission.ISSUE_READ_BUG))).toBe(false);
    expect(navVisible(row('/issues/me'), taskOnly)).toBe(true);
  });

  it.each([
    ['/roadmaps', Permission.ROADMAP_READ],
    ['/docs', Permission.DOC_READ],
    ['/testing', Permission.PROJECT_READ],
    ['/my-team', Permission.TEAM_READ],
  ])('%s needs %s', (path, perm) => {
    expect(navVisible(row(path), holding())).toBe(false);
    expect(navVisible(row(path), holding(perm))).toBe(true);
  });
});
