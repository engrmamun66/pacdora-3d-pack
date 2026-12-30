"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { WatermarkSpec } from "@packaging/dieline-engine";
import { STYLE } from "@packaging/render-svg";
import { stackPieces, type PieceDrawing, type PieceKind } from "@packaging/svg-import";
import { RangeSlider } from "@/components/ui/range-slider";
import { LAYER_ORDER, PIECE_LOOK, layerOf, layoutStacks, linesPath, pieceHolds, surfacePath } from "@/lib/split-view";
import { fmtSize } from "./info-math";
import { SheetCanvas } from "./sheet-canvas";
import type { Unit } from "./units";

/** The pieces of a split template by the part of the box they belong to; numbers as in the drawing. The one under the mouse is lit on the sheet. */
export function PieceList({ pieces, unit, lit, onLit }: { pieces: readonly PieceDrawing[]; unit: Unit; lit: number | null; onLit: (i: number | null) => void }) {
  const groups = [...new Set(pieces.map((p) => p.group))];
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <section key={g} aria-label={g}>
          <h3 className="mb-1 text-sm font-medium">{g}</h3>
          <ul className="-mx-2 flex flex-col">
            {pieces.map((p, i) => p.group !== g ? null : (
              <li key={i} onPointerEnter={() => onLit(i)} onPointerLeave={() => onLit(null)} className={`flex gap-2.5 rounded-lg px-2 py-1.5 ${lit === i ? "bg-primary/10" : ""}`}>
                <span className="mt-px grid size-5 shrink-0 place-items-center rounded-md text-[11px] font-semibold text-white tabular-nums" style={{ background: PIECE_LOOK[p.kind].color }}>{i + 1}</span>
                <span className="min-w-0 text-xs">
                  <span className="block font-medium">{PIECE_LOOK[p.kind].label}</span>
                  <span className="block text-muted-foreground">{p.name}</span>
                  <span className="block text-muted-foreground tabular-nums">{fmtSize([Math.round(p.w * 10) / 10, Math.round(p.h * 10) / 10], unit)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const LINE = { fill: "none", strokeWidth: 1, vectorEffect: "non-scaling-stroke", strokeLinejoin: "round" } as const;

/**
 * Merged view of a split template: the papers and boards of each part of the box laid on each other, seen from the inside. The slider pulls
 * the layers apart. A piece that does not lie flat on another one (a strip around the walls, a ribbon) is shown on its own.
 */
export function MergedView({ pieces, thickness, watermark, lit = null, onLit, onReady, wheelZoom = true }: {
  pieces: readonly PieceDrawing[];
  /** Of the boards, mm; the usual 2 when absent. */
  thickness?: number;
  watermark?: WatermarkSpec | null;
  /** The piece that is lit, by its number (from 0). */
  lit?: number | null;
  /** Called with the piece under the mouse. */
  onLit?: (i: number | null) => void;
  /** Called once the view is on the screen. */
  onReady?: () => void;
  wheelZoom?: boolean;
}) {
  const [merged, setMerged] = useState(100);
  const [hidden, setHidden] = useState<readonly PieceKind[]>([]);
  const [toggles, setToggles] = useState({ bleed: true });
  const { cells, width, height } = useMemo(() => layoutStacks(stackPieces(pieces, thickness)), [pieces, thickness]);
  const ready = useRef(onReady);
  useEffect(() => {
    let id = requestAnimationFrame(() => (id = requestAnimationFrame(() => ready.current?.())));
    return () => cancelAnimationFrame(id);
  }, []);
  const kinds = LAYER_ORDER.filter((k) => pieces.some((p) => p.kind === k));
  const alone = cells.some((c) => c.stack.pieces.length === 1);
  const apart = 1 - merged / 100;
  const numberOf = (p: PieceDrawing) => pieces.indexOf(p) + 1;

  /** The piece on top at a point of the picture. */
  const pieceAt = (pt: { x: number; y: number }) => {
    for (const c of cells) {
      for (const q of [...c.stack.pieces].reverse()) {
        const shift = layerOf(q.piece.kind) * apart;
        if (!hidden.includes(q.piece.kind) && pieceHolds(q.piece, pt.x - (c.x - c.box.x) - q.x - c.step.x * shift, pt.y - (c.y - c.box.y) - q.y - c.step.y * shift)) return numberOf(q.piece) - 1;
      }
    }
    return null;
  };

  const picture = (
    <svg aria-label="The pieces laid on each other" role="img" viewBox={`0 0 ${width} ${height}`} className="absolute inset-0 size-full">
      {cells.map((c, ci) => (
        <g key={ci} transform={`translate(${c.x - c.box.x} ${c.y - c.box.y})`}>
          {c.stack.pieces.map((q) => {
            const i = numberOf(q.piece) - 1;
            const shift = layerOf(q.piece.kind) * apart;
            const color = PIECE_LOOK[q.piece.kind].color;
            return hidden.includes(q.piece.kind) ? null : (
              <g key={i} style={{ transform: `translate(${q.x + c.step.x * shift}px, ${q.y + c.step.y * shift}px)` }} className="transition-transform duration-200 ease-out motion-reduce:transition-none">
                <path d={surfacePath(q.piece)} fill={lit === i ? "#2f6bff" : color} fillOpacity={lit === i ? 0.35 : 0.26} fillRule="evenodd" />
                {toggles.bleed ? <path d={linesPath(q.piece.bleed)} {...LINE} stroke={STYLE.bleed.stroke} strokeDasharray="3 3" /> : null}
                <path d={linesPath(q.piece.crease)} {...LINE} stroke={STYLE.crease.stroke} strokeDasharray="6 3" />
                <path d={linesPath(q.piece.cut)} {...LINE} stroke={STYLE.cut.stroke} />
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-5 gap-y-1.5 border-b bg-background px-4 py-2 text-xs max-lg:order-last max-lg:border-t max-lg:border-b-0">
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={() => setMerged(0)} className={merged === 0 ? "font-medium" : "text-muted-foreground hover:text-foreground"}>Apart</button>
          <RangeSlider min={0} max={100} step={1} value={merged} onChange={(e) => setMerged(Number(e.target.value))} aria-label="Pull the layers apart or lay them on each other" className="w-36" />
          <button type="button" onClick={() => setMerged(100)} className={merged === 100 ? "font-medium" : "text-muted-foreground hover:text-foreground"}>Merged</button>
        </div>
        {kinds.map((k) => (
          <label key={k} className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={!hidden.includes(k)} onChange={(e) => setHidden(e.target.checked ? hidden.filter((x) => x !== k) : [...hidden, k])} />
            <span aria-hidden className="size-2.5 rounded-sm" style={{ background: PIECE_LOOK[k].color }} />
            {PIECE_LOOK[k].label}
          </label>
        ))}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <SheetCanvas
          key={`${width}x${height}`}
          bounds={{ width, height }}
          picture={picture}
          labels={cells.map((c) => ({
            x: c.x,
            y: c.y,
            w: c.box.w,
            text: `${c.stack.name} (${c.stack.pieces.map((q) => numberOf(q.piece)).sort((a, b) => a - b).join(" + ")})`,
            lit: lit !== null && c.stack.pieces.some((q) => numberOf(q.piece) === lit + 1),
          }))}
          watermark={watermark === undefined ? undefined : (watermark?.text ?? "")}
          {...(watermark ? { watermarkStyle: watermark } : {})}
          toggles={toggles}
          toggleDefs={pieces.some((p) => p.bleed.length > 0) ? [{ key: "bleed", label: "Bleed" }] : []}
          onToggles={setToggles}
          legend={[{ label: "Cut", color: STYLE.cut.stroke }, { label: "Crease", color: STYLE.crease.stroke, dashed: true }, ...(toggles.bleed ? [{ label: "Bleed", color: STYLE.bleed.stroke, dashed: true }] : [])]}
          wheelZoom={wheelZoom}
          {...(onLit ? { onHoverMm: (pt: { x: number; y: number } | null) => onLit(pt && pieceAt(pt)) } : {})}
          clearBottom={56}
        />
        {alone ? <p className="pointer-events-none absolute right-4 bottom-4 max-w-56 text-right text-xs text-muted-foreground max-lg:hidden">Pieces that do not lie flat on another one stand alone.</p> : null}
      </div>
    </div>
  );
}
