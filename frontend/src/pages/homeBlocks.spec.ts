import { describe, expect, it } from 'vitest';
import { Permission } from '@/types/enums';
import { homeBlocks } from './homeBlocks';

const holding =
  (...perms: Permission[]) =>
  (p: Permission) =>
    perms.includes(p);

describe('homeBlocks', () => {
  it('shows everything to a role that can read everything', () => {
    expect(homeBlocks(() => true)).toEqual({
      tasks: true,
      bugs: true,
      projects: true,
      roadmaps: true,
      okrs: true,
    });
  });

  it('drops the bug count for a task-only role rather than showing it a 0', () => {
    // The API narrows the list to readable kinds, so a task-only role gets an
    // empty bug list back — and a tile reading "Open bugs 0" is a false answer,
    // not a hidden one.
    const blocks = homeBlocks(holding(Permission.ISSUE_READ_TASK));
    expect(blocks.bugs).toBe(false);
    expect(blocks.tasks).toBe(true);
  });

  it('drops each panel whose list the role may not read', () => {
    expect(homeBlocks(holding())).toEqual({
      tasks: false,
      bugs: false,
      projects: false,
      roadmaps: false,
      okrs: false,
    });
    expect(homeBlocks(holding(Permission.OKR_READ)).okrs).toBe(true);
    expect(homeBlocks(holding(Permission.ROADMAP_READ)).roadmaps).toBe(true);
    expect(homeBlocks(holding(Permission.PROJECT_READ)).projects).toBe(true);
  });
});
