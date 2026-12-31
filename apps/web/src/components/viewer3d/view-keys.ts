"use client";

/**
 * Keyboard shortcuts of the 3D views: which view on the page takes a key, and the zoom keys.
 * With several 3D views on the page, the one under the mouse takes the key, else the biggest one on the screen.
 */

/** A 3D view that listens to keys: `el` is its frame, used to find the one under the mouse. */
export interface KeyView {
  el: () => HTMLElement | null;
}

const pointer = { x: -1, y: -1 };
const onPointer = (e: PointerEvent) => { pointer.x = e.clientX; pointer.y = e.clientY; };

const under = (r: DOMRect) => pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom;

/** Which view takes the key: under the mouse, else (unless `overOnly`) the largest one that is on screen, and not behind an open dialog. */
function pick<T extends KeyView>(views: ReadonlySet<T>, overOnly: boolean): T | null {
  const dialog = document.querySelector<HTMLElement>('[role="dialog"], dialog[open]');
  let best: { view: T; score: number } | null = null;
  for (const view of views) {
    const el = view.el();
    if (!el || el.closest("[inert], [aria-hidden='true']")) continue;
    if (dialog && !dialog.contains(el)) continue;
    const r = el.getBoundingClientRect();
    const w = Math.min(r.right, window.innerWidth) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
    if (w <= 0 || h <= 0 || (overOnly && !under(r))) continue;
    const score = (under(r) ? 1e12 : 0) + w * h;
    if (!best || score > best.score) best = { view, score };
  }
  return best?.view ?? null;
}

/**
 * One shortcut (or a group of them) for all the views of the page. `onKey` gets every key that nothing else on the page has used, and
 * `view()` finds the view it is for. With `overFirst`, the view under the mouse gets the key before the rest of the page: for keys that
 * something else with the focus (the flat sheet) uses as well. Returns the way to add a view, which returns the way to take it off again.
 */
export function viewKeys<T extends KeyView>(onKey: (e: KeyboardEvent, view: () => T | null) => void, { overFirst = false } = {}): (view: T) => () => void {
  const views = new Set<T>();
  const later = (e: KeyboardEvent) => {
    if (!e.defaultPrevented) onKey(e, () => pick(views, false));
  };
  const first = (e: KeyboardEvent) => {
    onKey(e, () => pick(views, true));
    if (e.defaultPrevented) e.stopPropagation();
  };
  return (view) => {
    if (views.size === 0) {
      window.addEventListener("keydown", later);
      if (overFirst) window.addEventListener("keydown", first, true);
      window.addEventListener("pointermove", onPointer, { passive: true });
    }
    views.add(view);
    return () => {
      views.delete(view);
      if (views.size > 0) return;
      window.removeEventListener("keydown", later);
      window.removeEventListener("keydown", first, true);
    };
  };
}

/** Plus and minus, also without Shift: "=" and "_" are on the same keys. 1 = closer, -1 = further away, 0 = another key. With Ctrl, Cmd or Alt they are not ours (the browser's own zoom, the flat sheet of the editor). */
export function zoomKey(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">): 1 | -1 | 0 {
  if (e.ctrlKey || e.metaKey || e.altKey) return 0;
  return e.key === "+" || e.key === "=" ? 1 : e.key === "-" || e.key === "_" ? -1 : 0;
}

/** How much one press zooms, and how much a second of holding the key (natural logarithm: 0.7 = about twice). */
const PRESS = 0.16;
const PER_SECOND = 1.1;

/** Turns presses of the zoom keys into amounts to zoom by. A held key repeats at the speed set in the computer, so the time between two repeats counts, not their number. */
export function zoomAmounts() {
  let last = 0;
  return (by: 1 | -1, repeat: boolean, now: number): number => {
    const gap = Math.min(0.12, Math.max(0, (now - last) / 1000));
    last = now;
    return by * (repeat ? gap * PER_SECOND : PRESS);
  };
}

/** How much of what is left to zoom is done in a frame that took `dt` ms: quick at first, then settling. */
export const zoomEase = (dt: number): number => 1 - Math.exp(-dt / 70);
