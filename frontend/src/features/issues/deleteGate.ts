import { IssueKind, Permission } from '@/types/enums';

/**
 * May this caller delete an issue of `kind`? The mirror of `DELETE /issues/:id`:
 * the route needs `issue.delete`, and a bug additionally `issue.delete.bug`
 * (`delete-issue.use-case.ts`). Boards used to show Delete on `issue.write`,
 * so a seeded Tester — `issue.delete` but not `issue.delete.bug` — got a
 * delete button on every bug that did nothing (QA 18/10, R13).
 */
export function mayDeleteIssue(has: (p: Permission) => boolean, kind: string | undefined): boolean {
  if (!has(Permission.ISSUE_DELETE)) return false;
  return kind !== IssueKind.BUG || has(Permission.ISSUE_DELETE_BUG);
}
