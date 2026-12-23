import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-react';
import { t } from '@/i18n';

export interface LightboxImage {
  src: string;
  alt?: string;
}

interface LightboxState {
  images: LightboxImage[];
  index: number;
}

/**
 * Imperative image viewer. Call `open(images, index)` to show a frameless dark
 * overlay with the picture centered; more than one image gets prev/next arrows,
 * a counter, and ←/→ keys. Built on the Radix Dialog primitive, so it inherits a
 * focus trap, scroll lock, Esc-to-close, and a portal to <body> — the last of
 * which keeps it in app scope, clear of the `.report-workspace` token shadowing.
 *
 * Returns the overlay `node` to render in your tree (null while closed), so a
 * caller owns exactly one instance and no global host is needed. Shared by the
 * read-only `RichText` renderer and by comment attachments.
 */
export function useLightbox() {
  const [state, setState] = useState<LightboxState | null>(null);

  const open = useCallback((images: LightboxImage[], index = 0) => {
    const list = images.filter((i) => i.src);
    if (list.length === 0) return;
    setState({ images: list, index: Math.min(Math.max(index, 0), list.length - 1) });
  }, []);

  const close = useCallback(() => setState(null), []);

  const node = state ? (
    <LightboxOverlay
      state={state}
      onIndex={(index) => setState((s) => (s ? { ...s, index } : s))}
      onClose={close}
    />
  ) : null;

  return { open, close, node };
}

/**
 * Every image inside `root`, in document order, as lightbox entries — plus a way
 * to look up where a given one sits in that list. Shared so "click an image" and
 * "zoom this image" both open the *same* gallery: the reader can always arrow
 * through the rest of the block from wherever they started.
 */
export function collectImages(root: HTMLElement) {
  const nodes = Array.from(root.querySelectorAll('img')).filter(
    (n) => n.currentSrc || n.getAttribute('src'),
  );
  const images: LightboxImage[] = nodes.map((n) => ({
    src: n.currentSrc || n.src,
    alt: n.getAttribute('alt') || undefined,
  }));
  return { images, indexOf: (img: HTMLImageElement) => Math.max(0, nodes.indexOf(img)) };
}

/** Zoom bounds and the step one button press / one key press takes. */
const MIN_SCALE = 1;
const MAX_SCALE = 8;
const STEP = 1.5;
/** Where a double-click on a fitted image zooms to. */
const DOUBLE_CLICK_SCALE = 2.5;
/** Pointer travel (px) after which a press counts as a drag, not a click. */
const DRAG_SLOP = 4;

export interface View {
  scale: number;
  x: number;
  y: number;
  /** Ease into this view (buttons, double-click) — off for wheel/drag, which track the hand. */
  animate: boolean;
}

const FIT: View = { scale: 1, x: 0, y: 0, animate: true };
const clamp = (n: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, n));

/**
 * `v` rescaled to `next` with screen point `at` (default: the centre) held still.
 * Back at 1× it re-centres — a fitted picture has nowhere to be but the middle.
 */
export function zoomView(
  v: View,
  next: number,
  at: { x: number; y: number } | undefined,
  animate: boolean,
  viewport = { w: window.innerWidth, h: window.innerHeight },
): View {
  const scale = clamp(next);
  if (scale === MIN_SCALE) return { ...FIT, animate };
  const cx = viewport.w / 2;
  const cy = viewport.h / 2;
  const px = at?.x ?? cx;
  const py = at?.y ?? cy;
  const k = scale / v.scale;
  return {
    scale,
    x: px - cx - (px - cx - v.x) * k,
    y: py - cy - (py - cy - v.y) * k,
    animate,
  };
}

/**
 * Zoom + pan for one picture: wheel / trackpad pinch toward the cursor, double-click
 * to toggle, drag to pan once zoomed, two-finger pinch on touch, and +/−/0 keys.
 *
 * The image keeps its fitted layout box and is moved with a CSS transform around
 * its centre — which, because the content layer is a full-screen flex box, is the
 * viewport centre. So a screen point `p` sits over local offset `(p − c − t) / s`,
 * and keeping that point still while the scale changes gives the new translation.
 */
function useZoomPan(resetKey: string) {
  const [view, setView] = useState<View>(FIT);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; mid: { x: number; y: number } } | null>(null);
  // Set once a press has moved far enough to be a drag — the click that follows
  // must then neither close the viewer nor count as half of a double-click.
  const dragged = useRef(false);
  const start = useRef<{ x: number; y: number } | null>(null);

  // A different picture starts fitted.
  useEffect(() => {
    setView(FIT);
  }, [resetKey]);

  /** Scale by `factor`, keeping screen point `at` (default: centre) still. */
  const zoomBy = useCallback(
    (factor: number, at?: { x: number; y: number }, animate = true) =>
      setView((v) => zoomView(v, v.scale * factor, at, animate)),
    [],
  );

  const reset = useCallback(() => setView(FIT), []);

  const onWheel = useCallback(
    (e: WheelEvent) => {
      e.preventDefault();
      // Trackpad pinch arrives as a ctrl-wheel with small deltas; a mouse wheel
      // as large ones. One exponential curve serves both.
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025));
      zoomBy(factor, { x: e.clientX, y: e.clientY }, false);
    },
    [zoomBy],
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) {
      dragged.current = false;
      start.current = { x: e.clientX, y: e.clientY };
    }
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
      dragged.current = true;
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, cur);

    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const ratio = dist / (pinch.current.dist || dist);
      const pan = { x: mid.x - pinch.current.mid.x, y: mid.y - pinch.current.mid.y };
      pinch.current = { dist, mid };
      setView((v) => {
        const moved = { ...v, x: v.x + pan.x, y: v.y + pan.y };
        return zoomView(moved, v.scale * ratio, mid, false);
      });
      return;
    }

    if (start.current && !dragged.current) {
      dragged.current =
        Math.hypot(cur.x - start.current.x, cur.y - start.current.y) > DRAG_SLOP;
    }
    // One finger / the mouse pans — but only a zoomed picture has anywhere to go.
    setView((v) =>
      v.scale > 1 ? { ...v, x: v.x + cur.x - prev.x, y: v.y + cur.y - prev.y, animate: false } : v,
    );
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0) start.current = null;
  };

  const onDoubleClick = (e: { clientX: number; clientY: number }) => {
    if (dragged.current) return;
    setView((v) =>
      v.scale > 1 ? FIT : zoomView(v, DOUBLE_CLICK_SCALE, { x: e.clientX, y: e.clientY }, true),
    );
  };

  return {
    view,
    zoomBy,
    reset,
    onWheel,
    /** True when the last press was a drag/pinch — swallow the click it ends in. */
    wasDrag: () => dragged.current,
    /** Any new press, picture or backdrop, starts out as a click. */
    onPressStart: () => {
      dragged.current = false;
    },
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onDoubleClick,
    },
  };
}

function LightboxOverlay({
  state,
  onIndex,
  onClose,
}: {
  state: LightboxState;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const { images, index } = state;
  const count = images.length;
  const many = count > 1;
  const current = images[index];
  const zoom = useZoomPan(`${index}:${current.src}`);
  const zoomed = zoom.view.scale > 1;

  // The wheel listener must be non-passive to stop the page behind from
  // scrolling, which React's onWheel can't promise — so bind it by hand.
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const { onWheel } = zoom;
  useEffect(() => {
    if (!content) return;
    content.addEventListener('wheel', onWheel, { passive: false });
    return () => content.removeEventListener('wheel', onWheel);
  }, [content, onWheel]);

  /**
   * Where focus — and the caret — was when the viewer opened, captured during
   * this first render, before Radix's focus scope moves it away.
   *
   * A modal Radix dialog deliberately hands focus back to its *trigger* on close,
   * and a viewer opened imperatively has none, so focus would land on `<body>`:
   * zoom an image while writing and the next keystroke goes nowhere. Restoring the
   * range as well as the element is what makes a contenteditable resume mid-word.
   */
  // `undefined` = not captured yet; `null` = nothing worth restoring. Anything
  // else and a re-render would re-read focus, which by then is the viewer's own.
  const restore = useRef<{ el: HTMLElement; range: Range | null } | null | undefined>(undefined);
  if (restore.current === undefined) {
    const el = document.activeElement as HTMLElement | null;
    const selection = window.getSelection();
    const inside =
      selection && selection.rangeCount > 0 && el?.contains?.(selection.anchorNode as Node);
    restore.current =
      el && el !== document.body
        ? { el, range: inside ? selection.getRangeAt(0).cloneRange() : null }
        : null;
  }

  const go = useCallback(
    (delta: number) => onIndex((index + delta + count) % count),
    [index, count, onIndex],
  );

  // Arrow-key navigation and +/−/0 zoom (Esc is handled by the Radix dialog).
  const { zoomBy, reset } = zoom;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomBy(STEP);
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomBy(1 / STEP);
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        reset();
        return;
      }
      if (!many) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        go(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        go(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [many, go, zoomBy, reset]);

  const chrome =
    'grid place-items-center rounded-full bg-white/10 text-white backdrop-blur transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60';

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        {/* The content layer fills the screen and is transparent; clicking it
            (the backdrop around the image) closes the viewer, while clicks on the
            image or the chrome stop there. */}
        <DialogPrimitive.Content
          ref={setContent}
          aria-describedby={undefined}
          onPointerDownCapture={zoom.onPressStart}
          // A pan that ends off the picture still fires a click on the backdrop —
          // that is the end of a drag, not a request to close.
          onClick={() => {
            if (!zoom.wasDrag()) onClose();
          }}
          onCloseAutoFocus={(e) => {
            const saved = restore.current;
            if (!saved?.el.isConnected) return; // nothing to go back to
            // Radix's own handler is skipped once this one prevents the default.
            e.preventDefault();
            saved.el.focus({ preventScroll: true });
            if (!saved.range) return;
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(saved.range);
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 focus:outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 sm:p-10"
        >
          <DialogPrimitive.Title className="sr-only">
            {current.alt || t('lightbox.title')}
          </DialogPrimitive.Title>

          <img
            src={current.src}
            alt={current.alt || ''}
            draggable={false}
            onClick={(e) => e.stopPropagation()}
            {...zoom.handlers}
            style={{
              transform: `translate(${zoom.view.x}px, ${zoom.view.y}px) scale(${zoom.view.scale})`,
              transition: zoom.view.animate ? 'transform 180ms ease-out' : 'none',
            }}
            className={`max-h-full max-w-full touch-none select-none rounded-md object-contain shadow-2xl will-change-transform ${
              zoomed ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
            }`}
          />

          {/* Zoom controls. Bottom-left, clear of the centred counter. */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="fixed bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-white/10 p-1 text-white backdrop-blur sm:bottom-5 sm:left-5 sm:translate-x-0"
          >
            <button
              type="button"
              aria-label={t('lightbox.zoomOut')}
              title={t('lightbox.zoomOut')}
              disabled={!zoomed}
              onClick={() => zoom.zoomBy(1 / STEP)}
              className={`size-8 disabled:opacity-40 ${chrome}`}
            >
              <ZoomOut className="size-4" />
            </button>
            <button
              type="button"
              aria-label={t('lightbox.resetZoom')}
              title={t('lightbox.resetZoom')}
              onClick={zoom.reset}
              className="min-w-14 rounded-full px-2 py-1 text-center text-xs font-medium tabular-nums transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              {Math.round(zoom.view.scale * 100)}%
            </button>
            <button
              type="button"
              aria-label={t('lightbox.zoomIn')}
              title={t('lightbox.zoomIn')}
              disabled={zoom.view.scale >= MAX_SCALE}
              onClick={() => zoom.zoomBy(STEP)}
              className={`size-8 disabled:opacity-40 ${chrome}`}
            >
              <ZoomIn className="size-4" />
            </button>
          </div>

          <button
            type="button"
            aria-label={t('lightbox.close')}
            onClick={onClose}
            className={`fixed right-3 top-3 size-10 sm:right-5 sm:top-5 ${chrome}`}
          >
            <X className="size-5" />
          </button>

          {many && (
            <>
              <button
                type="button"
                aria-label={t('lightbox.prev')}
                onClick={(e) => {
                  e.stopPropagation();
                  go(-1);
                }}
                className={`fixed left-3 top-1/2 size-11 -translate-y-1/2 sm:left-5 ${chrome}`}
              >
                <ChevronLeft className="size-6" />
              </button>
              <button
                type="button"
                aria-label={t('lightbox.next')}
                onClick={(e) => {
                  e.stopPropagation();
                  go(1);
                }}
                className={`fixed right-3 top-1/2 size-11 -translate-y-1/2 sm:right-5 ${chrome}`}
              >
                <ChevronRight className="size-6" />
              </button>
              <div className="fixed bottom-16 left-1/2 -translate-x-1/2 rounded-full bg-white/10 px-3 py-1 text-sm font-medium text-white backdrop-blur sm:bottom-5">
                {index + 1} / {count}
              </div>
            </>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export type LightboxNode = ReactNode;
