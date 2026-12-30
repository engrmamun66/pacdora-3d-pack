"use client";

import { useEffect, useRef } from "react";
import type { PaperPattern } from "@/lib/paper-patterns";
import { paintPaper } from "./paper";

/** Drawn when the browser has nothing else to do: the first picture of a texture takes 0.1 to 0.2 s, and the page must not stop for it. */
function whenIdle(draw: () => void): () => void {
  if (typeof window.requestIdleCallback !== "function") {
    const id = window.setTimeout(draw, 80);
    return () => window.clearTimeout(id);
  }
  const id = window.requestIdleCallback(draw, { timeout: 3000 });
  return () => window.cancelIdleCallback(id);
}

/**
 * A piece of a paper pattern seen from close by: 6 px for each mm, whatever the size it is shown in. Plain board colour until it is
 * drawn. `width` and `height` are the pixels of the picture, `className` its size on the page.
 */
export function PaperSwatch({ paper, color, thickness, width, height, className = "" }: { paper: PaperPattern; color: string; thickness: number; width: number; height: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(
    () =>
      whenIdle(() => {
        const c = ref.current?.getContext("2d");
        if (!c) return;
        c.fillStyle = color;
        c.fillRect(0, 0, width, height);
        paintPaper(c, width, height, paper, 6, color, thickness);
      }),
    [paper, color, thickness, width, height],
  );
  return <canvas ref={ref} width={width} height={height} aria-hidden className={`block w-full object-cover ${className}`} style={{ background: color }} />;
}
