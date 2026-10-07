import { Result } from '@shared/logic/result';
import { Permission } from '@core/interfaces';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { ApiKeyScope } from '@application/api-keys/domain/api-key.enums';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { McpDeleteIssueUseCase, type McpActor } from './mcp.use-cases';

/**
 * `delete_issue` — the fifth write site on the split-read domain, and the one
 * the "a write gate implies the read gate" rule (commit 7a74de1) was not
 * applied to. Recorded as ruling P42 and left as a follow-up; this closes it.
 *
 * Both paths are MCP-only (`DELETE /v1/issues/:id` answers `{ok:true}` and
 * leaks nothing), and both read a bug's content to a caller holding no
 * `issue.read.bug`:
 *
 *  1. **The refusal message.** The blocking-subtask list was read with
 *     `ALL_ISSUE_KINDS`, so deleting a *task* whose child is a *bug* put that
 *     bug's title in the error text. The old comment defended not narrowing —
 *     narrowing would hide a child while still refusing the delete, which
 *     reads as a bug — and that argument is right about the *count*, not about
 *     the titles. So the count stays kind-blind and authoritative while the
 *     titles narrow to what the caller may read; an unreadable child is folded
 *     into "and N more", which still explains the refusal.
 *
 *  2. **The success snapshot.** `{id, kind, shortId, title}` for a deleted bug
 *     was gated on `issue.delete.bug` alone. A custom role holding delete-bug
 *     without read-bug is expressible from the Roles screen's Advanced list,
 *     so the delete now requires the matching read and answers the same
 *     `Issue "…" not found` a ghost ref gets.
 */
function resolverWith(...perms: Permission[]): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => 'custom' } as never,
    { findByKey: async () => ({ key: 'custom', permissions: perms }) } as never,
  );
}

const actor: McpActor = {
  tenantId: 't1',
  keyId: 'k1',
  keyName: 'CI',
  userId: 'u1',
  scope: ApiKeyScope.READ_WRITE_DELETE,
  clientName: 'claude-code/1.0',
};

const BUG_TITLE = 'Payment page throws on submit';

function issue(kind: IssueKind, shortId: string, title: string) {
  return { id: { toString: () => `uuid-${shortId}` }, shortId, title, kind };
}

function harness(opts: {
  target: ReturnType<typeof issue>;
  children?: { shortId: string; title: string; kind: IssueKind }[];
  perms: Permission[];
}) {
  const children = opts.children ?? [];
  const deleteIssue = { execute: jest.fn().mockResolvedValue(Result.ok<void>()) };
  const getIssues = {
    execute: jest.fn(async ({ readableKinds }: { readableKinds?: IssueKind[] }) =>
      Result.ok({
        // The repository honours `readableKinds`; the fake must too, or this
        // spec would pass on a narrowing that never reaches the query.
        data: readableKinds
          ? children.filter((c) => readableKinds.includes(c.kind))
          : children,
      }),
    ),
  };
  const issues = {
    findByRef: jest.fn().mockResolvedValue(opts.target),
    countChildren: jest.fn().mockResolvedValue(children.length),
  };
  const users = { findById: jest.fn().mockResolvedValue({ name: 'Ada' }) };
  const events = { append: jest.fn().mockResolvedValue(undefined) };
  const useCase = new McpDeleteIssueUseCase(
    deleteIssue as never,
    getIssues as never,
    issues as never,
    users as never,
    events as never,
    resolverWith(...opts.perms),
  );
  return { useCase, deleteIssue, getIssues };
}

/** "Tasks only, may delete" — expressible from the Roles screen. */
const TASK_DELETER = [
  Permission.ISSUE_READ_TASK,
  Permission.ISSUE_WRITE,
  Permission.ISSUE_DELETE,
  Permission.ISSUE_DELETE_BUG,
];

describe('delete_issue does not read across the kind split', () => {
  it('keeps a blocking bug subtask out of the refusal message', async () => {
    const { useCase, deleteIssue } = harness({
      target: issue(IssueKind.TASK, 'TSK-7', 'Parent task'),
      children: [{ shortId: 'BUG-1', title: BUG_TITLE, kind: IssueKind.BUG }],
      perms: TASK_DELETER,
    });

    const result = await useCase.execute({ actor, dto: { issue: 'TSK-7' } });

    expect(result.isFailure).toBe(true);
    expect(result.error).not.toContain(BUG_TITLE);
    expect(result.error).not.toContain('BUG-1');
    expect(deleteIssue.execute).not.toHaveBeenCalled();
  });

  it('still refuses, and still says how many children block it', async () => {
    const { useCase } = harness({
      target: issue(IssueKind.TASK, 'TSK-7', 'Parent task'),
      children: [{ shortId: 'BUG-1', title: BUG_TITLE, kind: IssueKind.BUG }],
      perms: TASK_DELETER,
    });

    const result = await useCase.execute({ actor, dto: { issue: 'TSK-7' } });

    expect(result.error).toMatch(/1 subtask/);
    expect(result.error).toMatch(/1 more/);
  });

  it('still names the children the caller may read', async () => {
    const { useCase } = harness({
      target: issue(IssueKind.TASK, 'TSK-7', 'Parent task'),
      children: [
        { shortId: 'TSK-8', title: 'Child task', kind: IssueKind.TASK },
        { shortId: 'BUG-1', title: BUG_TITLE, kind: IssueKind.BUG },
      ],
      perms: TASK_DELETER,
    });

    const result = await useCase.execute({ actor, dto: { issue: 'TSK-7' } });

    expect(result.error).toContain('TSK-8 · Child task');
    expect(result.error).not.toContain(BUG_TITLE);
    expect(result.error).toMatch(/2 subtask/);
  });

  it('refuses to delete a bug the caller may not read, as not found', async () => {
    const { useCase, deleteIssue } = harness({
      target: issue(IssueKind.BUG, 'BUG-1', BUG_TITLE),
      perms: TASK_DELETER,
    });

    const result = await useCase.execute({ actor, dto: { issue: 'BUG-1' } });

    expect(result.isFailure).toBe(true);
    expect(result.error).not.toContain(BUG_TITLE);
    expect(deleteIssue.execute).not.toHaveBeenCalled();
  });

  /** Indistinguishable from a ghost ref, or the refusal is an existence oracle. */
  it('answers an unreadable bug exactly as it answers a ref that matches nothing', async () => {
    const real = harness({
      target: issue(IssueKind.BUG, 'BUG-1', BUG_TITLE),
      perms: TASK_DELETER,
    });
    const realAnswer = await real.useCase.execute({ actor, dto: { issue: 'BUG-1' } });

    const ghost = harness({ target: null as never, perms: TASK_DELETER });
    const ghostAnswer = await ghost.useCase.execute({ actor, dto: { issue: 'BUG-1' } });

    expect(realAnswer.error).toBe(ghostAnswer.error);
  });

  it('lets a caller who may read bugs delete one, and still answers with the snapshot', async () => {
    const { useCase, deleteIssue } = harness({
      target: issue(IssueKind.BUG, 'BUG-1', BUG_TITLE),
      perms: [...TASK_DELETER, Permission.ISSUE_READ_BUG],
    });

    const result = await useCase.execute({ actor, dto: { issue: 'BUG-1' } });

    expect(result.isSuccess).toBe(true);
    expect(result.getValue()).toEqual(
      expect.objectContaining({ shortId: 'BUG-1', title: BUG_TITLE, kind: IssueKind.BUG }),
    );
    expect(deleteIssue.execute).toHaveBeenCalled();
  });

  it('leaves deleting a task alone for a task reader', async () => {
    const { useCase, deleteIssue } = harness({
      target: issue(IssueKind.TASK, 'TSK-7', 'Parent task'),
      perms: TASK_DELETER,
    });

    const result = await useCase.execute({ actor, dto: { issue: 'TSK-7' } });

    expect(result.isSuccess).toBe(true);
    expect(deleteIssue.execute).toHaveBeenCalled();
  });
});
