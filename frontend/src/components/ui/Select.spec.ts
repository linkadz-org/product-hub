// The shared Select, rendered for real (see AdminRolesPage.spec.ts for why
// `.spec.ts` + createElement rather than JSX and @testing-library).
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Select } from './Select';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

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

function render(value: string, options: { value: string; label: string }[]) {
  act(() => {
    root.render(
      createElement(Select, { value, onValueChange: () => undefined, options, placeholder: 'Choose a role' }),
    );
  });
  return container.textContent ?? '';
}

describe('Select', () => {
  // QA 2026-10-14: a picker with nothing chosen yet showed a blank box — the
  // '' value was bridged to a sentinel no option matched, which hides Radix's
  // placeholder.
  it('shows the placeholder when nothing is chosen and no option is empty', () => {
    expect(render('', [{ value: 'admin', label: 'Admin' }])).toContain('Choose a role');
  });

  it('still shows an explicit empty option when one exists', () => {
    expect(
      render('', [
        { value: '', label: 'All' },
        { value: 'admin', label: 'Admin' },
      ]),
    ).toContain('All');
  });

  it('shows the chosen option', () => {
    expect(render('admin', [{ value: 'admin', label: 'Admin' }])).toContain('Admin');
  });
});
