import jwt from 'jsonwebtoken';
import { ROOM_SEPARATOR } from './constants.js';
import { env } from './env.js';

/**
 * The API's JwtPayload (backend/libs/core/interfaces/jwt-payload.interface.ts).
 *
 * `role` is the caller's tenant-scoped role *key* — `admin`, or `qa-lead` for a
 * role a tenant made itself — so it is a plain string, not a fixed enum. It is
 * carried for logging and **nothing authorizes on it**: what a key may do is
 * whatever its role document in the tenant's `roles` collection says, which is
 * `permissions.ts`'s job. A hardcoded set of key names used to live here and is
 * exactly how this server drifted out of step with the API; see `authorize.ts`.
 */
export interface TokenPayload {
  userId: string;
  tenantId: string;
  email: string;
  name: string;
  role: string;
}

/** What every hook downstream knows about the connected editor. */
export interface CollabContext extends TokenPayload {
  canWrite: boolean;
}

/**
 * Verifies an API access token. Throws on anything unusable — an expired token,
 * a foreign signature, or a payload missing the fields every hook relies on.
 */
export function verifyToken(token: string | undefined | null): TokenPayload {
  if (!token) throw new Error('missing token');

  const decoded = jwt.verify(token, env.jwtSecret);
  if (typeof decoded === 'string') throw new Error('unexpected token payload');

  const { userId, tenantId, email, name, role } = decoded as Partial<TokenPayload>;
  if (!userId || !tenantId || !role) throw new Error('incomplete token payload');

  return { userId, tenantId, email: email ?? '', name: name ?? '', role };
}

export interface Room {
  tenantId: string;
  pageId: string;
}

/**
 * Splits `<tenantId>:<pageId>`. The tenant here is untrusted input — it only
 * becomes meaningful once {@link assertRoomBelongsToToken} has matched it
 * against the token.
 */
export function parseRoom(documentName: string): Room {
  const index = documentName.indexOf(ROOM_SEPARATOR);
  if (index <= 0 || index === documentName.length - 1) {
    throw new Error(`malformed room name: ${documentName}`);
  }
  return {
    tenantId: documentName.slice(0, index),
    pageId: documentName.slice(index + 1),
  };
}

export function roomName(tenantId: string, pageId: string): string {
  return `${tenantId}${ROOM_SEPARATOR}${pageId}`;
}

export function assertRoomBelongsToToken(room: Room, token: TokenPayload): void {
  if (room.tenantId !== token.tenantId) {
    throw new Error('room belongs to another workspace');
  }
}
