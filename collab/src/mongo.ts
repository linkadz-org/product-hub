import { Binary, MongoClient, type Collection, type Db } from 'mongodb';
import {
  CRDT_COLLECTION,
  PAGES_COLLECTION,
  ROLES_COLLECTION,
  USERS_COLLECTION,
} from './constants.js';
import { env } from './env.js';
import { log } from './log.js';
import { activeUserFilter, type PermissionSource } from './permissions.js';

/**
 * The slice of the API's `docpages` document this service touches. Deliberately
 * partial — we read `content` to seed a new Y.Doc and write it back as the
 * rendered mirror, and nothing else.
 */
export interface PageRow {
  _id: string;
  tenantId: string;
  docId: string;
  content?: string;
  updatedBy?: string;
  updatedByName?: string;
  updatedAt?: Date;
}

/**
 * The Yjs state for one page. `state` is the full encoded update — not a diff —
 * so a load is a single read and there is no log to compact.
 */
export interface CrdtRow {
  _id: string;
  tenantId: string;
  docId: string;
  state: Binary;
  /** Bumped on every write; handy when debugging "did my keystroke land". */
  revision: number;
  updatedAt: Date;
}

let client: MongoClient | null = null;

export async function connectMongo(): Promise<Db> {
  client = new MongoClient(env.mongoUri, {
    // The whole service is one hot path (load → sync → store); failing fast is
    // better than holding a document open against a database we can't reach.
    serverSelectionTimeoutMS: 5_000,
  });
  await client.connect();
  const db = client.db();
  await crdt(db).createIndex({ tenantId: 1, docId: 1 });
  log.info('mongo connected', { db: db.databaseName });
  return db;
}

export async function closeMongo(): Promise<void> {
  await client?.close();
  client = null;
}

/**
 * The slice of the API's `users` document authorization needs: which role key
 * this person holds. `_id` is a string uuid, not an ObjectId (see the API's
 * `user.schema.ts`), so it is queried as-is.
 */
export interface UserRow {
  _id: string;
  tenantId: string;
  role: string;
}

/** The slice of a tenant's `roles` document that decides what a key may do. */
export interface RoleRow {
  _id: string;
  tenantId: string;
  key: string;
  permissions: string[];
}

export const pages = (db: Db): Collection<PageRow> => db.collection<PageRow>(PAGES_COLLECTION);
export const crdt = (db: Db): Collection<CrdtRow> => db.collection<CrdtRow>(CRDT_COLLECTION);
export const users = (db: Db): Collection<UserRow> => db.collection<UserRow>(USERS_COLLECTION);
export const roles = (db: Db): Collection<RoleRow> => db.collection<RoleRow>(ROLES_COLLECTION);

/**
 * The database half of authorization — the same two reads the API's
 * `PermissionResolver` makes. The decision logic that sits on top lives in
 * `permissions.ts`, which deliberately imports neither Mongo nor the
 * environment so it can be tested on its own.
 */
export function mongoPermissionSource(db: Db): PermissionSource {
  return {
    async findRoleKey(tenantId, userId) {
      const doc = await users(db).findOne(activeUserFilter(tenantId, userId), {
        projection: { role: 1 },
      });
      return doc?.role ?? null;
    },
    async findPermissions(tenantId, roleKey) {
      const doc = await roles(db).findOne(
        { tenantId, key: roleKey },
        { projection: { permissions: 1 } },
      );
      return doc?.permissions ?? null;
    },
  };
}
