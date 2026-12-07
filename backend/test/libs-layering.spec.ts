import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { join, relative, resolve } from 'path';

/**
 * `backend/libs/` is the framework-agnostic bottom of the stack: `@core`
 * contracts and `@shared` utilities that `src/application` imports, never the
 * other way round. Task 13 removed the last `@application/` import from it,
 * and until this spec nothing stopped one coming back — no lint rule, no
 * build failure, just a cycle that reappears silently a month later.
 *
 * A naive `grep -r "@application/"` misses three real shapes, so this reads
 * every import/export/require specifier instead:
 *   - `import type { X } from '@application/…'` — erased at runtime, still a
 *     layering violation and still a compile-time coupling;
 *   - `export * from '@application/…'` — a re-export, no `import` keyword;
 *   - `from '../../src/application/…'` — the alias spelled as a relative
 *     path that climbs out of `libs/`, which no `@application` grep sees.
 *
 * And it asserts it actually scanned something. "Zero violations" from a
 * scan that found zero files is the silent-green failure this project has
 * already hit twice; the floor below turns that into a red test.
 */
const LIBS = resolve(__dirname, '../libs');
const APPLICATION = resolve(__dirname, '../src/application');
/** Well under the real count (38 today), high enough that a broken glob fails. */
const FILE_FLOOR = 25;

describe('libs/ must not import from @application/', () => {
  const files = execSync('git ls-files "*.ts"', { cwd: LIBS, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map((f) => join(LIBS, f));

  it(`scanned at least ${FILE_FLOOR} files — a scan that finds nothing must not pass`, () => {
    expect(files.length).toBeGreaterThanOrEqual(FILE_FLOOR);
  });

  it('has no import, re-export, type-only import or relative climb into @application', () => {
    const offenders = files.flatMap((file) =>
      readFileSync(file, 'utf8').split('\n').flatMap((line, i) => {
        const spec = /(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/.exec(line)?.[1];
        const bad = spec?.startsWith('@application/')
          || (spec?.startsWith('.') && resolve(file, '..', spec).startsWith(APPLICATION));
        return bad ? [`${relative(LIBS, file)}:${i + 1}: ${line.trim()}`] : [];
      }),
    );
    expect(offenders).toEqual([]);
  });
});
