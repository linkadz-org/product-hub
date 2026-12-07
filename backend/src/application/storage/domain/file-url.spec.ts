import { appFileUrl, isObjectKey, mapFileUrls, rewriteFileUrls } from './file-url';

const KEY = 'uploads/2026-10-01/7f3a0c1e-1b2c-4d5e-8f90-a1b2c3d4e5f6-screenshot.png';
const LEGACY_KEY = 'uploads/7f3a0c1e-1b2c-4d5e-8f90-a1b2c3d4e5f6-old.png';
const API = 'https://app.acme.co/v1';

describe('isObjectKey', () => {
  it('accepts both key shapes the storage service has minted', () => {
    expect(isObjectKey(KEY)).toBe(true);
    expect(isObjectKey(LEGACY_KEY)).toBe(true); // before day folders (2026-07-20)
  });

  it.each([
    'uploads/../secrets.txt',
    'uploads/2026-10-01/../../etc/passwd',
    'other/2026-10-01/x.png',
    '/uploads/2026-10-01/x.png',
    'uploads/2026-10-01/a/b.png',
    '',
  ])('refuses %s', (key) => {
    expect(isObjectKey(key)).toBe(false);
  });
});

describe('appFileUrl', () => {
  it('serves a key from the API, not from the bucket', () => {
    expect(appFileUrl(API, KEY)).toBe(`${API}/files/${KEY}`);
    expect(appFileUrl(`${API}/`, KEY)).toBe(`${API}/files/${KEY}`);
  });
});

describe('rewriteFileUrls', () => {
  const html = `<p>crash</p><img src="${API}/files/${KEY}"><a href="${API}/files/${LEGACY_KEY}">f</a>`;

  it('replaces every app file URL in a string by what the key maps to', () => {
    const out = rewriteFileUrls(html, (key) => `https://signed/${key}?sig=1`);
    expect(out).toBe(
      `<p>crash</p><img src="https://signed/${KEY}?sig=1"><a href="https://signed/${LEGACY_KEY}?sig=1">f</a>`,
    );
  });

  it('walks objects and arrays, leaving everything else untouched', () => {
    const created = new Date('2026-10-01T00:00:00Z');
    const value = {
      title: 'Bug',
      count: 3,
      created,
      body: html,
      attachments: [{ url: `${API}/files/${KEY}`, name: 'a.png' }],
      external: 'https://example.com/uploads/2026-10-01/not-ours.png',
    };
    const out = rewriteFileUrls(value, () => 'X');
    expect(out.attachments[0].url).toBe('X');
    expect(out.body).toBe('<p>crash</p><img src="X"><a href="X">f</a>');
    expect(out.external).toBe(value.external);
    expect(out.created).toBe(created);
    expect(out.count).toBe(3);
    expect(value.attachments[0].url).toBe(`${API}/files/${KEY}`); // input not mutated
  });

  it('leaves a key it has no mapping for as it was', () => {
    expect(rewriteFileUrls(`${API}/files/${KEY}`, () => undefined)).toBe(`${API}/files/${KEY}`);
  });
});

describe('mapFileUrls', () => {
  it('resolves each distinct key once, asynchronously', async () => {
    const seen: string[] = [];
    const value = { a: `${API}/files/${KEY}`, b: [`x ${API}/files/${KEY} y`] };
    const out = await mapFileUrls(value, async (key) => {
      seen.push(key);
      return `signed:${key}`;
    });
    expect(seen).toEqual([KEY]);
    expect(out).toEqual({ a: `signed:${KEY}`, b: [`x signed:${KEY} y`] });
  });
});
