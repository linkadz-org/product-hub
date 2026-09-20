// The Roles page, rendered for real and clicked for real.
//
// Four things here are rules rather than decoration, and each has a negative
// paired with it:
//
//  - the list shows a member count and NOT a permission count (the number of
//    permissions tells an admin nothing, and the brief bans the column);
//  - a system role is editable but its Delete is disabled;
//  - a role whose stored set matches no level shows **Custom** and says what
//    it actually holds — it must not be rounded to the nearest level;
//  - turning off Workspace settings on the last role that has members and
//    grants it warns *before* Save, not as a server error after.
//
// Written with `createElement` rather than JSX, and named `.spec.ts`, so it is
// picked up by the existing `src/**/*.spec.ts` include (see CommentThread.spec.ts,
// which sets the same convention — this repo has no @testing-library/react).
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission } from '@/types/enums';

const ADMIN_PERMISSIONS: string[] = [
  Permission.SETTINGS_MANAGE,
  Permission.ISSUE_READ_TASK,
  Permission.ISSUE_READ_BUG,
];

const roles = [
  {
    id: '1',
    key: 'admin',
    name: 'Administrator',
    description: 'Runs the workspace',
    permissions: ADMIN_PERMISSIONS,
    isSystem: true,
    order: 0,
    userCount: 2,
    isDeletable: false,
  },
  {
    id: '2',
    key: 'qa-lead',
    name: 'QA Lead',
    description: 'Owns the test plan',
    // `issue.write` with neither `issue.read.*` — between level 1 and level 2.
    permissions: [Permission.ISSUE_WRITE],
    isSystem: false,
    order: 1,
    userCount: 0,
    isDeletable: true,
  },
];

const mutation = () => ({ mutate: vi.fn(), isPending: false });

let permissions: string[] = [Permission.SETTINGS_MANAGE];

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({
    has: (p: string) => permissions.includes(p),
    user: { id: 'u1' },
  }),
}));

vi.mock('@/layouts/headers/PageHeader', () => ({
  PageHeader: ({ title }: { title: string }) => createElement('h1', null, title),
}));

vi.mock('@/features/roles/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/roles/api')>();
  return {
    ...actual,
    useRoles: (enabled = true) => ({
      data: enabled ? roles : undefined,
      isLoading: false,
      isError: false,
    }),
    useCreateRole: mutation,
    useUpdateRole: mutation,
    useDeleteRole: mutation,
  };
});

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const { AdminRolesPage } = await import('./AdminRolesPage');

let container: HTMLDivElement;
let root: Root;

function render() {
  act(() => {
    root.render(createElement(AdminRolesPage));
  });
}

/** The page body plus anything Radix portalled out of it (dialogs). */
const text = () => document.body.textContent ?? '';

function buttons(): HTMLButtonElement[] {
  return [...document.body.querySelectorAll('button')];
}

function click(el: Element | undefined) {
  if (!el) throw new Error('nothing to click');
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function buttonWith(label: string): HTMLButtonElement | undefined {
  return buttons().find((b) => (b.textContent ?? '').includes(label));
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  permissions = [Permission.SETTINGS_MANAGE];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

describe('AdminRolesPage — the list', () => {
  it('shows each role with its description and member count', () => {
    render();
    expect(text()).toContain('Administrator');
    expect(text()).toContain('Runs the workspace');
    expect(text()).toContain('2 members');
    expect(text()).toContain('QA Lead');
    expect(text()).toContain('No members');
  });

  it('shows no permission count anywhere', () => {
    render();
    // The admin role holds three permissions here; a count column would leak
    // that number into the row.
    expect(text()).not.toContain('3 permissions');
    expect(text()).not.toMatch(/\d+ permissions/);
  });

  it('offers Edit and Duplicate, and no "New role" button', () => {
    render();
    expect(buttonWith('Edit')).toBeTruthy();
    expect(buttonWith('Duplicate')).toBeTruthy();
    expect(buttonWith('New role')).toBeUndefined();
  });

  it('disables Delete on a system role and leaves it enabled on a custom one', () => {
    render();
    const deletes = buttons().filter((b) => (b.textContent ?? '').includes('Delete'));
    expect(deletes).toHaveLength(2);
    expect(deletes[0].disabled).toBe(true); // Administrator — isDeletable false
    expect(deletes[0].title).toContain('cannot be deleted');
    expect(deletes[1].disabled).toBe(false); // QA Lead
  });

  it('refuses the page to someone without settings.manage', () => {
    permissions = [Permission.USER_MANAGE];
    render();
    expect(text()).toContain('Workspace settings permission');
    expect(text()).not.toContain('Administrator');
  });
});

describe('AdminRolesPage — the editor', () => {
  /**
   * Rows are drawn in `roles` order, so the nth Edit/Duplicate button belongs
   * to the nth role. Matching a row by its text instead would find the
   * *container* of every row — which is how this helper first opened
   * Administrator while claiming to open QA Lead.
   */
  function openEditor(roleName: string, action = 'Edit') {
    render();
    const index = roles.findIndex((r) => r.name === roleName);
    expect(index).toBeGreaterThanOrEqual(0);
    const matching = buttons().filter((b) => (b.textContent ?? '').includes(action));
    click(matching[index]);
  }

  it('marks a between-levels area Custom and names what it holds', () => {
    openEditor('QA Lead');
    expect(text()).toContain('Custom');
    // The hint must name the exact permission, so the admin knows what
    // choosing a level would replace.
    expect(text()).toContain('issue.write');
    expect(text()).toContain('matches no level');
  });

  it('shows the lock note on a system role', () => {
    openEditor('Administrator');
    expect(text()).toContain('built-in role');
  });

  it('keeps the raw permission list collapsed behind a disclosure', () => {
    openEditor('Administrator');
    const details = document.body.querySelector('details');
    expect(details).toBeTruthy();
    expect((details as HTMLDetailsElement).open).toBe(false);
    expect(text()).toContain('Advanced');
  });

  it('warns about locking the workspace out before Save is pressed', () => {
    openEditor('Administrator');
    expect(text()).not.toContain('lock the workspace out');

    // `admin` is the only role granting settings.manage that has members, so
    // switching it off would leave nobody able to reach Settings.
    const toggle = [...document.body.querySelectorAll('button[role="switch"]')].find(
      (b) => (b.parentElement?.textContent ?? '').includes('Workspace settings'),
    );
    click(toggle);

    expect(text()).toContain('lock the workspace out');
    // The server is still the authority — Save must stay pressable.
    expect(buttonWith('Save')?.disabled).toBe(false);
  });

  it('pre-fills a duplicate with a suffixed name', () => {
    openEditor('QA Lead', 'Duplicate');
    const named = [...document.body.querySelectorAll('input')].find(
      (i) => i.value.includes('QA Lead'),
    );
    expect(named?.value).toBe('QA Lead (copy)');
  });
});
