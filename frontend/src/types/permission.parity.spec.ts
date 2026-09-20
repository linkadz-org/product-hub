// The frontend `Permission` enum is a hand-mirrored copy of the backend
// catalogue (see the note at the top of `enums.ts`). Nothing forced the two to
// agree, so a backend-only addition diverged silently — and quietly took
// `auth.spec.ts` with it, whose `admin` set is `Object.values(Permission)` and
// would then be derived from a stale catalogue.
//
// This reads the backend enum off disk rather than importing it: the frontend
// keeps no build-time dependency on the backend tree, and a frontend-only
// checkout skips instead of failing.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Permission } from './enums';

const BACKEND_ENUM = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../backend/libs/core/interfaces/permission.enum.ts',
);

/** `FOO_BAR = 'foo.bar',` → `['FOO_BAR', 'foo.bar']`, for the first enum block. */
function readBackendPermissions(): Map<string, string> | null {
  let source: string;
  try {
    source = readFileSync(BACKEND_ENUM, 'utf8');
  } catch {
    return null;
  }
  const start = source.indexOf('export enum Permission {');
  if (start === -1) return null;
  const body = source.slice(start, source.indexOf('\n}', start));
  const out = new Map<string, string>();
  for (const [, key, value] of body.matchAll(/^\s*([A-Z0-9_]+)\s*=\s*'([^']+)'/gm)) {
    out.set(key, value);
  }
  return out;
}

const backend = readBackendPermissions();

describe.skipIf(backend === null)('Permission — frontend mirrors the backend catalogue', () => {
  const backendPermissions = backend!;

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
