"use client";

import { useLayoutEffect, useRef } from "react";
import type { DielineGeometry } from "@packaging/dieline-engine";
import { dragArtwork } from "@/lib/artwork-drag";
import type { ArtworkFit } from "@/lib/product-images";
import type { FlatArtwork } from "./artwork-texture";

/** The artwork on the flat sheet of a box, with the panels of that box. */
export interface FlatSheet {
  readonly art: FlatArtwork;
  readonly geo: DielineGeometry;
}

/** The map is as wide as its sheet asks for, up to this size, px. */
const MOST = { width: 420, height: 224 } as const;

/**
 * The flat box with the artwork on it, to drag the artwork to its place. What is beside the panels is faint: it is not seen on the box.
 * The sliders next to it do the same with the keyboard.
 */
export function ArtworkMap({ flat, fit, disabled, onFit, onDone }: { flat: FlatSheet; fit: ArtworkFit; disabled: boolean; /** While it is dragged. */ onFit: (fit: ArtworkFit) => void; /** When it is let go. */ onDone: (fit: ArtworkFit) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  /** Where the drag began, and where it is now. */
  const drag = useRef<{ x: number; y: number; from: ArtworkFit; now: ArtworkFit; perMm: number; frame: number | null } | null>(null);
  const { art, geo } = flat;
  const { rect } = art;
  const width = Math.min(MOST.width, (MOST.height * rect.width) / rect.height);

  useLayoutEffect(() => {
    const canvas = ref.current;
    const c = canvas?.getContext("2d");
    if (!canvas || !c) return;
    const px = (width * Math.min(3, window.devicePixelRatio || 1)) / rect.width;
    canvas.width = Math.round(rect.width * px);
    canvas.height = Math.round(rect.height * px);
    const panels = new Path2D();
    for (const p of geo.foldTree.panels) {
      for (const loop of [p.polygon, ...(p.holes ?? [])]) {
        loop.forEach((v, i) => panels[i ? "lineTo" : "moveTo"]((v.x - rect.minX) * px, (v.y - rect.minY) * px));
        panels.closePath();
      }
    }
    c.imageSmoothingQuality = "high";
    c.globalAlpha = 0.25;
    c.drawImage(art.canvas, 0, 0, canvas.width, canvas.height);
    c.globalAlpha = 1;
    c.save();
    c.clip(panels, "evenodd");
    c.drawImage(art.canvas, 0, 0, canvas.width, canvas.height);
    c.restore();
    // A dark line on a light one shows on every artwork.
    c.lineJoin = "round";
    for (const [ink, thick] of [["rgba(255,255,255,0.8)", 3], ["rgba(0,0,0,0.75)", 1]] as const) {
      c.strokeStyle = ink;
      c.lineWidth = (thick * canvas.width) / width;
      c.stroke(panels);
    }
  }, [art, geo, rect, width]);

  const end = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (d.frame !== null) cancelAnimationFrame(d.frame);
    onFit(d.now);
    onDone(d.now);
  };

  return (
    <div className="shrink-0 overflow-hidden rounded-lg border bg-background" style={{ width: `min(100%, ${Math.round(width)}px)` }}>
      <canvas
        ref={ref}
        role="img"
        aria-label="The artwork on the flat box. Drag it to move it; the sliders do the same."
        title="Drag the artwork to move it on the box"
        className={`block h-auto w-full touch-none ${disabled ? "opacity-60" : "cursor-grab active:cursor-grabbing"}`}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, from: fit, now: fit, perMm: e.currentTarget.getBoundingClientRect().width / rect.width, frame: null };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          d.now = dragArtwork(d.from, { x: (e.clientX - d.x) / d.perMm, y: (e.clientY - d.y) / d.perMm }, art.picture, art.repeats);
          // Once per picture on the screen: the 3D box is dressed again each time.
          d.frame ??= requestAnimationFrame(() => {
            d.frame = null;
            onFit(d.now);
          });
        }}
        onPointerUp={end}
        onPointerCancel={end}
      />
    </div>
  );
}
