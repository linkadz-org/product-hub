import { CreateIssueUseCase } from './create-issue.use-case';
import { IssueKind } from '../domain/enums/issue.enums';
import { ISSUE_KIND_NOT_READABLE } from '../domain/issue-read-access';

/**
 * A write gate on the split-read domain implies the read gate — and that
 * includes *creating*. QA on 2026-10-14: a "Task only" role (issue.write,
 * issue.read.task) clicked New bug, the bug was saved, and the very next
 * screen told them their own bug did not exist. A role that cannot follow a
 * bug it filed should not be able to file one.
 */
function build() {
  const saved: unknown[] = [];
  let seq = 0;
  const useCase = new CreateIssueUseCase(
    {
      findByRef: async () => null,
      save: async (issue: unknown) => {
        saved.push(issue);
        return issue;
      },
    } as never,
    { findManyByIds: async () => [], findById: async () => null } as never,
    { findByKey: async () => null, findById: async () => null } as never,
    { findById: async () => null, findByTeam: async () => [] } as never,
    { notify: async () => undefined } as never,
    { next: async () => ++seq, current: async () => seq, ensureAtLeast: async () => undefined } as never,
    { execute: async () => undefined } as never,
  );
  return { useCase, saved };
}

const request = (kind: IssueKind, readableKinds: IssueKind[], personal = false) => ({
  tenantId: 't1',
  createdBy: 'u1',
  createdByName: 'U',
  readableKinds,
  dto: { kind, title: 'x', personal } as never,
});

describe('CreateIssueUseCase — creating needs the read permission for that kind', () => {
  it('refuses to create a bug for a caller who may only read tasks', async () => {
    const { useCase, saved } = build();
    const result = await useCase.execute(request(IssueKind.BUG, [IssueKind.TASK]));
    expect(result.isFailure).toBe(true);
    expect(result.error).toBe(ISSUE_KIND_NOT_READABLE);
    expect(saved).toHaveLength(0);
  });

  it('refuses to create a task for a caller who may only read bugs', async () => {
    const { useCase } = build();
    const result = await useCase.execute(request(IssueKind.TASK, [IssueKind.BUG]));
    expect(result.error).toBe(ISSUE_KIND_NOT_READABLE);
  });

  it('creates the kind the caller can read', async () => {
    const { useCase, saved } = build();
    const result = await useCase.execute(request(IssueKind.TASK, [IssueKind.TASK]));
    expect(result.isSuccess).toBe(true);
    expect(saved).toHaveLength(1);
  });

  it('judges a personal issue as the task it always becomes', async () => {
    const { useCase } = build();
    const result = await useCase.execute(request(IssueKind.BUG, [IssueKind.TASK], true));
    expect(result.isSuccess).toBe(true);
  });
});
