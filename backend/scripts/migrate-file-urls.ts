/**
 * REWRITE every stored bucket URL to the app's own file URL, so the bucket can
 * be made private without breaking a single image.
 *
 * Until now an uploaded file was stored as its public bucket address
 * (`https://bucket.s3…/uploads/2026-10-01/<uuid>-shot.png`) — readable by anyone
 * holding the link, forever. New uploads are stored as
 * `<api>/v1/files/uploads/2026-10-01/<uuid>-shot.png`, which only answers a
 * signed-in member of the workspace. This script moves the old ones over.
 *
 *   npm run migrate:file-urls -- --api-base=https://app.acme.co/v1              # DRY RUN
 *   npm run migrate:file-urls -- --api-base=https://app.acme.co/v1 --apply
 *
 * Options:
 *   --api-base=<url>       Required. The API root browsers reach — the same host
 *                          new uploads are stored under (`https://app…/v1` when
 *                          the API sits behind the web app at `/v1`).
 *   --extra-base=<host/path>  An older bucket address to rewrite too, e.g. one
 *                          from before Settings → Storage was last changed.
 *                          Repeatable. No scheme: `old-bucket.s3.amazonaws.com`.
 *   --collab-stopped       Confirms the collab server is stopped. Needed with
 *                          --apply when a live doc page holds an old URL (below).
 *
 * WHAT IT TOUCHES — every collection with a `tenantId`, every string in every
 * document: issue descriptions and attachments, comments, doc pages, their
 * versions, avatars, roadmap items, report screenshots. It looks for the exact
 * addresses the workspace's own bucket handed out (`legacyFileBases`), followed
 * by an `uploads/…` key this app minted; nothing else changes.
 *
 * REALTIME DOCS — a page that has been opened in the collaborative editor also
 * keeps a binary Yjs copy (`docpagecrdts`). That copy is not rewritten in place:
 * its row is deleted, and the next open rebuilds it from the page's HTML, which
 * this script has just rewritten — the path the collab server already takes for
 * a page it has never seen. A *running* collab server would write its in-memory
 * copy (old URLs and all) straight back, so stop it first and pass
 * --collab-stopped; the script refuses otherwise.
 *
 * AFTERWARDS — make the bucket private (block public access / remove the public
 * read policy; on Azure set the container's access level to Private). Until then
 * old links still work, which is the point of running this first.
 *
 * Safe to re-run: a rewritten URL no longer matches. Read-only without --apply.
 * A prod run needs an explicit MONGODB_URI (it won't silently hit localhost).
 */
import mongoose from 'mongoose';
import type { Db, Document } from 'mongodb';
import type { CloudStorageConfig } from '@application/app-settings/domain/storage.types';
import {
  legacyFileBases,
  rewriteLegacyFileUrls,
} from '@application/storage/domain/legacy-file-url';

const APPLY = process.argv.includes('--apply');
const COLLAB_STOPPED = process.argv.includes('--collab-stopped');
const arg = (name: string) =>
  process.argv.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3));
const API_BASE = (arg('api-base')[0] ?? '').replace(/\/+$/, '');
const EXTRA_BASES = arg('extra-base')
  .flatMap((b) => b.split(','))
  .map((b) => b.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''))
  .filter(Boolean);

const NODE_ENV = process.env['NODE_ENV'] || 'local';
const IS_PROD = NODE_ENV === 'prod' || NODE_ENV === 'production';
const DEFAULT_MONGODB_URI =
  'mongodb://producthub:producthub@localhost:27017/producthub?authSource=admin';
const MONGODB_URI = process.env.MONGODB_URI || DEFAULT_MONGODB_URI;

/** Holds the storage config itself — rewriting it would be wrong, not just useless. */
const SKIP_COLLECTIONS = new Set(['appsettings']);
/** The collab server's binary Yjs copies — handled separately (see the header). */
const CRDT_COLLECTION = 'docpagecrdts';

if (IS_PROD && !process.env.MONGODB_URI) {
  console.error(
    '✋ NODE_ENV=prod but MONGODB_URI is not set (would fall back to localhost).\n' +
      '   Set the production MONGODB_URI first.',
  );
  process.exit(1);
}
if (!/^https?:\/\/[^/]+\/.+/.test(API_BASE)) {
  console.error(
    '✋ --api-base is required: the API root browsers reach, e.g.\n' +
      '   --api-base=https://app.acme.co/v1',
  );
  process.exit(1);
}

interface TenantStorage {
  tenantId: string;
  storage?: CloudStorageConfig;
}

interface Tally {
  docs: number;
  urls: number;
}

async function rewriteCollection(
  db: Db,
  name: string,
  tenantId: string,
  bases: string[],
): Promise<Tally> {
  const tally: Tally = { docs: 0, urls: 0 };
  const cursor = db.collection(name).find({ tenantId });
  for await (const doc of cursor) {
    const { _id, ...fields } = doc as Document;
    const { value, count } = rewriteLegacyFileUrls(fields, bases, API_BASE);
    if (!count) continue;
    tally.docs += 1;
    tally.urls += count;
    if (!APPLY) continue;
    // Only the top-level fields that actually changed — a concurrent write to
    // any other field of the same document survives.
    const set: Document = {};
    for (const key of Object.keys(value)) {
      if (JSON.stringify(value[key]) !== JSON.stringify(fields[key])) set[key] = value[key];
    }
    await db.collection(name).updateOne({ _id }, { $set: set });
  }
  return tally;
}

/** Pages whose Yjs copy still holds an old URL — matched on the UTF-8 bytes. */
async function staleCrdtRows(db: Db, tenantId: string, bases: string[]): Promise<unknown[]> {
  const needles = bases.map((b) => Buffer.from(b.toLowerCase()));
  const stale: unknown[] = [];
  const cursor = db.collection(CRDT_COLLECTION).find({ tenantId }).project({ state: 1 });
  for await (const row of cursor) {
    const state = row.state as { buffer?: Buffer } | Buffer | undefined;
    const bytes = Buffer.isBuffer(state) ? state : Buffer.from(state?.buffer ?? []);
    const haystack = Buffer.from(bytes.toString('latin1').toLowerCase(), 'latin1');
    if (needles.some((n) => haystack.includes(n))) stale.push(row._id);
  }
  return stale;
}

async function main(): Promise<void> {
  console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY RUN (nothing will change)'}`);
  console.log(`New file URLs: ${API_BASE}/files/<key>`);

  await mongoose.connect(MONGODB_URI);
  const db = mongoose.connection.db;
  if (!db) throw new Error('No database handle after connect');

  const names = (await db.listCollections().toArray()).map((c) => c.name);
  const settingsName =
    names.find((n) => n === 'appsettings') ??
    names.find((n) => n.toLowerCase().replace(/[-_]/g, '').startsWith('appsetting'));
  if (!settingsName) {
    throw new Error(
      `No app-settings collection in this database (saw: ${names.join(', ') || 'none'}). ` +
        'Wrong MONGODB_URI?',
    );
  }
  SKIP_COLLECTIONS.add(settingsName);

  const tenants = (await db
    .collection(settingsName)
    .find({})
    .project({ tenantId: 1, storage: 1 })
    .toArray()) as unknown as TenantStorage[];

  const content = names.filter(
    (n) => !n.startsWith('system.') && !SKIP_COLLECTIONS.has(n) && n !== CRDT_COLLECTION,
  );

  const plans = tenants
    .map((tenant) => ({
      tenantId: tenant.tenantId,
      bases: [
        ...new Set([...(tenant.storage ? legacyFileBases(tenant.storage) : []), ...EXTRA_BASES]),
      ],
    }))
    .filter((plan) => plan.bases.length);

  // Realtime copies first, before any write: a refused run must leave nothing
  // half-done.
  const stale = new Map<string, unknown[]>();
  if (names.includes(CRDT_COLLECTION)) {
    for (const plan of plans) {
      const rows = await staleCrdtRows(db, plan.tenantId, plan.bases);
      if (rows.length) stale.set(plan.tenantId, rows);
    }
  }
  const totalCrdt = [...stale.values()].reduce((n, rows) => n + rows.length, 0);
  if (APPLY && totalCrdt && !COLLAB_STOPPED) {
    console.error(
      `\n✋ ${totalCrdt} doc page(s) opened in the realtime editor hold an old URL in their\n` +
        '   realtime copy. Stop the collab server, then re-run with --collab-stopped.\n' +
        '   Nothing was changed.',
    );
    await mongoose.disconnect();
    process.exit(2);
  }

  let totalUrls = 0;
  for (const plan of plans) {
    console.log(`\nWorkspace ${plan.tenantId}`);
    console.log(`  old addresses: ${plan.bases.join(', ')}`);
    for (const name of content) {
      const tally = await rewriteCollection(db, name, plan.tenantId, plan.bases);
      if (!tally.urls) continue;
      totalUrls += tally.urls;
      console.log(`  ${name}: ${tally.urls} URL(s) in ${tally.docs} document(s)`);
    }
    const rows = stale.get(plan.tenantId) ?? [];
    if (rows.length) {
      console.log(`  ${CRDT_COLLECTION}: ${rows.length} realtime page copy(ies) to rebuild`);
      if (APPLY) await db.collection(CRDT_COLLECTION).deleteMany({ _id: { $in: rows as never[] } });
    }
  }

  console.log(
    `\n${APPLY ? 'Rewrote' : 'Would rewrite'} ${totalUrls} URL(s)` +
      (totalCrdt ? ` and ${APPLY ? 'cleared' : 'clear'} ${totalCrdt} realtime page copy(ies) to rebuild on next open.` : '.'),
  );
  if (!APPLY) {
    console.log('\nDry run only — nothing changed. To apply:');
    console.log(
      `  npm run migrate:file-urls -- --api-base=${API_BASE} --apply` +
        (totalCrdt ? ' --collab-stopped   (stop collab first)' : ''),
    );
  } else {
    console.log('\nNext: make the bucket private. Old links keep working until you do.');
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error('\n❌ Failed:', err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
