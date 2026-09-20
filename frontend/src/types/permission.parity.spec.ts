// The frontend `Permission` enum is a hand-mirrored copy of the backend
// catalogue (see the note at the top of `enums.ts`). Nothing forced the two to
// agree, so a backend-only addition diverged silently — and quietly took
// `auth.spec.ts` with it, whose `admin` set is `Object.values(Permission)` and
// would then be derived from a stale catalogue.
//
// This reads the backend enum off disk rather than importing it: the frontend
// keeps no build-time dependency on the backend tree, and a frontend-only
// checkout (no `backend/` at all) skips instead of failing. This is a
// monorepo, though, so in CI — and in any normal clone — `backend/` is
// present, and if the enum can't be found there, that's not "nothing to
// compare," it's drift (a rename of the file or the enum) that must fail
// loudly rather than disappear as a silent skip.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Permission } from './enums';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const BACKEND_PACKAGE_JSON = resolve(REPO_ROOT, 'backend/package.json');
const BACKEND_ENUM = resolve(REPO_ROOT, 'backend/libs/core/interfaces/permission.enum.ts');

// A frontend-only checkout has no `backend/` directory at all — that's the
// only case we skip for. If `backend/` exists but the enum file or its
// marker can't be found inside it, that's drift, not absence.
const isFrontendOnlyCheckout = !existsSync(BACKEND_PACKAGE_JSON);

/** `FOO_BAR = 'foo.bar',` → `['FOO_BAR', 'foo.bar']`, for the first enum block. */
function readBackendPermissions(): Map<string, string> {
  let source: string;
  try {
    source = readFileSync(BACKEND_ENUM, 'utf8');
  } catch (err) {
    throw new Error(
      `Permission parity: could not read backend enum at ${BACKEND_ENUM} (${(err as Error).message}). ` +
        'The backend checkout is present, so this is drift — the file was likely moved or renamed.',
    );
  }
  const start = source.indexOf('export enum Permission {');
  if (start === -1) {
    throw new Error(
      `Permission parity: could not find "export enum Permission {" in ${BACKEND_ENUM}. ` +
        'The backend checkout is present, so this is drift — the enum was likely renamed or restructured.',
    );
  }
  const body = source.slice(start, source.indexOf('\n}', start));
  const out = new Map<string, string>();
  for (const [, key, value] of body.matchAll(/^\s*([A-Z0-9_]+)\s*=\s*'([^']+)'/gm)) {
    out.set(key, value);
  }
  return out;
}

describe.skipIf(isFrontendOnlyCheckout)('Permission — frontend mirrors the backend catalogue', () => {
  const backendPermissions = readBackendPermissions();

  it('reads a non-trivial backend catalogue (guards against a silent parse failure)', () => {
    // Without this, a rename of the backend file or enum would make every
    // assertion below compare two empty sets and pass.
    expect(backendPermissions.size).toBeGreaterThan(30);
  });

  it('has no permission the backend does not, and misses none the backend has', () => {
    const ours = new Set(Object.values(Permission) as string[]);
    const theirs = new Set(backendPermissions.values());
    // Named rather than counted, so the failure says which one drifted.
    expect([...theirs].filter((p) => !ours.has(p)).sort()).toEqual([]);
    expect([...ours].filter((p) => !theirs.has(p)).sort()).toEqual([]);
  });

  it('uses the same member name for each value', () => {
    // A value that matches under a different member name still breaks every
    // `Permission.FOO` call site when the two files are read side by side.
    const mismatched = [...backendPermissions].filter(
      ([key, value]) => (Permission as Record<string, string>)[key] !== value,
    );
    expect(mismatched).toEqual([]);
  });
});
