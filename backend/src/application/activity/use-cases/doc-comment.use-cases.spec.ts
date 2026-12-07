import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';
import { CommentEntity } from '../domain/entities/comment.entity';
import { COMMENT_FORBIDDEN, COMMENT_DELETE_FORBIDDEN } from './issue-comment.use-cases';
import {
  UpdateDocCommentUseCase,
  ResolveDocCommentUseCase,
  DeleteDocCommentUseCase,
  COMMENT_RESOLVE_FORBIDDEN,
} from './doc-comment.use-cases';

const TENANT = 't1';
const ME = 'user-me';
const OTHER = 'user-other';

/** A real resolver over the seeded role catalogue — see issue-comment spec. */
function resolverFor(roleKey: string): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => roleKey } as never,
    {
      findByKey: async (_tenantId: string, key: string) =>
        DEFAULT_ROLES.find((r) => r.key === key) ?? null,
    } as never,
  );
}

function commentBy(authorId: string): CommentEntity {
  return CommentEntity.create({
    tenantId: TENANT,
    docPageId: 'p1',
    authorId,
    authorName: authorId,
    body: 'words',
  }).getValue();
}

function repo(comment: CommentEntity) {
  return {
    findById: async () => comment,
    findByDocPage: async () => [comment],
    update: async () => undefined,
    delete: async () => undefined,
  } as never;
}

const base = { tenantId: TENANT, pageId: 'p1', commentId: 'c1', userId: ME };

describe('Doc comment moderation (comment.moderate, not the JWT role)', () => {
  describe('UpdateDocCommentUseCase', () => {
    it('lets a moderator (seeded product) edit somebody else’s comment', async () => {
      const uc = new UpdateDocCommentUseCase(repo(commentBy(OTHER)), resolverFor('product'));
      const r = await uc.execute({ ...base, dto: { body: 'edited' } as never });
      expect(r.isSuccess).toBe(true);
    });

    it('refuses a non-moderator (seeded developer)', async () => {
      const uc = new UpdateDocCommentUseCase(repo(commentBy(OTHER)), resolverFor('developer'));
      const r = await uc.execute({ ...base, dto: { body: 'edited' } as never });
      expect(r.isFailure).toBe(true);
      expect(r.error).toBe(COMMENT_FORBIDDEN);
    });

    it('lets the author edit their own comment', async () => {
      const uc = new UpdateDocCommentUseCase(repo(commentBy(ME)), resolverFor('guest'));
      const r = await uc.execute({ ...base, dto: { body: 'edited' } as never });
      expect(r.isSuccess).toBe(true);
    });
  });

  describe('ResolveDocCommentUseCase', () => {
    it('lets a moderator (seeded admin) resolve a thread that isn’t theirs', async () => {
      const uc = new ResolveDocCommentUseCase(repo(commentBy(OTHER)), resolverFor('admin'));
      const r = await uc.execute({ ...base, userName: 'Me', resolved: true });
      expect(r.isSuccess).toBe(true);
    });

    it('refuses a non-moderator (seeded tester)', async () => {
      const uc = new ResolveDocCommentUseCase(repo(commentBy(OTHER)), resolverFor('tester'));
      const r = await uc.execute({ ...base, userName: 'Me', resolved: true });
      expect(r.isFailure).toBe(true);
      expect(r.error).toBe(COMMENT_RESOLVE_FORBIDDEN);
    });

    it('lets the thread’s own author resolve it', async () => {
      const uc = new ResolveDocCommentUseCase(repo(commentBy(ME)), resolverFor('guest'));
      const r = await uc.execute({ ...base, userName: 'Me', resolved: true });
      expect(r.isSuccess).toBe(true);
    });
  });

  describe('DeleteDocCommentUseCase', () => {
    it('lets a moderator (seeded product) delete somebody else’s comment', async () => {
      const uc = new DeleteDocCommentUseCase(repo(commentBy(OTHER)), resolverFor('product'));
      expect((await uc.execute({ ...base })).isSuccess).toBe(true);
    });

    it('refuses a non-moderator (seeded guest)', async () => {
      const uc = new DeleteDocCommentUseCase(repo(commentBy(OTHER)), resolverFor('guest'));
      const r = await uc.execute({ ...base });
      expect(r.isFailure).toBe(true);
      expect(r.error).toBe(COMMENT_DELETE_FORBIDDEN);
    });

    it('fails closed when the caller’s role no longer exists', async () => {
      const uc = new DeleteDocCommentUseCase(repo(commentBy(OTHER)), resolverFor('deleted-role'));
      expect((await uc.execute({ ...base })).isFailure).toBe(true);
    });
  });
});
