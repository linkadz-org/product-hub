import { Permission } from '@core/interfaces';
import { IssueKind } from './enums/issue.enums';

/**
 * Tasks and bugs are one collection but **two read permissions**
 * (`issue.read.task`, `issue.read.bug`), so a custom role can hold one
 * without the other. Everything that reads an issue narrows by these two
 * helpers rather than re-deriving the rule, so the split means the same thing
 * on every surface.
 */

/**
 * Both kinds — "no kind narrowing here". Spelled out at each call site that
 * uses it (MCP, public share links) with the reason that surface is gated
 * some other way, so a read that skips the kind split is always a visible,
 * deliberate choice rather than an omitted argument.
 */
export const ALL_ISSUE_KINDS: readonly IssueKind[] = [IssueKind.TASK, IssueKind.BUG];

/** Which kinds this permission set may read — `[]` when neither. */
export function readableIssueKinds(permissions: ReadonlySet<Permission>): IssueKind[] {
  const kinds: IssueKind[] = [];
  if (permissions.has(Permission.ISSUE_READ_TASK)) kinds.push(IssueKind.TASK);
  if (permissions.has(Permission.ISSUE_READ_BUG)) kinds.push(IssueKind.BUG);
  return kinds;
}

/**
 * May a caller who may read `readableKinds` open *this* issue? An issue with
 * no `kind` recorded reads as a task — the schema default.
 */
export function mayReadIssueOfKind(
  readableKinds: readonly IssueKind[],
  kind: string | undefined,
): boolean {
  return readableKinds.includes(kind === IssueKind.BUG ? IssueKind.BUG : IssueKind.TASK);
}

/**
 * The kinds a list read should actually query: what the caller asked for,
 * narrowed to what they may read — or, when they asked for nothing, simply
 * what they may read. `[]` means "nothing to return": the caller asked only
 * for a kind they cannot read, and the query must **not** run unfiltered (an
 * empty `kind` filter is dropped by the repository, which would return
 * everything).
 */
export function narrowIssueKinds(
  asked: readonly IssueKind[] | undefined,
  readableKinds: readonly IssueKind[],
): IssueKind[] {
  if (!asked?.length) return [...readableKinds];
  return asked.filter((k) => readableKinds.includes(k));
}
