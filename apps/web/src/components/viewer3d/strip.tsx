"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { SceneCorner } from "@/lib/scene-tools";

/**
 * Shared by the tools of a 3D view that open a strip (Camera view, Shadow): each is an icon that expands a strip beside it, towards
 * the middle of the picture, the items sliding in one by one, and out again in reverse when it closes (`cv-*` classes in globals.css).
 * The icon and its strip stand in a `relative` box inside SceneTools, which is the container the strip measures itself against.
 */

/** How long closing takes for a strip of `count` items (the last item leaves first, then the frame closes). Keep in step with globals.css. */
export const stripCloseMs = (count: number) => count * 40 + 360;

/** How far (px) the 3D canvas ends above the bottom of the parent of `box`: the height of a control bar under the picture. */
export function useCanvasBottom(box: React.RefObject<HTMLElement | null>): number {
  const [bottom, setBottom] = useState(0);
  useEffect(() => {
    // The canvas is added by the 3D view's own effect, which runs before this one (it comes first in the parent).
    const parent = box.current?.parentElement;
    const canvas = parent?.querySelector("canvas");
    if (!parent || !canvas) return;
    const measure = () => setBottom(Math.max(0, Math.round(parent.getBoundingClientRect().bottom - canvas.getBoundingClientRect().bottom)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(parent);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [box]);
  return bottom;
}

/**
 * Open / closed state of such a strip. `open` is what the user wants; `shown` keeps the strip on screen while it plays its closing
 * motion. A click outside (or Escape) closes it, so opening one tool closes the other; one that is open from the start (`startOpen`)
 * closes only with its button.
 */
export function useStrip(count: number, startOpen = false) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(startOpen);
  const [shown, setShown] = useState(startOpen);
  const timer = useRef<number | null>(null);
  const closeMs = stripCloseMs(count);
  const toggle = useCallback(
    (next: boolean) => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      setOpen(next);
      if (next) setShown(true);
      else
        timer.current = window.setTimeout(() => {
          timer.current = null;
          setShown(false);
        }, closeMs);
    },
    [closeMs],
  );
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  useEffect(() => {
    if (!open || startOpen) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) toggle(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      toggle(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open, startOpen, toggle]);
  return { box, open, shown, toggle };
}

/** Class and animation delay of item `i` of `count`: in from the side of the icon one by one while opening, out last-first while closing. */
export function stripItem(open: boolean, i: number, count: number): { className: string; style: CSSProperties } {
  return { className: open ? "cv-item" : "cv-item-out", style: { animationDelay: open ? `${80 + i * 55}ms` : `${(count - 1 - i) * 40}ms` } };
}

export const atRight = (corner: SceneCorner) => corner.endsWith("right");
export const atBottom = (corner: SceneCorner) => corner.startsWith("bottom");

/** Beside the icon, on the side of the middle of the picture. */
export const beside = (corner: SceneCorner) => (atRight(corner) ? "right-[calc(100%+var(--tool-gap))]" : "left-[calc(100%+var(--tool-gap))]");

/**
 * The frame of the strip: where it stands, and the classes for its opening / closing motion. The first item is the one next to the icon.
 * It leaves the corner on the other side free; on a narrow picture it scrolls.
 */
export const stripFrame = (open: boolean, corner: SceneCorner) =>
  `${open ? "cv-strip" : "cv-strip-out"} ${atRight(corner) ? "cv-from-right flex-row-reverse" : ""} absolute ${beside(corner)} ${atBottom(corner) ? "bottom-0" : "top-0"} z-20 flex w-max max-w-[calc(100cqw-2*var(--tool)-4*var(--tool-gap))] items-center gap-0.5 overflow-x-auto rounded-lg border bg-background/95 p-0.5 shadow-lg backdrop-blur`;
