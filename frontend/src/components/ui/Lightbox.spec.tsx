import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { t } from '@/i18n';
import { useLightbox, zoomView, type View } from './Lightbox';
import { useImageZoom } from './ImageZoom';

/** A picture you can't zoom is a picture you can't read: a QA screenshot of a whole
 *  PDF page is 20px text until it can be blown up. And inside the editor a double-click
 *  is what people try first, before they ever notice the hover magnifier. */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VP = { w: 1000, h: 800 }; // centre (500, 400)
const fit: View = { scale: 1, x: 0, y: 0, animate: false };

describe('zoomView', () => {
  it('zooms about the centre when no point is given', () => {
    expect(zoomView(fit, 2, undefined, false, VP)).toEqual({ scale: 2, x: 0, y: 0, animate: false });
  });

  it('keeps the point under the cursor still', () => {
    const at = { x: 700, y: 500 }; // 200 right of, 100 below the centre
    const v = zoomView(fit, 2, at, false, VP);
    expect((at.x - 500 - v.x) / v.scale).toBeCloseTo(200);
    expect((at.y - 400 - v.y) / v.scale).toBeCloseTo(100);
    // …and again from a view that is already zoomed and panned.
    const w = zoomView(v, 5, at, false, VP);
    expect((at.x - 500 - w.x) / w.scale).toBeCloseTo(200);
    expect((at.y - 400 - w.y) / w.scale).toBeCloseTo(100);
  });

  it('clamps to 1×–8× and re-centres at 1×', () => {
    const panned: View = { scale: 3, x: 120, y: -40, animate: false };
    expect(zoomView(panned, 0.2, { x: 10, y: 10 }, true, VP)).toEqual({
      scale: 1,
      x: 0,
      y: 0,
      animate: true,
    });
    expect(zoomView(panned, 50, undefined, false, VP).scale).toBe(8);
  });
});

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

function Viewer() {
  const lb = useLightbox();
  return (
    <>
      <button onClick={() => lb.open([{ src: 'https://x.test/a.png', alt: 'shot' }])}>open</button>
      {lb.node}
    </>
  );
}

function Editor() {
  const ref = useRef<HTMLDivElement>(null);
  const zoom = useImageZoom(ref);
  return (
    <>
      <div ref={ref} contentEditable suppressContentEditableWarning>
        <p>text</p>
        <img src="https://x.test/b.png" alt="in editor" />
      </div>
      {zoom.node}
    </>
  );
}

// The viewer portals to <body>, so look there rather than in the host.
const byLabel = (label: string) =>
  document.body.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
const percent = () =>
  [...document.body.querySelectorAll('button')].find((b) => /^\d+%$/.test(b.textContent ?? ''))
    ?.textContent;
const dialog = () => document.body.querySelector('[role="dialog"]');
const dbl = (el: Element, x = 500, y = 400) =>
  act(() => {
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: x, clientY: y }));
  });
const key = (k: string) =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
  });

function openViewer() {
  act(() => root.render(<Viewer />));
  act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === 'open')!.click());
}

describe('Lightbox zoom', () => {
  it('zooms in with the button and back to fit with the percentage', () => {
    openViewer();
    expect(percent()).toBe('100%');
    act(() => byLabel(t('lightbox.zoomIn')).click());
    expect(percent()).toBe('150%');
    act(() => byLabel(t('lightbox.resetZoom')).click());
    expect(percent()).toBe('100%');
  });

  it('toggles zoom on double-click of the picture', () => {
    openViewer();
    const img = document.body.querySelector('img[alt="shot"]')!;
    dbl(img);
    expect(percent()).toBe('250%');
    dbl(img);
    expect(percent()).toBe('100%');
  });

  it('zooms with + and resets with 0', () => {
    openViewer();
    key('+');
    expect(percent()).toBe('150%');
    key('0');
    expect(percent()).toBe('100%');
  });
});

describe('useImageZoom', () => {
  it('opens the viewer when an image in the editor is double-clicked', () => {
    act(() => root.render(<Editor />));
    expect(dialog()).toBeNull();
    dbl(host.querySelector('img[alt="in editor"]')!);
    expect(dialog()).not.toBeNull();
  });

  it('ignores a double-click on text', () => {
    act(() => root.render(<Editor />));
    dbl(host.querySelector('p')!);
    expect(dialog()).toBeNull();
  });
});
