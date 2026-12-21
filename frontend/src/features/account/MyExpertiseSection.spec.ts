// The profile editor, rendered for real (createElement + .spec.ts convention,
// see AdminRolesPage.spec.ts).
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const updateUser = vi.fn();
const mutateAsync = vi.fn(async (input: object) => ({ id: 'u1', name: 'Felix', ...input }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ updateUser }) }));
vi.mock('@/features/users/api', () => ({
  useUpdateMyProfile: () => ({ mutateAsync }),
  personErrorMessage: () => 'failed',
}));

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const { MyExpertiseSection } = await import('./MyExpertiseSection');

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
  vi.clearAllMocks();
});

const user = { id: 'u1', name: 'Felix', roleName: 'Dev', expertise: ['Naver'], profileNote: 'images' };
const render = (over: object = {}) =>
  act(() => root.render(createElement(MyExpertiseSection, { user: { ...user, ...over } as never })));
const saveButton = () =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Save'))!;

function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('MyExpertiseSection', () => {
  it('saves an added area with what was there, and keeps the role name on the signed-in user', async () => {
    render();
    const input = container.querySelector<HTMLInputElement>('#my-profile-expertise')!;
    act(() => type(input, 'Budget'));
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await act(async () => saveButton().click());

    const saved = { expertise: ['Naver', 'Budget'], profileNote: 'images' };
    expect(mutateAsync).toHaveBeenCalledWith(saved);
    expect(updateUser).toHaveBeenCalledWith(expect.objectContaining({ ...saved, roleName: 'Dev' }));
  });

  it('will not submit an area the server would refuse', () => {
    render({ expertise: ['x'.repeat(61)] });
    expect(saveButton().disabled).toBe(true);
    expect(container.textContent).toContain('60 characters');
  });
});
