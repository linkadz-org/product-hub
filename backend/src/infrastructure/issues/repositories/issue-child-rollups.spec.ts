import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { childRollupMatch } from './issue.repository';

describe('childRollupMatch', () => {
  it('counts every child when no kinds are named — the status cascade needs the whole set', () => {
    expect(childRollupMatch('t1', ['p1'])).toEqual({ tenantId: 't1', parentId: { $in: ['p1'] } });
  });

  it('narrows to the named kinds for a reader who may not see them all', () => {
    expect(childRollupMatch('t1', ['p1'], [IssueKind.TASK])).toEqual({
      tenantId: 't1',
      parentId: { $in: ['p1'] },
      kind: { $in: [IssueKind.TASK] },
    });
  });
});
