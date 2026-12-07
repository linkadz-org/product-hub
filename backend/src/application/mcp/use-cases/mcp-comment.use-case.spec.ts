import { Result } from '@shared/logic/result';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { ApiKeyScope } from '@application/api-keys/domain/api-key.enums';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import {
  McpAddCommentUseCase,
  McpDeleteCommentUseCase,
  McpListCommentsUseCase,
  type McpActor,
} from './mcp.use-cases';

/**
 * Pure unit tests for the MCP comment wrappers. Every collaborator is a hand-rolled
 * mock — no Nest container — so the two behaviours the spec pins down are exercised
 * on their own: add_comment resolving mention *names* to userIds before the DTO
 * reaches the create use-case, and delete_comment resolving the issue ref to a
 * uuid without forwarding any role string (moderation is resolved from the
 * database inside the delete use-case).
 */

/** A real resolver over a custom role holding exactly `perms`. */
function resolverWith(...perms: Permission[]): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => 'custom' } as never,
    { findByKey: async () => ({ key: 'custom', permissions: perms }) } as never,
  );
}

const REF = 'BUG-12';
const UUID = 'uuid-of-bug-12';

const fakeIssue = {
  id: { toString: () => UUID },
  shortId: REF,
  title: 'Login fails',
  kind: IssueKind.BUG,
};

const actor: McpActor = {
  tenantId: 't1',
  keyId: 'k1',
  keyName: 'CI',
  userId: 'u1',
  scope: ApiKeyScope.READ_WRITE_DELETE,
  clientName: 'claude-code/1.0',
};

// Two people to resolve mentions against — by name and by first name.
const people = [
  { id: { toString: () => 'user-jane' }, name: 'Jane Doe', email: 'jane@acme.co' },
  { id: { toString: () => 'user-aaron' }, name: 'Aaron Smith', email: 'aaron@acme.co' },
];

describe('McpAddCommentUseCase', () => {
  const build = (
    ownerRole = 'tester',
    createdBody = 'Looks broken',
    permissions: Permission[] = [Permission.ISSUE_READ_BUG, Permission.USER_READ],
  ) => {
    const createdComment = {
      id: { toString: () => 'comment-1' },
      authorName: 'Ada',
      body: createdBody,
      parentId: '',
    };
    const createComment = {
      execute: jest.fn().mockResolvedValue(Result.ok(createdComment)),
    };
    const issues = { findByRef: jest.fn().mockResolvedValue(fakeIssue) };
    const users = {
      findById: jest.fn().mockResolvedValue({ role: ownerRole, name: 'Ada' }),
      findByTenant: jest.fn().mockResolvedValue({ data: people }),
    };
    const events = { append: jest.fn().mockResolvedValue(undefined) };
    const useCase = new McpAddCommentUseCase(
      createComment as never,
      issues as never,
      users as never,
      events as never,
      resolverWith(...permissions),
    );
    return { useCase, createComment, issues, events };
  };

  it('resolves mention names/emails to userIds before creating the comment', async () => {
    const { useCase, createComment, issues } = build();

    const result = await useCase.execute({
      actor,
      dto: { issue: REF, body: 'Please look @Jane', mentions: ['Jane', 'aaron@acme.co'] },
    });

    expect(result.isSuccess).toBe(true);
    // Ref → uuid before the create use-case, which takes the issue id.
    expect(issues.findByRef).toHaveBeenCalledWith('t1', REF);
    // Names/emails resolved to userIds on the DTO — never the raw names.
    expect(createComment.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 't1',
        issueId: UUID,
        authorId: 'u1',
        dto: expect.objectContaining({
          // Plain text is wrapped as a paragraph by the Markdown converter.
          body: '<p>Please look @Jane</p>',
          mentions: ['user-jane', 'user-aaron'],
        }),
      }),
    );
    expect(result.getValue()).toEqual(
      expect.objectContaining({ id: 'comment-1', issueShortId: REF }),
    );
  });

  it('converts a Markdown body (code fence + bold) to editor HTML', async () => {
    const { useCase, createComment } = build();

    await useCase.execute({
      actor,
      dto: { issue: REF, body: '**Repro:**\n\n```js\nboom()\n```' },
    });

    const sent = createComment.execute.mock.calls[0][0].dto.body as string;
    expect(sent).toContain('<b>Repro:</b>');
    expect(sent).toContain('<pre>boom()</pre>');
    expect(sent).not.toContain('```'); // the fence markers are gone
  });

  it('keeps single line breaks — a comment is chat, not a doc paragraph', async () => {
    const { useCase, createComment } = build();

    await useCase.execute({ actor, dto: { issue: REF, body: 'Bước 1\nBước 2' } });

    expect(createComment.execute.mock.calls[0][0].dto.body).toBe('<p>Bước 1<br>Bước 2</p>');
  });

  it('passes HTML through unchanged', async () => {
    const { useCase, createComment } = build();

    await useCase.execute({
      actor,
      dto: { issue: REF, body: '<p>already <b>html</b></p>' },
    });

    expect(createComment.execute.mock.calls[0][0].dto.body).toBe('<p>already <b>html</b></p>');
  });

  it('accepts and returns comment text longer than 300 characters', async () => {
    const text = 'x'.repeat(600);
    const storedBody = `<p>${text}</p>`;
    const { useCase, createComment } = build('tester', storedBody);

    const result = await useCase.execute({ actor, dto: { issue: REF, body: text } });

    expect(result.isSuccess).toBe(true);
    expect(createComment.execute.mock.calls[0][0].dto.body).toBe(storedBody);
    expect(result.getValue().body).toBe(text);
  });

  it('fails with the valid people when a mention cannot be resolved', async () => {
    const { useCase, createComment } = build();

    const result = await useCase.execute({
      actor,
      dto: { issue: REF, body: 'hi @Nobody', mentions: ['Nobody'] },
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toContain('Nobody');
    expect(result.error).toContain('Jane Doe');
    expect(createComment.execute).not.toHaveBeenCalled();
  });

  it('names nobody when the owner may not read people', async () => {
    const { useCase, createComment } = build('tester', 'Looks broken', [Permission.ISSUE_READ_BUG]);

    const result = await useCase.execute({
      actor,
      dto: { issue: REF, body: 'hi @Nobody', mentions: ['Nobody'] },
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toContain('Nobody');
    expect(result.error).not.toContain('Jane Doe');
    expect(createComment.execute).not.toHaveBeenCalled();
  });
});

describe('McpListCommentsUseCase', () => {
  it('returns the whole comment — no character cap', async () => {
    const text = 'x'.repeat(5000);
    const issueWithId = { ...fakeIssue, id: { toString: () => UUID } };
    const comment = {
      id: { toString: () => 'comment-long' },
      authorName: 'Ada',
      body: `<p>${text}</p>`,
      parentId: '',
      createdAt: new Date('2026-10-14T00:00:00.000Z'),
      updatedAt: new Date('2026-10-14T00:00:00.000Z'),
    };
    const getIssue = {
      execute: jest.fn().mockResolvedValue(Result.ok({ issue: issueWithId })),
    };
    const getComments = { execute: jest.fn().mockResolvedValue(Result.ok([comment])) };
    const users = { findById: jest.fn().mockResolvedValue({ role: 'tester' }) };
    const useCase = new McpListCommentsUseCase(
      getIssue as never,
      getComments as never,
      users as never,
      resolverWith(Permission.ISSUE_READ_BUG),
    );

    const result = await useCase.execute({ actor, dto: { issue: REF } });

    expect(result.isSuccess).toBe(true);
    expect(result.getValue()[0].body).toBe(text);
  });
});

describe('McpDeleteCommentUseCase', () => {
  const build = () => {
    const deleteComment = { execute: jest.fn().mockResolvedValue(Result.ok<void>()) };
    const issues = { findByRef: jest.fn().mockResolvedValue(fakeIssue) };
    const users = { findById: jest.fn().mockResolvedValue({ role: 'product', name: 'Ada' }) };
    const events = { append: jest.fn().mockResolvedValue(undefined) };
    const useCase = new McpDeleteCommentUseCase(
      deleteComment as never,
      issues as never,
      users as never,
      events as never,
      { permissionsFor: jest.fn().mockResolvedValue(new Set(Object.values(Permission))) } as never,
    );
    return { useCase, deleteComment };
  };

  it('resolves the ref to a uuid and forwards only the caller, never a role', async () => {
    const { useCase, deleteComment } = build();

    const result = await useCase.execute({ actor, dto: { issue: REF, comment: 'comment-9' } });

    expect(result.isSuccess).toBe(true);
    expect(deleteComment.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 't1',
        issueId: UUID,
        commentId: 'comment-9',
        userId: 'u1',
      }),
    );
    // Moderation is the delete use-case's own call now: it resolves
    // `comment.moderate` from the database. Forwarding a role string from
    // here would be a second, staler source of truth.
    expect(deleteComment.execute.mock.calls[0][0]).not.toHaveProperty('role');
    expect(result.getValue()).toEqual({ id: 'comment-9', issueShortId: REF });
  });
});
