import { describe, expect, it } from 'vitest';
import { Permission, TeamIssueType } from '@/types/enums';
import { canReadTeamBoard } from './teamAccess';

const holding =
  (...perms: Permission[]) =>
  (p: Permission) =>
    perms.includes(p);

describe('canReadTeamBoard', () => {
  it('needs bug read for a bug team', () => {
    // A task-only role opening QC got "No bugs reported. Nice." — the API had
    // narrowed the bugs away, and the board read that as a clean bill of health.
    const qc = { issueType: TeamIssueType.BUG };
    expect(canReadTeamBoard(qc, holding(Permission.ISSUE_READ_TASK))).toBe(false);
    expect(canReadTeamBoard(qc, holding(Permission.ISSUE_READ_BUG))).toBe(true);
  });

  it('needs task read for a task team', () => {
    const eng = { issueType: TeamIssueType.TASK };
    expect(canReadTeamBoard(eng, holding(Permission.ISSUE_READ_BUG))).toBe(false);
    expect(canReadTeamBoard(eng, holding(Permission.ISSUE_READ_TASK))).toBe(true);
  });
});
