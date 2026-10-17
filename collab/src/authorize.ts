import type { CollabContext, TokenPayload } from './auth.js';
import { mayReadDocs, mayWriteDocs } from './permissions.js';
import { Permission } from './permission.js';

/**
 * Thrown when a verified token belongs to someone who may not open this page.
 * A named class so `onAuthenticate` can tell "you may not read this" apart from
 * "your token is broken" in the log, while the client sees the same closed
 * socket either way.
 */
export class DocAccessDenied extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocAccessDenied';
  }
}

/**
 * The authorization decision for one connection, given the caller's resolved
 * permissions.
 *
 * Both halves used to be wrong. Write was `WRITE_ROLES.has(token.role)` against
 * a hardcoded `{admin, tester, product}`, so revoking `doc.write` from a seeded
 * role did not stop it writing through the CRDT — and `mirror.ts` persisted the
 * result. Read was not checked at all, so a role lacking `doc.read` still
 * received the body over the socket while the REST route answered 403.
 */
export function authorizeConnection(
  token: TokenPayload,
  perms: ReadonlySet<string>,
): CollabContext {
  if (!mayReadDocs(perms)) {
    throw new DocAccessDenied(
      `missing ${Permission.DOC_READ} (user=${token.userId} tenant=${token.tenantId})`,
    );
  }
  return { ...token, canWrite: mayWriteDocs(perms) };
}

/**
 * The same decision, re-taken for a socket that is already open, on every
 * message it sends. A socket outlives the permissions it was opened with:
 * without this, revoking `doc.write` or suspending the account left an open
 * editor writing — and `mirror.ts` saving it — until the person reconnected.
 *
 * Lost `doc.write` → the connection turns read-only (it still sees others'
 * edits). Lost `doc.read` → throws, and the server closes the socket.
 * Permissions come from the same 30-second cache the connect check uses, so a
 * revocation bites within that window, the same as on the API.
 */
export function recheckConnection(
  context: TokenPayload,
  perms: ReadonlySet<string>,
): { readOnly: boolean } {
  return { readOnly: !authorizeConnection(context, perms).canWrite };
}
