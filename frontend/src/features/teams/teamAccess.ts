import { Permission, TeamIssueType } from '@/types/enums';

/**
 * A team owns one issue type, so its board is readable only with that kind's
 * read permission. The API narrows rather than refuses, so without this check
 * the board renders an empty list that reads as "nothing here".
 */
export function canReadTeamBoard(
  team: { issueType: TeamIssueType },
  has: (permission: Permission) => boolean,
): boolean {
  return has(
    team.issueType === TeamIssueType.BUG ? Permission.ISSUE_READ_BUG : Permission.ISSUE_READ_TASK,
  );
}
