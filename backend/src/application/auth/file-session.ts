/**
 * How a browser proves who it is when it loads `<img src="/v1/files/…">`.
 *
 * The app authenticates with a bearer token in localStorage, and an `<img>` or
 * `<video>` tag cannot send one. So the same token is also set as an HttpOnly
 * cookie — on login and on every `/auth/me` — and the JWT strategy reads it on
 * exactly one kind of request: a GET of a stored file. Everywhere else it is
 * ignored, which is what keeps it from turning the rest of the API into
 * something a cross-site form could drive.
 *
 * The cookie carries the user's ordinary JWT, so it is checked the ordinary way:
 * a suspended user or workspace is refused, and it expires with the token.
 */
export const FILE_SESSION_COOKIE = 'ph_files';

/** Fallback life for a token whose `exp` can't be read. */
const FALLBACK_TTL_MS = 60 * 60 * 1000;

/** `GET|HEAD …/files/uploads/…`, matched on the path (the query never counts). */
const FILE_READ = /^\/(?:[^?#]*\/)?files\/uploads\//;

export interface FileSessionRequest {
  method?: string;
  originalUrl?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
}

/** The session cookie's token, when this request is a file read; otherwise `null`. */
export function fileSessionToken(req: FileSessionRequest): string | null {
  const method = (req.method ?? '').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return null;
  const path = (req.originalUrl ?? req.url ?? '').split(/[?#]/)[0];
  if (!FILE_READ.test(path)) return null;

  const header = req.headers.cookie;
  const raw = Array.isArray(header) ? header.join('; ') : (header ?? '');
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === FILE_SESSION_COOKIE) {
      const value = decodeURIComponent(part.slice(eq + 1).trim());
      return value || null;
    }
  }
  return null;
}

export interface FileSessionCookie {
  name: string;
  value: string;
  options: {
    httpOnly: true;
    sameSite: 'lax';
    secure: boolean;
    path: string;
    expires: Date;
  };
}

/**
 * The cookie to set for `token`. `apiRoot` is the API root the browser reached
 * (`https://app/v1`): it decides the path the cookie is sent on (`/v1/files`)
 * and whether it may be `Secure` (an http dev server can't hold one).
 */
export function fileSessionCookie(
  token: string,
  { apiRoot, now = Date.now() }: { apiRoot: string; now?: number },
): FileSessionCookie {
  const root = new URL(apiRoot);
  const exp = expiryOf(token);
  return {
    name: FILE_SESSION_COOKIE,
    value: token,
    options: {
      httpOnly: true,
      sameSite: 'lax',
      secure: root.protocol === 'https:',
      path: `${root.pathname.replace(/\/+$/, '')}/files`,
      expires: new Date(exp ? exp * 1000 : now + FALLBACK_TTL_MS),
    },
  };
}

/** The `exp` claim, read without verifying — the strategy verifies on use. */
function expiryOf(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString());
    return typeof payload.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}
