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
// The create and delete mutations a test can script, e.g. to answer with a
// server error.
let createMutate = vi.fn();
let deleteMutate = vi.fn();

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
    useCreateRole: () => ({ mutate: createMutate, isPending: false }),
    useUpdateRole: mutation,
    useDeleteRole: () => ({ mutate: deleteMutate, isPending: false }),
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

/**
 * Set a controlled input's value the way React sees it — assigning `.value`
 * directly is swallowed by React's own value tracker.
 */
function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function buttonWith(label: string): HTMLButtonElement | undefined {
  return buttons().find((b) => (b.textContent ?? '').includes(label));
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // A full admin by default; tests about reach narrow it.
  permissions = Object.values(Permission);
  createMutate = vi.fn();
  deleteMutate = vi.fn();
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

  it('still names the page in the header when refusing it', () => {
    permissions = [Permission.USER_MANAGE];
    render();
    expect(document.body.querySelector('h1')?.textContent).toBe('Roles');
  });

  // QA 2026-10-14 (H1): a role holding what the caller lacks is out of their
  // reach — the API refuses any change to it, so the buttons say so up front.
  it('locks Edit, Duplicate and Delete on a role holding what the caller lacks', () => {
    permissions = [Permission.SETTINGS_MANAGE, Permission.ISSUE_WRITE];
    render();
    const edits = buttons().filter((b) => (b.textContent ?? '').includes('Edit'));
    const dups = buttons().filter((b) => (b.textContent ?? '').includes('Duplicate'));
    // Administrator holds issue.read.* — out of reach.
    expect(edits[0].disabled).toBe(true);
    expect(dups[0].disabled).toBe(true);
    expect(edits[0].title).toContain('you do not hold');
    // QA Lead holds only issue.write — in reach.
    expect(edits[1].disabled).toBe(false);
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
      (b) => (b.parentElement?.textContent ?? '').includes('Change workspace settings'),
    );
    click(toggle);

    expect(text()).toContain('lock the workspace out');
    // The server is still the authority — Save must stay pressable.
    expect(buttonWith('Save')?.disabled).toBe(false);
  });

  it('names every permission in the Advanced list, identifier and all', () => {
    openEditor('Administrator');
    const details = document.body.querySelector('details') as HTMLDetailsElement;
    act(() => {
      details.open = true;
    });
    // The owner's complaint: a bare `issue.read.task` said nothing. The name
    // is what they read; the identifier stays beside it.
    expect(text()).toContain('View tasks');
    expect(text()).toContain('issue.read.task');
    // The switch and its Advanced checkbox are the same permission, so they
    // must read the same — not "Workspace settings" in one place and
    // "Change workspace settings" in the other.
    expect(text()).toContain('Change workspace settings');
  });

  it('discards a retyped name and description, not just the levels', () => {
    openEditor('QA Lead');
    const nameInput = [...document.body.querySelectorAll('input')].find(
      (i) => i.value === 'QA Lead',
    ) as HTMLInputElement;
    const descInput = document.body.querySelector('textarea') as HTMLTextAreaElement;

    act(() => {
      setValue(nameInput, 'Renamed');
      setValue(descInput, 'Rewritten');
    });
    expect(nameInput.value).toBe('Renamed');

    click(buttonWith('Discard changes'));
    expect(nameInput.value).toBe('QA Lead');
    expect(descInput.value).toBe('Owns the test plan');
  });

  it('pre-fills a duplicate with a suffixed name', () => {
    openEditor('QA Lead', 'Duplicate');
    const named = [...document.body.querySelectorAll('input')].find(
      (i) => i.value.includes('QA Lead'),
    );
    expect(named?.value).toBe('QA Lead (copy)');
  });

  it('exposes the generated key as an editable field when duplicating', () => {
    openEditor('QA Lead', 'Duplicate');
    const keyInput = document.body.querySelector('#role-key') as HTMLInputElement;
    expect(keyInput).toBeTruthy();
    // `qa-lead` is taken by the role being copied, so the suggestion steps on.
    expect(keyInput.value).toBe('qa-lead-2');
    expect(keyInput.disabled).toBe(false);
  });

  it('keeps the suggested key in step with the name until the key is typed in', () => {
    openEditor('QA Lead', 'Duplicate');
    const nameInput = document.body.querySelector('#role-name') as HTMLInputElement;
    const keyInput = document.body.querySelector('#role-key') as HTMLInputElement;
    act(() => setValue(nameInput, 'Task Only'));
    expect(keyInput.value).toBe('task-only');

    act(() => setValue(keyInput, 'my-key'));
    act(() => setValue(nameInput, 'Something else'));
    expect(keyInput.value).toBe('my-key');
  });

  it('clears a save error once the form is changed again', async () => {
    const { ApiError } = await import('@/lib/api');
    createMutate = vi.fn((_input, opts: { onError: (e: unknown) => void }) =>
      opts.onError(new ApiError('A role with this key already exists.', 'ROLE_KEY_TAKEN')),
    );
    openEditor('QA Lead', 'Duplicate');
    click(buttonWith('Save'));
    expect(text()).toContain('already');

    const keyInput = document.body.querySelector('#role-key') as HTMLInputElement;
    act(() => setValue(keyInput, 'qa-lead-new'));
    expect(text()).not.toContain('already');
  });

  it('brings a save error into view', async () => {
    const { ApiError } = await import('@/lib/api');
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    createMutate = vi.fn((_input, opts: { onError: (e: unknown) => void }) =>
      opts.onError(new ApiError('nope', 'ROLE_ESCALATION')),
    );
    openEditor('QA Lead', 'Duplicate');
    click(buttonWith('Save'));
    expect(scrolled).toHaveBeenCalled();
  });

  it('shows no key field when editing — an existing key is frozen', () => {
    openEditor('QA Lead');
    expect(document.body.querySelector('#role-key')).toBeNull();
  });
});

describe('AdminRolesPage — deleting a role', () => {
  function openDelete(roleName: string) {
    render();
    const index = roles.findIndex((r) => r.name === roleName);
    const deletes = buttons().filter((b) => (b.textContent ?? '').includes('Delete'));
    click(deletes[index]);
  }

  // QA 2026-10-14 (H2): the replacement picker defaulted to the first role in
  // the list — Admin — so one hurried click promoted every member to Admin.
  it('preselects no replacement and keeps Delete disabled until one is chosen', () => {
    const qa = roles[1];
    const before = qa.userCount;
    qa.userCount = 1;
    try {
      openDelete('QA Lead');
      // Nothing chosen: no role name appears in the picker.
      expect(text()).not.toMatch(/Choose the role they move to\.Administrator/);
      const confirm = buttons().filter((b) => (b.textContent ?? '') === 'Delete').pop();
      expect(confirm?.disabled).toBe(true);
      expect(deleteMutate).not.toHaveBeenCalled();
    } finally {
      qa.userCount = before;
    }
  });

  it('says "1 member", not "1 members"', () => {
    const qa = roles[1];
    const before = qa.userCount;
    qa.userCount = 1;
    try {
      openDelete('QA Lead');
      expect(text()).not.toContain('1 members');
      expect(text()).toContain('1 member holds this role');
    } finally {
      qa.userCount = before;
    }
  });
});
