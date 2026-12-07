import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';
import { CommentEntity } from '../domain/entities/comment.entity';
import {
  UpdateIssueCommentUseCase,
  DeleteIssueCommentUseCase,
  COMMENT_FORBIDDEN,
  COMMENT_DELETE_FORBIDDEN,
} from './issue-comment.use-cases';

const TENANT = 't1';
const ME = 'user-me';
const OTHER = 'user-other';

/**
 * A real `PermissionResolver` over the *seeded* role catalogue — the same
 * `DEFAULT_ROLES` a fresh tenant is provisioned with. Stubbing `can()` with a
 * boolean would only assert that the use case calls something; resolving
 * through the real role definitions asserts that `comment.moderate` actually
 * lands where the product says it does.
 */
function resolverFor(roleKey: string): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => roleKey } as never,
    {
      findByKey: async (_tenantId: string, key: string) =>
        DEFAULT_ROLES.find((r) => r.key === key) ?? null,
    } as never,
  );
}

/** The thread's issue — a task, which every seeded role here may read. */
const issues = { findById: async () => ({ tenantId: TENANT, kind: 'task' }) } as never;

function commentByOther(): CommentEntity {
  return CommentEntity.create({
    tenantId: TENANT,
    issueId: 'i1',
    authorId: OTHER,
    authorName: 'Other Person',
    body: 'their words',
  }).getValue();
}

function commentByMe(): CommentEntity {
  return CommentEntity.create({
    tenantId: TENANT,
    issueId: 'i1',
    authorId: ME,
    authorName: 'Me',
    body: 'my words',
  }).getValue();
}

function repo(comment: CommentEntity) {
  return {
    findById: async () => comment,
    update: async () => undefined,
    delete: async () => undefined,
  } as never;
}

describe('Issue comment moderation (comment.moderate, not the JWT role)', () => {
  describe('UpdateIssueCommentUseCase', () => {
    it('lets a moderator (seeded product) edit somebody else’s comment', async () => {
      const uc = new UpdateIssueCommentUseCase(repo(commentByOther()), resolverFor('product'), issues);
      const r = await uc.execute({
        tenantId: TENANT,
        issueId: 'i1',
        commentId: 'c1',
        userId: ME,
        dto: { body: 'edited' } as never,
      });
      expect(r.isSuccess).toBe(true);
    });

    it('refuses a non-moderator (seeded developer) editing somebody else’s comment', async () => {
      const uc = new UpdateIssueCommentUseCase(repo(commentByOther()), resolverFor('developer'), issues);
      const r = await uc.execute({
        tenantId: TENANT,
        issueId: 'i1',
        commentId: 'c1',
        userId: ME,
        dto: { body: 'edited' } as never,
      });
      expect(r.isFailure).toBe(true);
      expect(r.error).toBe(COMMENT_FORBIDDEN);
    });

    it('lets the author edit their own comment without any permission', async () => {
      const uc = new UpdateIssueCommentUseCase(repo(commentByMe()), resolverFor('guest'), issues);
      const r = await uc.execute({
        tenantId: TENANT,
        issueId: 'i1',
        commentId: 'c1',
        userId: ME,
        dto: { body: 'edited' } as never,
      });
      expect(r.isSuccess).toBe(true);
    });

    it('fails closed when the caller’s role no longer exists', async () => {
      const uc = new UpdateIssueCommentUseCase(repo(commentByOther()), resolverFor('deleted-role'), issues);
      const r = await uc.execute({
        tenantId: TENANT,
        issueId: 'i1',
        commentId: 'c1',
        userId: ME,
        dto: { body: 'edited' } as never,
      });
      expect(r.isFailure).toBe(true);
    });
  });

  describe('DeleteIssueCommentUseCase', () => {
    it('lets a moderator (seeded admin) delete somebody else’s comment', async () => {
      const uc = new DeleteIssueCommentUseCase(repo(commentByOther()), resolverFor('admin'), issues);
      const r = await uc.execute({
        tenantId: TENANT,
        issueId: 'i1',
        commentId: 'c1',
        userId: ME,
      });
      expect(r.isSuccess).toBe(true);
    });

    it('refuses a non-moderator (seeded tester) deleting somebody else’s comment', async () => {
      const uc = new DeleteIssueCommentUseCase(repo(commentByOther()), resolverFor('tester'), issues);
      const r = await uc.execute({
        tenantId: TENANT,
        issueId: 'i1',
        commentId: 'c1',
        userId: ME,
      });
      expect(r.isFailure).toBe(true);
      expect(r.error).toBe(COMMENT_DELETE_FORBIDDEN);
    });

    it('lets the author delete their own comment without any permission', async () => {
      const uc = new DeleteIssueCommentUseCase(repo(commentByMe()), resolverFor('guest'), issues);
      const r = await uc.execute({
        tenantId: TENANT,
        issueId: 'i1',
        commentId: 'c1',
        userId: ME,
      });
      expect(r.isSuccess).toBe(true);
    });
  });
});
