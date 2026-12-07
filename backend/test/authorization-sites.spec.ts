import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';

/**
 * Gates on **where an authorization decision is made**, as opposed to the
 * route-level gates (`permissions-parity`, `capability-parity`) which check
 * what a decision answers.
 *
 * That distinction is the whole reason this file exists. Three real holes
 * survived a 94-commit migration to permissions with every existing gate
 * green, because each sat at a decision point no gate enumerates:
 *
 *   - `collab/src/auth.ts` kept a hardcoded `{admin, tester, product}` set and
 *     decided doc writes from the JWT's role string. The parity gates scan
 *     `backend/src/presentation` route decorators; a second app is invisible
 *     to them. A role stripped of `doc.write` kept writing through the CRDT.
 *   - `public-testcases.controller.ts` mounted `ApiKeyGuard`, which only
 *     authenticates, and enforced neither the key's scope nor the owner's
 *     permission. It is the only such route outside `/mcp`, so the MCP gate
 *     specs did not cover it.
 *   - `POST /projects/:id/share` published a project to the internet behind
 *     `project.write`, one rung below the `*.manage` every sibling share route
 *     requires. A correct permission at the wrong altitude is still green to a
 *     gate that only asks "is it gated?".
 *
 * Each `describe` below closes one of those classes, repo-wide — including the
 * collab app, which no other test in this suite reaches.
 */

const REPO = resolve(__dirname, '../..');
const BACKEND = resolve(__dirname, '..');

function trackedTs(dir: string): string[] {
  return execSync('git ls-files "*.ts"', { cwd: dir, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .filter((f) => !f.endsWith('.spec.ts'))
    .map((f) => join(dir, f));
}

const read = (file: string): string => readFileSync(file, 'utf8');
const rel = (file: string): string => file.slice(REPO.length + 1);

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Files that may name a seeded role key, and why. Each one *declares* or
 * *defaults* a key; none decides what a caller may do.
 *
 * Adding a file here is a deliberate act: it means "this code names a role and
 * that is correct". Authorizing on a role name is never correct — a tenant can
 * rename, re-scope or delete any role, so a key carries no permission of its
 * own. Ask the permission catalogue instead.
 */
const MAY_NAME_A_ROLE: readonly string[] = [
  // The legacy enum itself, still used by the registration and provisioning
  // paths that mint the first admin of a brand-new tenant.
  'backend/libs/core/interfaces/role.enum.ts',
  // The seeding source of truth: what each default role starts life holding.
  'backend/src/application/roles/domain/default-roles.ts',
  // Swagger `example:`/`default:` metadata and the `tester` fallback.
  'backend/src/application/roles/dtos/role.dtos.ts',
  'backend/src/application/users/dtos/create-user.dto.ts',
  'backend/src/application/users/domain/entities/user.entity.ts',
  'backend/src/infrastructure/users/entities/user.schema.ts',
  // The audience a webhook saved before audiences existed is read as. A
  // default, not a decision: what the hook may carry is still resolved from
  // that role's permissions, and a deleted role sends nothing.
  'backend/src/application/app-settings/domain/webhook.types.ts',
];

describe('no authorization decision reads a role name', () => {
  const SCANNED = ['backend/src', 'backend/libs', 'collab/src'];
  const ROLE_LITERAL = /'(admin|product|tester|developer|guest)'/;
  /** Well under the real count, high enough that a broken glob fails. */
  const FILE_FLOOR = 300;

  const files = SCANNED.flatMap((d) => trackedTs(resolve(REPO, d)));

  it(`scanned at least ${FILE_FLOOR} files — a scan that finds nothing must not pass`, () => {
    expect(files.length).toBeGreaterThanOrEqual(FILE_FLOOR);
  });

  it('covers the collab app, which the route-level gates cannot reach', () => {
    expect(files.some((f) => rel(f).startsWith('collab/src/'))).toBe(true);
  });

  it('names a seeded role key only in the files allowed to', () => {
    const offenders = files
      .filter((f) => !MAY_NAME_A_ROLE.includes(rel(f)))
      .flatMap((file) =>
        read(file)
          .split('\n')
          .flatMap((line, i) => {
            // Comments may discuss role names — this file does so itself.
            const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '');
            return ROLE_LITERAL.test(code) ? [`${rel(file)}:${i + 1}: ${line.trim()}`] : [];
          }),
      );
    expect(offenders).toEqual([]);
  });

  it('keeps the allowlist honest — every entry still names a role', () => {
    const stale = MAY_NAME_A_ROLE.filter((f) => !ROLE_LITERAL.test(read(resolve(REPO, f))));
    expect(stale).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

/**
 * How each `ApiKeyGuard` controller clears the two ceilings an API-key call
 * has to: the key's own `scope`, and the key owner's permission.
 *
 * `ApiKeyGuard` authenticates and nothing else, so mounting it grants no
 * authorization at all. A controller that mounts it without reaching the
 * `mcp-scope` helpers is open to any valid key, at any scope, whatever its
 * owner may do.
 */
const API_KEY_CONTROLLERS: Readonly<Record<string, 'uses-helpers' | 'transport-only'>> = {
  // Declares the MCP tools and gates each one itself.
  'backend/src/presentation/mcp/mcp.controller.ts': 'uses-helpers',
  // Streamable-HTTP transport: it creates the server via `McpServerFactory`
  // and forwards JSON-RPC. The tools inside that factory carry the gates, so
  // this file holds no authorization of its own.
  'backend/src/presentation/mcp/mcp-http.controller.ts': 'transport-only',
  // The one API-key route outside /mcp.
  'backend/src/presentation/public/public-testcases.controller.ts': 'uses-helpers',
};

describe('every ApiKeyGuard controller states how it gates', () => {
  const controllers = trackedTs(resolve(BACKEND, 'src'))
    .filter((f) => /@UseGuards\(\s*ApiKeyGuard\s*\)/.test(read(f)))
    .map(rel)
    .sort();

  it('found the API-key controllers at all', () => {
    expect(controllers.length).toBeGreaterThan(0);
  });

  /**
   * The assertion that would have caught the public test-case hole: a new
   * `ApiKeyGuard` controller fails this until someone records how it gates,
   * which is the moment to notice it does not.
   */
  it('has no ApiKeyGuard controller missing from the table', () => {
    expect(controllers).toEqual(Object.keys(API_KEY_CONTROLLERS).sort());
  });

  it.each(
    Object.entries(API_KEY_CONTROLLERS).filter(([, kind]) => kind === 'uses-helpers'),
  )('%s reaches the scope helpers', (file) => {
    expect(read(resolve(REPO, file))).toMatch(/assertMay(Write|Delete|Read)|assertCan(Write|Delete)/);
  });

  it('the transport-only controller really declares no permission of its own', () => {
    const transport = Object.entries(API_KEY_CONTROLLERS)
      .filter(([, kind]) => kind === 'transport-only')
      .map(([file]) => file);
    for (const file of transport) {
      expect(read(resolve(REPO, file))).toMatch(/factory\.create|McpServerFactory/);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Turning on a public link publishes an object to the open internet with no
 * account needed to read it. That is an administrative act on the object, not
 * an edit of its contents, so each one is gated on its area's `*.manage`
 * permission — the rung that means "administer this", one above "change what
 * it says".
 *
 * `roadmap.manage` rather than `roadmap.delete`: delete sits *above* manage on
 * that ladder because it is destructive, and publishing is not a destructive
 * act. "Manage" is the altitude, not "top of the ladder".
 */
const SHARE_ROUTES: ReadonlyArray<{ file: string; route: string; requires: string }> = [
  {
    file: 'backend/src/presentation/docs/docs.controller.ts',
    route: "@Post(':id/share')",
    requires: 'Permission.DOC_MANAGE',
  },
  {
    file: 'backend/src/presentation/teams/teams.controller.ts',
    route: "@Post(':id/share')",
    requires: 'Permission.TEAM_MANAGE',
  },
  {
    file: 'backend/src/presentation/roadmaps/roadmaps.controller.ts',
    route: "@Post(':id/share')",
    requires: 'Permission.ROADMAP_MANAGE',
  },
  {
    file: 'backend/src/presentation/projects/projects.controller.ts',
    route: "@Post(':id/share')",
    requires: 'Permission.PROJECT_MANAGE',
  },
];

describe('publishing a public link is a manage-level act', () => {
  it('found every share route the app declares', () => {
    const declared = trackedTs(resolve(BACKEND, 'src'))
      .filter((f) => /@Post\('[^']*:id\/share'\)/.test(read(f)))
      .map(rel)
      .sort();
    expect(declared).toEqual(SHARE_ROUTES.map((r) => r.file).sort());
  });

  it.each(SHARE_ROUTES)('$file requires $requires', ({ file, route, requires }) => {
    const lines = read(resolve(REPO, file)).split('\n');
    const at = lines.findIndex((l) => l.includes(route));
    expect(at).toBeGreaterThanOrEqual(0);
    // Everything between the route decorator and its handler signature — the
    // span that holds this route's own decorators, however many comment lines
    // sit among them, and nothing belonging to the route after it.
    const end = lines.findIndex((l, i) => i > at && /\basync\s+\w+\s*\(/.test(l));
    expect(end).toBeGreaterThan(at);
    expect(lines.slice(at, end).join('\n')).toContain(`@Requires(${requires})`);
  });
});
