/**
 * Where an uploaded file is read from, now that the bucket is private.
 *
 * A stored file used to be referenced by its bucket URL, readable by anyone who
 * had the link — forever, logged in or not, still employed or not. It is now
 * referenced by an **app** URL, `<api>/files/<key>`, which only answers a
 * signed-in workspace member (see `FilesController`) and then redirects to a
 * short-lived signed URL on the bucket. The key stays in the path, so the file's
 * extension is still the last thing in the URL — the frontend's `isVideoUrl` and
 * `AttachmentBar.mediaKind` read it from there.
 *
 * Everything that stores a file stores this URL: issue descriptions and
 * attachments, comments, doc pages and their history, avatars, report
 * screenshots. A page served to someone *without* a session — a public share
 * link, the PDF renderer — gets the same content with each of these swapped for a
 * signed bucket URL on the way out ({@link mapFileUrls}).
 */

/**
 * The two key shapes `StorageService.buildKey` has ever produced:
 * `uploads/<uuid>-<name>` (2026-07-20 only) and `uploads/yyyy-mm-dd/<uuid>-<name>`.
 * One segment of safe characters each — no `..`, no nested folders — so a key
 * from a URL can be handed to the provider as-is.
 */
export const KEY_BODY = String.raw`uploads\/(?:\d{4}-\d{2}-\d{2}\/)?[A-Za-z0-9._-]{1,160}`;

const OBJECT_KEY = new RegExp(`^${KEY_BODY}$`);

/**
 * An app file URL anywhere in a string: absolute (`https://app/v1/files/…`) or
 * root-relative (`/v1/files/…`). The key is the capture group. A key never
 * contains a quote, bracket or space, so this stops cleanly at the end of an
 * `src="…"` attribute.
 */
const APP_FILE_URL = new RegExp(
  String.raw`(?:https?:\/\/[^\s"'<>()]*?)?\/v\d+\/files\/(${KEY_BODY})`,
  'g',
);

/** Whether `key` is an object key this app minted — safe to pass to the provider. */
export function isObjectKey(key: string): boolean {
  return OBJECT_KEY.test(key);
}

/** The URL a file is stored under: `<apiBase>/files/<key>`. */
export function appFileUrl(apiBase: string, key: string): string {
  return `${apiBase.replace(/\/+$/, '')}/files/${key}`;
}

/** Every object key referenced by an app file URL anywhere inside `value`. */
export function fileKeysIn(value: unknown, into = new Set<string>()): Set<string> {
  walk(value, (s) => {
    for (const m of s.matchAll(APP_FILE_URL)) into.add(m[1]);
    return s;
  });
  return into;
}

/**
 * A copy of `value` with each app file URL replaced by `map(key)`. A key `map`
 * answers `undefined` for is left alone. Strings are rewritten wherever they sit —
 * an HTML body, an attachment's `url`, an avatar — because the point is that no
 * field is missed, not that each one is listed.
 */
export function rewriteFileUrls<T>(value: T, map: (key: string) => string | undefined): T {
  return walk(value, (s) =>
    s.includes('/files/uploads/')
      ? s.replace(APP_FILE_URL, (whole, key: string) => map(key) ?? whole)
      : s,
  );
}

/** {@link rewriteFileUrls} with an async mapping, resolved once per distinct key. */
export async function mapFileUrls<T>(
  value: T,
  map: (key: string) => Promise<string | undefined>,
): Promise<T> {
  const keys = [...fileKeysIn(value)];
  if (!keys.length) return value;
  const resolved = new Map<string, string | undefined>();
  await Promise.all(keys.map(async (key) => resolved.set(key, await map(key))));
  return rewriteFileUrls(value, (key) => resolved.get(key));
}

/** Every string inside `value` passed through `onString` — see {@link walk}. */
export function mapStrings<T>(value: T, onString: (s: string) => string): T {
  return walk(value, onString);
}

/**
 * Copy-on-walk over strings, arrays and plain objects. Anything else — a Date, a
 * Buffer, an ObjectId — is returned as the same instance, never cloned into a
 * plain object that would serialize differently.
 */
function walk<T>(value: T, onString: (s: string) => string): T {
  if (typeof value === 'string') return onString(value) as T;
  if (Array.isArray(value)) return value.map((v) => walk(v, onString)) as T;
  if (value && typeof value === 'object' && isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = walk(v, onString);
    return out as T;
  }
  return value;
}

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
