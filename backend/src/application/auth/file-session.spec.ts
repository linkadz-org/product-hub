import { FILE_SESSION_COOKIE, fileSessionCookie, fileSessionToken } from './file-session';

/** A JWT-shaped string whose payload expires at `exp` (seconds). Unsigned — only read here. */
const tokenExpiringAt = (exp: number) =>
  `h.${Buffer.from(JSON.stringify({ userId: 'u1', exp })).toString('base64url')}.s`;

const req = (method: string, url: string, cookie?: string) => ({
  method,
  originalUrl: url,
  headers: cookie ? { cookie } : {},
});

describe('fileSessionToken — the cookie counts only on a file read', () => {
  const cookie = `theme=dark; ${FILE_SESSION_COOKIE}=tok123; other=1`;

  it('reads the session cookie on GET /v1/files/uploads/…', () => {
    expect(fileSessionToken(req('GET', '/v1/files/uploads/2026-10-01/a-b.png', cookie))).toBe('tok123');
    expect(fileSessionToken(req('HEAD', '/v1/files/uploads/a-b.png', cookie))).toBe('tok123');
  });

  it('ignores it everywhere else, so no other route becomes cookie-authenticated', () => {
    // A cookie rides along on every request to the host; a route that honoured
    // it would be open to cross-site request forgery. Only a read of a file may.
    expect(fileSessionToken(req('GET', '/v1/issues', cookie))).toBeNull();
    expect(fileSessionToken(req('POST', '/v1/files/uploads/a-b.png', cookie))).toBeNull();
    expect(fileSessionToken(req('GET', '/v1/auth/me?next=/v1/files/uploads/a.png', cookie))).toBeNull();
  });

  it('is null without the cookie', () => {
    expect(fileSessionToken(req('GET', '/v1/files/uploads/a-b.png'))).toBeNull();
    expect(fileSessionToken(req('GET', '/v1/files/uploads/a-b.png', 'theme=dark'))).toBeNull();
  });
});

describe('fileSessionCookie', () => {
  const now = Date.UTC(2026, 9, 15);

  it('is HttpOnly, Lax, scoped to the file route, and dies with the token', () => {
    const exp = now / 1000 + 3600;
    const c = fileSessionCookie(tokenExpiringAt(exp), {
      apiRoot: 'https://app.acme.co/v1',
      now,
    });
    expect(c.name).toBe(FILE_SESSION_COOKIE);
    expect(c.options).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: '/v1/files',
      expires: new Date(exp * 1000),
    });
  });

  it('is not Secure on plain-http dev, or the browser would drop it', () => {
    const c = fileSessionCookie(tokenExpiringAt(now / 1000 + 60), {
      apiRoot: 'http://localhost:3000/v1',
      now,
    });
    expect(c.options.secure).toBe(false);
    expect(c.options.path).toBe('/v1/files');
  });

  it('falls back to a short life for a token it cannot read', () => {
    const c = fileSessionCookie('not-a-jwt', { apiRoot: 'http://localhost:3000/v1', now });
    expect(c.options.expires.getTime()).toBe(now + 60 * 60 * 1000);
  });
});
