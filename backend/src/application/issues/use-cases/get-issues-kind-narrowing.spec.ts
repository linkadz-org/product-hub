/**
 * D2 — the narrowed-to-empty short-circuit must be **indistinguishable** from a
 * query that genuinely matched nothing.
 *
 * `GetIssuesUseCase` answers an empty page rather than a 403 when the caller
 * asked only for a kind they may not read. That is the right shape, but the
 * envelope has to match: it defaulted `limit` to 10 while the repository
 * defaults it to 200, so the number in the response told the caller which of
 * the two had happened — a small fingerprint, but a fingerprint of exactly the
 * thing the empty answer exists to hide.
 */
import { IssueKind } from '../domain/enums/issue.enums';
import { QueryIssueDto } from '../dtos/query-issue.dto';
import { GetIssuesUseCase } from './get-issues.use-case';

const TENANT = 't1';
const ME = 'user-me';

/** Mirrors the repository's own defaults (`limit ?? 200`, `Math.max(1, …)`). */
function repositoryAnsweringEmpty() {
  return {
    childRollups: async () => ({}),
    findByTenant: async (_t: string, query: QueryIssueDto) => {
      const limit = query.limit ?? 200;
      return { data: [], total: 0, page: query.page ?? 1, limit, totalPages: 1 };
    },
  };
}

function useCase(): GetIssuesUseCase {
  return new GetIssuesUseCase(
    repositoryAnsweringEmpty() as never,
    { findById: async () => null } as never,
    { ensureCyclesCurrent: async () => undefined } as never,
  );
}

describe('GetIssuesUseCase — narrowed away vs genuinely empty', () => {
  it('returns the same envelope for both, so the answer says nothing', async () => {
    const uc = useCase();

    // Asked for bugs, may only read tasks → short-circuit, never a query.
    const narrowed = await uc.execute({
      tenantId: TENANT,
      userId: ME,
      query: { kind: [IssueKind.BUG] } as QueryIssueDto,
      readableKinds: [IssueKind.TASK],
    });

    // Asked for tasks, may read tasks, nothing matched → the real query.
    const empty = await uc.execute({
      tenantId: TENANT,
      userId: ME,
      query: { kind: [IssueKind.TASK] } as QueryIssueDto,
      readableKinds: [IssueKind.TASK],
    });

    expect(narrowed.getValue()).toEqual(empty.getValue());
  });

  it("honours an explicit limit on the short-circuit, like the repository does", async () => {
    const narrowed = await useCase().execute({
      tenantId: TENANT,
      userId: ME,
      query: { kind: [IssueKind.BUG], limit: 25, page: 2 } as QueryIssueDto,
      readableKinds: [IssueKind.TASK],
    });
    expect(narrowed.getValue()).toEqual({
      data: [],
      total: 0,
      page: 2,
      limit: 25,
      totalPages: 1,
      // The page shape now carries sub-task tallies; an empty page has none.
      rollups: {},
    });
  });
});

describe('GetIssuesUseCase sub-task tally', () => {
  it('counts only the children of a kind the caller may read', async () => {
    const childRollups = jest.fn(async () => ({}));
    const uc = new GetIssuesUseCase(
      {
        childRollups,
        findByTenant: async () => ({ data: [], total: 0, page: 1, limit: 200, totalPages: 1 }),
      } as never,
      { findById: async () => null } as never,
      { ensureCyclesCurrent: async () => undefined } as never,
    );
    await uc.execute({
      tenantId: TENANT,
      userId: ME,
      query: {} as QueryIssueDto,
      readableKinds: [IssueKind.TASK],
    });
    expect(childRollups).toHaveBeenCalledWith(TENANT, [], [IssueKind.TASK]);
  });
});
