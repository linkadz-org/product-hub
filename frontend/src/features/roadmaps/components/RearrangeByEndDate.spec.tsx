import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoadmapItem } from '@/types/dto';
import { t } from '@/i18n';
import { RearrangeByEndDate } from './RearrangeByEndDate';

/** The order is shared by the whole team, so nothing may be written on the first
 *  click: only the confirm button saves, and cancel leaves everything alone. */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const late = { id: 'late', endDate: '2026-12-20' } as unknown as RoadmapItem;
const early = { id: 'early', endDate: '2026-11-01' } as unknown as RoadmapItem;

function render(items: RoadmapItem[]) {
  const onRearrange = vi.fn();
  act(() => {
    root.render(
      createElement(RearrangeByEndDate, { allItems: items, charted: items, saving: false, onRearrange }),
    );
  });
  return onRearrange;
}

// The dialog portals to <body>, so look there rather than in the host.
const button = (label: string) =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent === label);
const click = (label: string) => act(() => button(label)!.click());

describe('RearrangeByEndDate', () => {
  it('saves the new order only once confirmed', () => {
    const onRearrange = render([late, early]);
    click(t('roadmaps.sortEndDate'));
    expect(onRearrange).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(t('roadmaps.sortEndDateShared'));

    click(t('roadmaps.sortEndDateConfirm'));
    expect(onRearrange).toHaveBeenCalledTimes(1);
    expect(onRearrange).toHaveBeenCalledWith([early, late]);
    expect(button(t('roadmaps.sortEndDateConfirm'))).toBeUndefined();
  });

  it('changes nothing on cancel', () => {
    const onRearrange = render([late, early]);
    click(t('roadmaps.sortEndDate'));
    click(t('common.cancel'));
    expect(onRearrange).not.toHaveBeenCalled();
    expect(button(t('roadmaps.sortEndDateConfirm'))).toBeUndefined();
  });

  it('is disabled when the items are already in order', () => {
    render([early, late]);
    expect(button(t('roadmaps.sortEndDate'))!.disabled).toBe(true);
  });
});
