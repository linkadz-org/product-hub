import { describe, expect, it } from 'vitest';
import { IssueKind, Permission } from '@/types/enums';
import { mayDeleteIssue } from './deleteGate';

const holding = (...ps: Permission[]) => (p: Permission) => ps.includes(p);

describe('mayDeleteIssue', () => {
  it('needs issue.delete for a task', () => {
    expect(mayDeleteIssue(holding(Permission.ISSUE_DELETE), IssueKind.TASK)).toBe(true);
    expect(mayDeleteIssue(holding(Permission.ISSUE_WRITE), IssueKind.TASK)).toBe(false);
  });

  it('needs issue.delete.bug as well for a bug — the seeded Tester has only the first', () => {
    expect(mayDeleteIssue(holding(Permission.ISSUE_DELETE), IssueKind.BUG)).toBe(false);
    expect(mayDeleteIssue(holding(Permission.ISSUE_DELETE, Permission.ISSUE_DELETE_BUG), IssueKind.BUG)).toBe(true);
    expect(mayDeleteIssue(holding(Permission.ISSUE_DELETE_BUG), IssueKind.BUG)).toBe(false);
  });
});
