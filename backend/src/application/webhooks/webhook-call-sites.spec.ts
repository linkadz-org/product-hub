/**
 * Every outbound message states the read permission its content needs, so the
 * notifier can hold it back from a channel whose audience role can't read it.
 * These rows pin what each call site asks for.
 */
import { Permission } from '@core/interfaces';
import { IssueEntity } from '@application/issues/domain/entities/issue.entity';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { ALL_ISSUE_KINDS } from '@application/issues/domain/issue-read-access';
import { CreateIssueUseCase } from '@application/issues/use-cases/create-issue.use-case';
import { CreateIssueCommentUseCase } from '@application/activity/use-cases/issue-comment.use-cases';
import { CreateDocCommentUseCase } from '@application/activity/use-cases/doc-comment.use-cases';
import { CreateRoadmapItemCommentUseCase } from '@application/activity/use-cases/roadmap-item-comment.use-cases';
import { NotifyOptions } from './notifier.port';

const TENANT = 't1';

function recorder() {
  const calls: NotifyOptions[] = [];
  return {
    calls,
    notifier: {
      notify: async (_t: string, _e: string, _text: string, opts: NotifyOptions) => {
        calls.push(opts);
      },
    } as never,
  };
}

function issueOf(kind: IssueKind, over: Record<string, unknown> = {}): IssueEntity {
  return IssueEntity.create({
    kind,
    tenantId: TENANT,
    title: 'Secret title',
    createdBy: 'u1',
    shortId: kind === IssueKind.BUG ? 'BUG-1' : 'TSK-1',
    ...over,
  } as never).getValue();
}

const comments = {
  append: async () => undefined,
  findById: async () => null,
} as never;

const mention = { body: '<p>hi</p>', mentions: ['u2'] } as never;

describe('issue comment mention', () => {
  const run = async (issue: IssueEntity) => {
    const { calls, notifier } = recorder();
    const uc = new CreateIssueCommentUseCase(
      comments,
      { findById: async () => issue } as never,
      notifier,
      // The author may read every kind; the kind rule has its own spec.
      { permissionsFor: async () => new Set(Object.values(Permission)) } as never,
    );
    await uc.execute({
      tenantId: TENANT,
      issueId: issue.id.toString(),
      authorId: 'u1',
      authorName: 'U',
      dto: mention,
    });
    return calls;
  };

  it('needs bug read on a bug', async () => {
    expect((await run(issueOf(IssueKind.BUG)))[0].requires).toEqual([Permission.ISSUE_READ_BUG]);
  });

  it('needs task read on a task', async () => {
    expect((await run(issueOf(IssueKind.TASK)))[0].requires).toEqual([Permission.ISSUE_READ_TASK]);
  });

  it('never posts a personal task — it is private to its owner', async () => {
    expect(await run(issueOf(IssueKind.TASK, { ownerId: 'u1' }))).toEqual([]);
  });
});

describe('doc comment mention', () => {
  it('needs doc read', async () => {
    const { calls, notifier } = recorder();
    const uc = new CreateDocCommentUseCase(
      comments,
      { findById: async () => ({ tenantId: TENANT, docId: 'd1', title: 'Page' }) } as never,
      notifier,
    );
    await uc.execute({
      tenantId: TENANT,
      docId: 'd1',
      pageId: 'p1',
      authorId: 'u1',
      authorName: 'U',
      dto: mention,
    });
    expect(calls[0].requires).toEqual([Permission.DOC_READ]);
  });
});

describe('roadmap item comment mention', () => {
  it('needs roadmap read', async () => {
    const { calls, notifier } = recorder();
    const uc = new CreateRoadmapItemCommentUseCase(
      comments,
      {
        findById: async () => ({ tenantId: TENANT, items: [{ id: 'i1', title: 'Item' }] }),
      } as never,
      notifier,
    );
    await uc.execute({
      tenantId: TENANT,
      roadmapId: 'r1',
      itemId: 'i1',
      authorId: 'u1',
      authorName: 'U',
      dto: mention,
    });
    expect(calls[0].requires).toEqual([Permission.ROADMAP_READ]);
  });
});

describe('bug created / assigned', () => {
  it('needs bug read for both messages', async () => {
    const { calls, notifier } = recorder();
    const uc = new CreateIssueUseCase(
      { findByRef: async () => null, save: async (i: unknown) => i } as never,
      {
        findById: async () => ({ id: { toString: () => 'u2' }, tenantId: TENANT, name: 'Dev' }),
      } as never,
      { findByKey: async () => null, findById: async () => null } as never,
      { findById: async () => null, findByTeam: async () => [] } as never,
      notifier,
      { next: async () => 1, current: async () => 1, ensureAtLeast: async () => undefined } as never,
      { execute: async () => undefined } as never,
    );
    const r = await uc.execute({
      tenantId: TENANT,
      createdBy: 'u1',
      createdByName: 'U',
      readableKinds: ALL_ISSUE_KINDS,
      dto: { kind: IssueKind.BUG, title: 'Crash', assigneeIds: ['u2'] } as never,
    });
    expect(r.isSuccess).toBe(true);
    expect(calls.map((c) => c.requires)).toEqual([
      [Permission.ISSUE_READ_BUG],
      [Permission.ISSUE_READ_BUG],
    ]);
  });
});
