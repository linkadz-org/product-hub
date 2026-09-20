import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { GetCodeLinksUseCase } from './get-code-links.use-case';
import { CodeLinkRecord } from '../repositories/code-link.repository';
import {
  CodeLinkKind,
  CodeLinkMatchedBy,
  CodeLinkSubject,
} from '../domain/github.types';

/**
 * The four-way comparison every read narrowed by a permission owes: an
 * **existing** unreadable subject, a **ghost** id naming nothing, a
 * **deleted** subject, and **another tenant's** id must all answer the same.
 *
 * The deleted case is the one that bit this route. Issues are hard-deleted and
 * `ICodeLinkRepository` has no delete, so a deleted bug's rows are orphaned:
 * they outlive the issue, and `findById` answering null for them made the
 * "fall through on a miss" branch hand a task-only reader the branch names and
 * commit subjects quoting the bug's ref and title — non-empty where a ghost id
 * is empty.
 */

/** A row as the store holds it — deliberately quoting the ref and title,
 *  because that's the content the narrowing exists to hide. */
function row(over: Partial<CodeLinkRecord>): CodeLinkRecord {
  return {
    id: 'cl-1',
    tenantId: 't1',
    subjectType: CodeLinkSubject.ISSUE,
    subjectId: 's1',
    roadmapId: '',
    kind: CodeLinkKind.COMMIT,
    repo: 'acme/app',
    sha: 'abc1234def5678',
    number: 0,
    title: 'fix(BUG-1): the crash on the secret screen',
    branch: 'fix/BUG-1-the-crash-on-the-secret-screen',
    baseBranch: '',
    state: '',
    authorName: 'Dev',
    authorAvatarUrl: '',
    url: 'https://github.com/acme/app/commit/abc1234',
    matchedBy: CodeLinkMatchedBy.BRANCH,
    occurredAt: new Date('2026-01-01'),
    ciState: '',
    ciContext: '',
    ciBranch: '',
    ciUrl: '',
    ciAt: null,
    createdAt: new Date('2026-01-01'),
    ...over,
  };
}

type FakeIssue = { tenantId: string; kind: IssueKind } | null;

/**
 * Builds the use-case over two fakes that behave like the real stores:
 * `findForSubject` is **tenant-scoped at the query** (so another tenant's id
 * matches nothing), and `findById` is **not** tenant-scoped (the real one
 * isn't either — the caller compares `tenantId` itself).
 */
function build(opts: {
  /** Rows keyed by `${tenantId}:${subjectId}` — the store's own scoping. */
  rows?: Record<string, CodeLinkRecord[]>;
  /** Issues keyed by id — absent means deleted, or never existed. */
  issues?: Record<string, { tenantId: string; kind: IssueKind }>;
}) {
  const rowsByKey = opts.rows ?? {};
  const issuesById = opts.issues ?? {};
  let issueLookups = 0;
  const links = {
    findForSubject: async (tenantId: string, subjectId: string) =>
      rowsByKey[`${tenantId}:${subjectId}`] ?? [],
  };
  const issues = {
    findById: async (id: string): Promise<FakeIssue> => {
      issueLookups += 1;
      return issuesById[id] ?? null;
    },
  };
  return {
    uc: new GetCodeLinksUseCase(links as never, issues as never),
    issueLookups: () => issueLookups,
  };
}

const TASK_ONLY = [IssueKind.TASK] as const;
const BOTH_KINDS = [IssueKind.TASK, IssueKind.BUG] as const;

describe('GetCodeLinksUseCase', () => {
  describe('an issue subject, read by someone who may not read bugs', () => {
    /** The same four subject ids, each set up as one of the four cases. */
    const rows = {
      't1:existing-bug': [row({ subjectId: 'existing-bug' })],
      // Hard-deleted: the issue is gone, its rows are not.
      't1:deleted-bug': [row({ id: 'cl-2', subjectId: 'deleted-bug' })],
      // Another tenant's bug and its rows — reachable only under t2.
      't2:other-tenant-bug': [
        row({ id: 'cl-3', tenantId: 't2', subjectId: 'other-tenant-bug' }),
      ],
    };
    const issues = {
      'existing-bug': { tenantId: 't1', kind: IssueKind.BUG },
      'other-tenant-bug': { tenantId: 't2', kind: IssueKind.BUG },
    };
    const ask = (subjectId: string) =>
      build({ rows, issues }).uc.execute({
        tenantId: 't1',
        subjectId,
        readableKinds: TASK_ONLY,
        canReadRoadmapItems: true,
      });

    it.each([
      ['an existing bug', 'existing-bug'],
      ['a ghost id', 'no-such-id'],
      ['a deleted bug whose links were orphaned', 'deleted-bug'],
      ["another tenant's bug", 'other-tenant-bug'],
    ])('answers the empty list for %s', async (_label, subjectId) => {
      const result = await ask(subjectId);
      expect(result.isSuccess).toBe(true);
      expect(result.getValue()).toEqual([]);
    });

    it('still returns a readable task\'s links', async () => {
      const { uc } = build({
        rows: { 't1:task-1': [row({ subjectId: 'task-1', title: 'feat(ENG-2): x' })] },
        issues: { 'task-1': { tenantId: 't1', kind: IssueKind.TASK } },
      });
      const result = await uc.execute({
        tenantId: 't1',
        subjectId: 'task-1',
        readableKinds: TASK_ONLY,
        canReadRoadmapItems: true,
      });
      expect(result.getValue().map((r) => r.subjectId)).toEqual(['task-1']);
    });

    it('returns the bug\'s links to a reader who holds issue.read.bug', async () => {
      const result = await build({ rows, issues }).uc.execute({
        tenantId: 't1',
        subjectId: 'existing-bug',
        readableKinds: BOTH_KINDS,
        canReadRoadmapItems: true,
      });
      expect(result.getValue().map((r) => r.id)).toEqual(['cl-1']);
    });

    it('never consults the issue store when nothing is linked', async () => {
      const b = build({ rows, issues });
      await b.uc.execute({
        tenantId: 't1',
        subjectId: 'no-such-id',
        readableKinds: TASK_ONLY,
        canReadRoadmapItems: true,
      });
      expect(b.issueLookups()).toBe(0);
    });
  });


  describe('a roadmap-item subject, read by someone without roadmap.read', () => {
    const item = (subjectId: string, id: string, tenantId = 't1') =>
      row({
        id,
        tenantId,
        subjectId,
        subjectType: CodeLinkSubject.ROADMAP_ITEM,
        roadmapId: 'rm-1',
        title: 'feat(RM-7): the unreleased pricing experiment',
        branch: 'feat/RM-7-pricing-experiment',
      });
    const rows = {
      't1:existing-item': [item('existing-item', 'cl-1')],
      't1:deleted-item': [item('deleted-item', 'cl-2')],
      't2:other-tenant-item': [item('other-tenant-item', 'cl-3', 't2')],
    };
    // A roadmap item is never in the issue store — every lookup would be a
    // miss, which is exactly the fall-through this route keeps for them.
    const ask = (subjectId: string, canReadRoadmapItems: boolean) =>
      build({ rows }).uc.execute({
        tenantId: 't1',
        subjectId,
        readableKinds: BOTH_KINDS,
        canReadRoadmapItems,
      });

    it.each([
      ['an existing item', 'existing-item'],
      ['a ghost id', 'no-such-id'],
      ['a deleted item whose links were orphaned', 'deleted-item'],
      ["another tenant's item", 'other-tenant-item'],
    ])('answers the empty list for %s', async (_label, subjectId) => {
      const result = await ask(subjectId, false);
      expect(result.isSuccess).toBe(true);
      expect(result.getValue()).toEqual([]);
    });

    it("returns the item's links to a reader who holds roadmap.read", async () => {
      const result = await ask('existing-item', true);
      expect(result.getValue().map((r) => r.id)).toEqual(['cl-1']);
    });

    it('does not consult the issue store for a roadmap-item subject', async () => {
      const b = build({ rows });
      await b.uc.execute({
        tenantId: 't1',
        subjectId: 'existing-item',
        readableKinds: BOTH_KINDS,
        canReadRoadmapItems: true,
      });
      expect(b.issueLookups()).toBe(0);
    });
  });
});
