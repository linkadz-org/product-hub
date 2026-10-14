import { Permission } from '@/types/enums';

/** Which parts of Home this caller may see. */
export interface HomeBlocks {
  /** My work: the due/assigned counters and panels. Either kind counts, since
   *  "assigned to me" lists both. */
  tasks: boolean;
  /** The open-bugs counter. */
  bugs: boolean;
  projects: boolean;
  roadmaps: boolean;
  okrs: boolean;
}

/**
 * Home summarises other pages, so each block follows the read permission of the
 * page it summarises. A block the role can't read is left out, not shown empty:
 * the APIs narrow rather than refuse, so an empty panel would read as "nothing
 * here" when the truth is "not for you".
 */
export function homeBlocks(has: (permission: Permission) => boolean): HomeBlocks {
  return {
    tasks: has(Permission.ISSUE_READ_TASK) || has(Permission.ISSUE_READ_BUG),
    bugs: has(Permission.ISSUE_READ_BUG),
    projects: has(Permission.PROJECT_READ),
    roadmaps: has(Permission.ROADMAP_READ),
    okrs: has(Permission.OKR_READ),
  };
}
