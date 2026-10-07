// A register of the UI gates on "publish this to a public link".
//
// Source-scanning rather than behavioural, the same reason `activity-log/
// wiring.spec.ts` gives: this repo has no @testing-library/react, so a gate
// that lives in JSX cannot be driven from a unit test. The defect it pins was
// invisible to every test that *could* be written here.
//
// Each of these four controls opens a dialog whose only action is toggling a
// public, unauthenticated link. The API gates all four on their area's
// `*.manage` (see backend/test/authorization-sites.spec.ts). The UI must ask
// the same question, or the control is a button that 403s.
//
// Projects got this wrong twice over: the Share menu item was gated on
// `canEditDelivery` — which is `issue.write`, a permission about *issues* — so
// whether you could publish a project's test reports was decided by whether
// you could edit a task.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Paths are relative to `frontend/`, which is vitest's cwd here. */
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * `file` renders the control, `gate` is the identifier it must be wrapped in,
 * and `derivedFrom` is the expression that identifier must be bound to — so a
 * gate renamed to something that *reads* right but resolves to the wrong
 * permission still fails.
 */
const SHARE_CONTROLS: ReadonlyArray<{
  area: string;
  file: string;
  gate: string;
  derivedFrom: string;
}> = [
  {
    area: 'docs',
    file: 'src/features/docs/DocWorkspacePage.tsx',
    gate: 'canManageDocs',
    derivedFrom: 'has(Permission.DOC_MANAGE)',
  },
  {
    area: 'roadmaps',
    file: 'src/features/roadmaps/RoadmapBoardPage.tsx',
    gate: 'canManageRoadmap',
    derivedFrom: 'has(Permission.ROADMAP_MANAGE)',
  },
  {
    area: 'projects',
    file: 'src/features/projects/ProjectLayout.tsx',
    gate: 'canShareProject',
    derivedFrom: 'has(Permission.PROJECT_MANAGE)',
  },
];

describe('a public-link control is gated on its area manage permission', () => {
  it.each(SHARE_CONTROLS)('$area binds $gate to $derivedFrom', ({ file, gate, derivedFrom }) => {
    expect(read(file)).toContain(`const ${gate} = ${derivedFrom};`);
  });

  /**
   * Every way of *opening* the share dialog sits behind the gate. The trigger
   * rather than the dialog, because that is where all three put it: a dialog
   * reachable only from a gated menu item is gated, and `RoadmapBoardPage`
   * renders its `<ShareLinkDialog>` on `shareOpen` alone.
   */
  it.each(SHARE_CONTROLS)('$area puts every share trigger behind $gate', ({ file, gate }) => {
    const lines = read(file).split('\n');
    const triggers = lines.flatMap((l, i) => (l.includes('setShareOpen(true)') ? [i] : []));
    expect(triggers.length).toBeGreaterThan(0);
    for (const at of triggers) {
      // Wide enough to clear the JSX between a conditional and the handler
      // inside it; narrow enough that an unrelated block would not contain
      // this identifier at all.
      expect(lines.slice(Math.max(0, at - 12), at + 1).join('\n')).toContain(gate);
    }
  });

  /**
   * Teams share through a component of their own, rendered only where the
   * board already holds `canManageDelivery` — which `deriveGates` binds to
   * `team.manage`, the permission the API requires. Asserted separately
   * because the gate sits at the call site, not inside the component.
   */
  it('teams render the share menu only behind canManageDelivery', () => {
    for (const file of ['src/features/tasks/MyTasksPage.tsx', 'src/features/bugs/BugsBoardPage.tsx']) {
      expect(read(file)).toContain('canManageDelivery && <TeamShareMenu');
    }
    expect(read('src/lib/auth.tsx')).toContain('canManageDelivery: has(Permission.TEAM_MANAGE)');
  });
});
