/**
 * `GET /v1/inbox` was `@AuthenticatedOnly()` with **no** permission check in
 * either the route or the use-case, and it recomputes itself live on every
 * poll. It fed any signed-in caller:
 *
 * - `ASSIGNED_BUG` rows — a bug's `title` and its `reporterName`, with no
 *   `issue.read.bug`;
 * - `MENTION` rows — the first 100 characters of a **bug comment body**, with
 *   no `issue.read.bug`;
 * - `DOC_MENTION` rows — the first 100 characters of a **doc page comment
 *   body**, with no `doc.read`.
 *
 * Same class as the favourites leak, and strictly worse: favourites serves a
 * snapshot frozen at pin time, this is recomputed every poll.
 *
 * **Omit, never count.** A dropped item never enters `items`, so it cannot
 * reach `unseenCount` either — a badge that counts rows the list will not
 * show is its own bug, and the count is the one number that would still
 * signal "something happened on a bug you may not read".
 */
import { IssueEntity } from '@application/issues/domain/entities/issue.entity';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { ALL_ISSUE_KINDS } from '@application/issues/domain/issue-read-access';
import { CommentEntity } from '@application/activity/domain/entities/comment.entity';
import { GetInboxUseCase, InboxResult } from './get-inbox.use-case';
import { MarkInboxSeenUseCase } from './mark-inbox-seen.use-case';
import { InboxKind } from '../domain/inbox-kind.enum';

const TENANT = 't1';
const OTHER_TENANT = 't2';
const ME = 'user-me';

function bugAssignedToMe(tenantId = TENANT): IssueEntity {
  const created = IssueEntity.create({
    kind: IssueKind.BUG,
    tenantId,
    teamId: 'team-1',
    title: 'Payment page throws on submit',
    createdBy: 'user-other',
    reporterName: 'Quyen the reporter',
    shortId: 'BUG-1',
    assignees: [{ id: ME, name: 'Me' }],
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

function mentionOnBug(): CommentEntity {
  const created = CommentEntity.create({
    tenantId: TENANT,
    authorId: 'user-other',
    authorName: 'Other Person',
    body: 'the card number is logged in plaintext, see line 40',
    bugId: 'bug-uuid-1',
    mentions: [ME],
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

function mentionOnDocPage(): CommentEntity {
  const created = CommentEntity.create({
    tenantId: TENANT,
    authorId: 'user-other',
    authorName: 'Other Person',
    body: 'the Q4 pricing floor lands at 180k — do not share',
    docId: 'doc-1',
    docPageId: 'page-1',
    mentions: [ME],
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

interface World {
  mentions?: CommentEntity[];
  assigned?: IssueEntity[];
}

function build(world: World) {
  const asked: { kinds?: unknown } = {};
  const users = { findById: async () => ({ isInboxItemRead: () => false }) };
  const issues = {
    findByTenant: async (tenantId: string, query: { kind?: unknown }) => {
      asked.kinds = query.kind;
      const data = (world.assigned ?? []).filter((i) => i.tenantId === tenantId);
      return { data, total: data.length, page: 1, limit: 50, totalPages: 1 };
    },
  };
  const comments = {
    findMentionsForUser: async (tenantId: string) =>
      (world.mentions ?? []).filter((c) => c.tenantId === tenantId),
  };
  return {
    useCase: new GetInboxUseCase(users as never, issues as never, comments as never),
    asked,
  };
}

const TASK_ONLY = {
  readableKinds: [IssueKind.TASK] as readonly IssueKind[],
  canReadDocs: false,
};
const READS_EVERYTHING = {
  readableKinds: ALL_ISSUE_KINDS,
  canReadDocs: true,
};

const run = (world: World, who: typeof TASK_ONLY) =>
  build(world)
    .useCase.execute({ tenantId: TENANT, userId: ME, ...who })
    .then((r) => r.getValue());

/** Everything the payload could carry, as one string, for leak assertions. */
const body = (r: InboxResult) => JSON.stringify(r);

describe('GET /inbox drops what the caller may not read', () => {
  describe('assigned bugs', () => {
    it("hides a bug's title and reporter from a task-only reader", async () => {
      const r = await run({ assigned: [bugAssignedToMe()] }, TASK_ONLY);
      expect(r.items).toEqual([]);
      expect(body(r)).not.toContain('Payment page');
      expect(body(r)).not.toContain('Quyen the reporter');
    });

    it('never asks the issue store at all when bugs are unreadable', async () => {
      // The section is bugs-only, so an unreadable bug kind means there is
      // nothing to fetch — don't spend the query on a poll loop.
      const { useCase, asked } = build({ assigned: [bugAssignedToMe()] });
      await useCase.execute({ tenantId: TENANT, userId: ME, ...TASK_ONLY });
      expect(asked.kinds).toBeUndefined();
    });

    it('still serves it to a reader holding issue.read.bug', async () => {
      const r = await run({ assigned: [bugAssignedToMe()] }, READS_EVERYTHING);
      expect(r.items).toHaveLength(1);
      expect(r.items[0]).toMatchObject({
        kind: InboxKind.ASSIGNED_BUG,
        title: 'Payment page throws on submit',
        actorName: 'Quyen the reporter',
      });
    });
  });

  describe('mentions', () => {
    it("hides a bug comment's body from a task-only reader", async () => {
      const r = await run({ mentions: [mentionOnBug()] }, TASK_ONLY);
      expect(r.items).toEqual([]);
      expect(body(r)).not.toContain('card number');
      expect(body(r)).not.toContain('bug-uuid-1');
    });

    it("hides a doc page comment's body from a reader without doc.read", async () => {
      const r = await run({ mentions: [mentionOnDocPage()] }, {
        readableKinds: ALL_ISSUE_KINDS,
        canReadDocs: false,
      });
      expect(r.items).toEqual([]);
      expect(body(r)).not.toContain('pricing floor');
      expect(body(r)).not.toContain('page-1');
    });

    it('serves both to a reader holding issue.read.bug and doc.read', async () => {
      const r = await run(
        { mentions: [mentionOnBug(), mentionOnDocPage()] },
        READS_EVERYTHING,
      );
      expect(r.items.map((i) => i.kind).sort()).toEqual(
        [InboxKind.DOC_MENTION, InboxKind.MENTION].sort(),
      );
    });

    it('serves a doc mention to a doc reader who may not read bugs, and drops the bug one', async () => {
      const r = await run({ mentions: [mentionOnBug(), mentionOnDocPage()] }, {
        readableKinds: [IssueKind.TASK],
        canReadDocs: true,
      });
      expect(r.items.map((i) => i.kind)).toEqual([InboxKind.DOC_MENTION]);
    });
  });

  describe('the badge counts only what the list shows', () => {
    it('omits a dropped item from unseenCount as well as from items', async () => {
      const r = await run(
        { assigned: [bugAssignedToMe()], mentions: [mentionOnBug(), mentionOnDocPage()] },
        TASK_ONLY,
      );
      expect(r.items).toEqual([]);
      expect(r.unseenCount).toBe(0);
    });

    it('counts what it does show', async () => {
      const r = await run(
        { assigned: [bugAssignedToMe()], mentions: [mentionOnBug(), mentionOnDocPage()] },
        READS_EVERYTHING,
      );
      expect(r.unseenCount).toBe(r.items.length);
      expect(r.unseenCount).toBe(3);
    });
  });

  describe('four ways to ask, one answer', () => {
    // A real bug, a ghost, a deleted issue and another tenant's must all give
    // a task-only reader the *same* inbox — otherwise the feed is still an
    // existence oracle, just a quieter one.
    it('is indistinguishable across bug / ghost / deleted / other tenant', async () => {
      const real = await run(
        { assigned: [bugAssignedToMe()], mentions: [mentionOnBug()] },
        TASK_ONLY,
      );
      const ghost = await run({}, TASK_ONLY);
      // Deleted: the rows are gone (nothing cascades comments, but the issue
      // query simply misses).
      const deleted = await run({ assigned: [], mentions: [] }, TASK_ONLY);
      // Another tenant's: the repository is tenant-scoped, so it returns none.
      const foreign = await run(
        { assigned: [bugAssignedToMe(OTHER_TENANT)] },
        TASK_ONLY,
      );

      expect(real).toEqual({ items: [], unseenCount: 0, seenAt: null });
      expect(ghost).toEqual(real);
      expect(deleted).toEqual(real);
      expect(foreign).toEqual(real);
    });
  });
});

/**
 * The third site, and the reason to read the whole use-case rather than the
 * two branches that were reported: `POST /inbox/seen` is a **second caller of
 * `GetInboxUseCase`**. It hands back no content, so it is not a leak — but an
 * ungated recompute there would store read-keys for rows the caller never
 * saw, and if the missing permission were granted later those notifications
 * would arrive already read.
 */
describe('POST /inbox/seen acknowledges only the narrowed feed', () => {
  function build(assigned: IssueEntity[], mentions: CommentEntity[]) {
    const marked: string[][] = [];
    const user = {
      tenantId: TENANT,
      isInboxItemRead: () => false,
      markInboxItemsRead: (keys: string[]) => marked.push(keys),
    };
    const users = { findById: async () => user, update: async () => undefined };
    const issues = {
      findByTenant: async () => ({
        data: assigned,
        total: assigned.length,
        page: 1,
        limit: 50,
        totalPages: 1,
      }),
    };
    const comments = { findMentionsForUser: async () => mentions };
    const getInbox = new GetInboxUseCase(users as never, issues as never, comments as never);
    return {
      useCase: new MarkInboxSeenUseCase(users as never, getInbox),
      marked,
    };
  }

  it('marks nothing read for a task-only reader whose feed is all bugs', async () => {
    const { useCase, marked } = build([bugAssignedToMe()], [mentionOnBug()]);
    const r = await useCase.execute({ tenantId: TENANT, userId: ME, ...TASK_ONLY });
    expect(r.isSuccess).toBe(true);
    expect(marked).toEqual([[]]);
  });

  it('marks the same rows the list route would have shown', async () => {
    const { useCase, marked } = build([bugAssignedToMe()], [mentionOnBug()]);
    await useCase.execute({ tenantId: TENANT, userId: ME, ...READS_EVERYTHING });
    expect(marked[0]).toHaveLength(2);
  });
});
