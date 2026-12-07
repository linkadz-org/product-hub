import { Permission } from '@core/interfaces';
import { UniqueEntityID } from '@core/domain';
import { CreateIssueLinkUseCase } from '@application/issue-links/use-cases/create-issue-link.use-case';
import { IssueKind as LinkIssueKind, RelationType } from '@application/issue-links/domain/relation-type.enum';
import {
  CreateIssueCommentUseCase,
  DeleteIssueCommentUseCase,
  UpdateIssueCommentUseCase,
} from '@application/activity/use-cases/issue-comment.use-cases';
import { CommentEntity } from '@application/activity/domain/entities/comment.entity';
import { IssueEntity } from '../domain/entities/issue.entity';
import { IssueKind } from '../domain/enums/issue.enums';
import { DeleteIssueUseCase } from './delete-issue.use-case';

/**
 * Writes on the split-read issue domain (QA 18/10, R6/R7/R9): a role that can't
 * read bugs commented on them, linked tasks to them and — the other way round —
 * a role that can't read tasks deleted them. Each success also told the caller
 * the hidden issue was real, since a ghost id answered 404. Every one of these
 * now answers an unreadable kind exactly as it answers a missing issue.
 */
const issue = (id: string, kind: IssueKind) =>
  IssueEntity.create(
    { kind, tenantId: 't1', title: `${kind} ${id}`, createdBy: 'u0' },
    new UniqueEntityID(id),
  ).getValue();

const TASK = issue('task-1', IssueKind.TASK);
const BUG = issue('bug-1', IssueKind.BUG);
const issues = { findById: jest.fn(async (id: string) => [TASK, BUG].find((i) => i.id.toString() === id) ?? null) };

/** Tom: reads tasks, not bugs — and holds the write permissions under test. */
const tasksOnly = {
  permissionsFor: jest.fn(
    async () => new Set([Permission.ISSUE_READ_TASK, Permission.COMMENT_WRITE, Permission.COMMENT_MODERATE]),
  ),
  can: jest.fn(async () => true),
};

describe('CreateIssueLinkUseCase', () => {
  const links = { create: jest.fn(async () => undefined) };
  const subject = () => new CreateIssueLinkUseCase(links as never, issues as never, tasksOnly as never);
  const link = (targetId: string) =>
    subject().execute({
      tenantId: 't1',
      createdBy: 'tom',
      issueType: LinkIssueKind.Task,
      sourceId: 'task-1',
      targetId,
      relationType: RelationType.RELATED_TO,
    });

  it('answers a hidden bug exactly like a ghost id, and writes nothing', async () => {
    const [hidden, ghost] = [await link('bug-1'), await link('nope')];
    expect(hidden.isFailure && ghost.isFailure).toBe(true);
    expect(hidden.error).toBe(ghost.error);
    expect(links.create).not.toHaveBeenCalled();
  });
});

describe('CreateIssueCommentUseCase', () => {
  const comments = { append: jest.fn(async () => undefined), save: jest.fn(async () => undefined), findById: jest.fn() };
  const notifier = { notify: jest.fn(async () => undefined) };

  it('refuses a thread of a kind the author may not read, in the not-found words', async () => {
    const subject = new CreateIssueCommentUseCase(
      comments as never,
      issues as never,
      notifier as never,
      tasksOnly as never,
    );
    const run = (issueId: string) =>
      subject.execute({ tenantId: 't1', issueId, authorId: 'tom', authorName: 'Tom', dto: { body: '<p>x</p>' } });

    const [hidden, ghost] = [await run('bug-1'), await run('nope')];
    expect(hidden.isFailure && ghost.isFailure).toBe(true);
    expect(hidden.error).toBe(ghost.error);
    expect(comments.append).not.toHaveBeenCalled();
    expect(comments.save).not.toHaveBeenCalled();
  });
});

describe('Update/DeleteIssueCommentUseCase', () => {
  const onBug = CommentEntity.create({
    tenantId: 't1',
    issueId: 'bug-1',
    authorId: 'someone',
    authorName: 'Someone',
    body: 'secret words',
  }).getValue();
  const comments = {
    findById: jest.fn(async () => onBug),
    update: jest.fn(async () => undefined),
    delete: jest.fn(async () => undefined),
  };

  it('a moderator who cannot read bugs can neither edit nor delete a bug comment', async () => {
    const update = new UpdateIssueCommentUseCase(comments as never, tasksOnly as never, issues as never);
    const remove = new DeleteIssueCommentUseCase(comments as never, tasksOnly as never, issues as never);

    const edited = await update.execute({
      tenantId: 't1',
      issueId: 'bug-1',
      commentId: 'c1',
      userId: 'tom',
      dto: { body: 'mine now' } as never,
    });
    const deleted = await remove.execute({ tenantId: 't1', issueId: 'bug-1', commentId: 'c1', userId: 'tom' });

    expect(edited.error).toBe('Comment not found');
    expect(deleted.error).toBe('Comment not found');
    expect(comments.update).not.toHaveBeenCalled();
    expect(comments.delete).not.toHaveBeenCalled();
  });
});

describe('DeleteIssueUseCase', () => {
  const repo = { ...issues, delete: jest.fn(async () => undefined) };
  const activity = { execute: jest.fn(async () => undefined) };

  it('refuses deleting an issue of a kind the caller may not read', async () => {
    const subject = new DeleteIssueUseCase(repo as never, activity as never);
    const result = await subject.execute({
      id: 'task-1',
      tenantId: 't1',
      requesterId: 'bea',
      requesterName: 'Bea',
      isAdmin: false,
      canDeleteBug: true,
      readableKinds: [IssueKind.BUG],
    });

    expect(result.error).toBe('Issue not found');
    expect(repo.delete).not.toHaveBeenCalled();
  });
});
