import {
  Server,
  type beforeHandleMessagePayload,
  type onAuthenticatePayload,
} from '@hocuspocus/server';
import type { Db } from 'mongodb';
import {
  assertRoomBelongsToToken,
  parseRoom,
  verifyToken,
  type CollabContext,
} from './auth.js';
import { authorizeConnection, recheckConnection } from './authorize.js';
import { env } from './env.js';
import { http } from './http.js';
import { log, reason } from './log.js';
import { mirror } from './mirror.js';
import { closeMongo, mongoPermissionSource } from './mongo.js';
import { createPermissionReader } from './permissions.js';
import { persistence } from './persistence.js';
import { presence } from './presence.js';

export interface ServerOptions {
  /** Overridden by the integration test so it can't collide with a running instance. */
  port?: number;
  /** The test manages its own database handle and closes it itself. */
  closeMongoOnDestroy?: boolean;
}

/**
 * The collab server, assembled but not listening.
 *
 * Split from the entry point so the integration test can run the real thing
 * in-process — the alternative is a test that only exercises a copy of the
 * wiring, which is exactly the wiring most likely to be wrong.
 */
/** Close frame for a socket that just lost `doc.write` — the client reconnects. */
const WRITE_REVOKED = { code: 4003, reason: 'write-revoked' };

export function createCollabServer(db: Db, options: ServerOptions = {}): Server<CollabContext> {
  const { port = env.port, closeMongoOnDestroy = true } = options;
  // One reader per server, so its 30s cache is shared by every connection
  // instead of being rebuilt per socket.
  const readPermissions = createPermissionReader(mongoPermissionSource(db));

  return new Server<CollabContext>({
    name: 'product-hub-collab',
    port,
    debounce: env.storeDebounceMs,
    maxDebounce: env.storeMaxDebounceMs,
    quiet: env.nodeEnv !== 'local',

    /**
     * The gate. Everything after this point trusts `context`, so this is the one
     * place that decides who a connection is and what it may do.
     */
    async onAuthenticate({ token, documentName, connectionConfig }: onAuthenticatePayload) {
      try {
        const payload = verifyToken(token);
        const room = parseRoom(documentName);
        // A valid token for workspace A must not open a page in workspace B,
        // even with a correct page id.
        assertRoomBelongsToToken(room, payload);

        // Resolved from the tenant's `roles` collection, never from
        // `payload.role`: `doc.read` decides whether this socket opens at all
        // and `doc.write` whether it may change the body, the same two
        // permissions the REST routes carry. Throwing closes the socket.
        const perms = await readPermissions(payload.tenantId, payload.userId);
        const context = authorizeConnection(payload, perms);

        // A read-only connection still receives updates and still broadcasts its
        // own cursor, so watching someone write a spec works without write access.
        connectionConfig.readOnly = !context.canWrite;

        log.info('connected', {
          user: payload.email || payload.userId,
          role: payload.role,
          page: room.pageId,
          mode: context.canWrite ? 'write' : 'read-only',
        });

        return context;
      } catch (error) {
        // Throwing closes the socket. Log it — from the client this looks like
        // an editor that silently never connects.
        log.warn('authentication rejected', { room: documentName, error: reason(error) });
        throw error;
      }
    },

    /**
     * Re-authorize every inbound message, not just the handshake — see
     * `recheckConnection`. Throwing closes the socket; flipping `readOnly` makes
     * Hocuspocus drop this connection's document updates from here on.
     */
    async beforeHandleMessage({ connection, context }: beforeHandleMessagePayload<CollabContext>) {
      const perms = await readPermissions(context.tenantId, context.userId);
      try {
        const { readOnly } = recheckConnection(context, perms);
        if (readOnly && !connection.readOnly) {
          // Drop this message's update, then close this document's channel
          // with a reason the web app reads (`isWriteRevoked`): it re-reads the
          // caller's permissions and turns the page read-only, instead of
          // leaving an editor up that silently stops saving.
          connection.readOnly = true;
          log.info('write access revoked — closing as read-only', {
            user: context.email || context.userId,
          });
          connection.close(WRITE_REVOKED);
          return;
        }
        connection.readOnly = readOnly;
      } catch (error) {
        log.warn('access revoked — closing', { user: context.email || context.userId, error: reason(error) });
        throw error;
      }
    },

    extensions: [persistence(db), mirror(db), presence(), http(db, readPermissions)],

    async onDestroy() {
      // Hocuspocus owns the signal handlers and exits after this hook, so the
      // database connection has to be closed from here.
      if (closeMongoOnDestroy) await closeMongo();
      log.info('stopped');
    },
  });
}
