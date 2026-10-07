import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { authorizeConnection, DocAccessDenied } from './authorize.js';
import { Permission } from './permission.js';

const token = {
  userId: 'u1',
  tenantId: 't1',
  email: 'a@b.c',
  name: 'A',
  role: 'tester',
} as const;

describe('authorizeConnection', () => {
  it('refuses a caller without doc.read', () => {
    assert.throws(() => authorizeConnection(token, new Set()), DocAccessDenied);
  });

  /**
   * Reading used to be ungated here ("reading a doc has never been gated"),
   * which left a role lacking `doc.read` able to receive a page's full body
   * over the socket while `GET /docs/:id/pages/:pageId` answered 403.
   */
  it('refuses a caller holding only doc.write', () => {
    assert.throws(
      () => authorizeConnection(token, new Set([Permission.DOC_WRITE])),
      DocAccessDenied,
    );
  });

  it('admits a reader, read-only', () => {
    const ctx = authorizeConnection(token, new Set([Permission.DOC_READ]));
    assert.equal(ctx.canWrite, false);
    assert.equal(ctx.userId, 'u1');
    assert.equal(ctx.tenantId, 't1');
  });

  it('admits a writer who also reads', () => {
    const ctx = authorizeConnection(
      token,
      new Set([Permission.DOC_READ, Permission.DOC_WRITE]),
    );
    assert.equal(ctx.canWrite, true);
  });

  /**
   * The API treats a write gate on a split-read domain as implying the read
   * gate, but docs are not split-read: `doc.read` and `doc.write` are separate
   * rungs of one ladder and the editor needs the body to edit it. So holding
   * write without read is a misconfiguration, and the safe reading is to refuse
   * rather than to infer the missing read.
   */
  it('does not infer doc.read from doc.write', () => {
    assert.throws(
      () => authorizeConnection(token, new Set([Permission.DOC_WRITE])),
      /doc\.read/,
    );
  });
});
