// The People page's refused state, rendered for real (see AdminRolesPage.spec.ts
// for the createElement + .spec.ts convention).
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission } from '@/types/enums';

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ has: (p: string) => p === Permission.ISSUE_READ_TASK, user: { id: 'u1' } }),
}));
vi.mock('@/layouts/headers/PageHeader', () => ({
  PageHeader: ({ title }: { title: string }) => createElement('h1', null, title),
}));
vi.mock('@/features/users/api', () => ({
  useUsers: () => ({ data: undefined, isLoading: false }),
  useUpdateUser: () => ({ mutate: vi.fn() }),
  useDeleteUser: () => ({ mutate: vi.fn() }),
  useSetUserActive: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/features/roles/api', () => ({ useRoles: () => ({ data: undefined }) }));

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const { AdminPeoplePage } = await import('./AdminPeoplePage');

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

// QA 2026-10-14: refused, the page showed a bare icon for a breadcrumb and a
// hard-coded English "Admins only." — not translated, and no longer true:
// people management is `user.manage`, which a custom role can hold.
describe('AdminPeoplePage — refused', () => {
  it('keeps its header and explains in translated words', () => {
    act(() => root.render(createElement(AdminPeoplePage)));
    expect(container.querySelector('h1')?.textContent).toBe('People');
    expect(container.textContent).not.toContain('Admins only');
    expect(container.textContent).toMatch(/role/i);
  });
});
