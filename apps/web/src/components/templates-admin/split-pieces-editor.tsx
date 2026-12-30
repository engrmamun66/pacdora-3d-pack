"use client";

import { useId, useMemo, useRef, useState } from "react";
import type { WatermarkSpec } from "@packaging/dieline-engine";
import { PIECE_KINDS, pieceDrawings, type DielinePiece, type FlatDielineData, type PieceKind, type SheetPiece } from "@packaging/svg-import";
import { FoldPreview } from "@/components/dielines/side-cards";
import { MergedView } from "@/components/dielines/split-views";
import type { CartonViewHandle } from "@/components/viewer3d/carton-view";
import { fmtSize } from "@/components/dielines/info-math";
import { rigidBox, rigidStops, WRAP_COLOR } from "@/lib/rigid-box";
import { PIECE_LOOK } from "@/lib/split-view";
import { InfoTip } from "./help-tip";

const field = "h-8 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * The pieces of a split template: what each one is and which part of the box it belongs to. Both are guessed from the names in the file.
 * The picture shows how the pieces lie on each other with these choices.
 */
export function SplitPiecesEditor({ on, onToggle, pieces, sheet, flat, onChange, watermark }: {
  on: boolean;
  onToggle: (on: boolean) => void;
  pieces: readonly DielinePiece[];
  /** The same pieces with their areas on the sheet; null = the pieces do not fit the drawing. */
  sheet: readonly SheetPiece[] | null;
  flat: FlatDielineData;
  /** `from` names the piece. */
  onChange: (from: number, change: Partial<Pick<DielinePiece, "kind" | "group">>) => void;
  watermark: WatermarkSpec | null;
}) {
  const listId = useId();
  const drawings = useMemo(() => (sheet ? pieceDrawings(flat, sheet) : []), [flat, sheet]);
  const groups = [...new Set(pieces.map((p) => p.group))];
  const [show, setShow] = useState<"merged" | "3d">("merged");
  const [progress, setProgress] = useState(1);
  const viewRef = useRef<CartonViewHandle>(null);
  const box = useMemo(() => (show === "3d" && drawings.length > 0 ? rigidBox(drawings) : null), [show, drawings]);
  return (
    <div className="flex flex-col gap-4">
      <label className="flex w-fit items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} />
        Split template: {pieces.length} separate pieces
        <InfoTip label="Split template">A box made of pieces that are cut on their own and joined by hand, such as a rigid box with hard boards and papers. Clients see the pieces next to each other and laid on each other. When the boards make a box the system knows (a lid on a base, a tray in a cover), they see it in 3D too. Turn it off for an ordinary carton whose parts only have names.</InfoTip>
      </label>
      {on ? (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
          <ol className="flex max-h-[34rem] flex-col gap-2 overflow-y-auto">
            {pieces.map((p, i) => (
              <li key={p.from} className="flex gap-2.5 rounded-lg border p-2.5">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-md text-[11px] font-semibold text-white" style={{ background: PIECE_LOOK[p.kind].color }}>{i + 1}</span>
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <p className="text-xs">
                    <span className="font-medium">{p.name}</span>
                    {drawings[i] ? <span className="text-muted-foreground"> {fmtSize([Math.round(drawings[i].w * 10) / 10, Math.round(drawings[i].h * 10) / 10], "mm")}</span> : null}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <select aria-label={`What piece ${i + 1} is`} className={field} value={p.kind} onChange={(e) => onChange(p.from, { kind: e.target.value as PieceKind })}>
                      {PIECE_KINDS.map((k) => <option key={k} value={k}>{PIECE_LOOK[k].label}</option>)}
                    </select>
                    <input aria-label={`Part of the box piece ${i + 1} belongs to`} list={listId} className={field} value={p.group} maxLength={60} aria-invalid={!p.group.trim()} onChange={(e) => onChange(p.from, { group: e.target.value })} />
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <datalist id={listId}>{groups.map((g) => <option key={g} value={g} />)}</datalist>
          <div className="flex min-w-0 flex-col gap-2">
            <div role="tablist" aria-label="What to show" className="flex w-fit rounded-lg border p-0.5 text-xs">
              {([["merged", "Merged"], ["3d", "3D"]] as const).map(([id, text]) => (
                <button key={id} type="button" role="tab" aria-selected={show === id} onClick={() => setShow(id)} className="rounded-md px-3 py-1 font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none aria-selected:bg-primary aria-selected:text-primary-foreground">
                  {text}
                </button>
              ))}
            </div>
            <div className={`flex h-[34rem] min-w-0 overflow-hidden rounded-xl ${box ? "" : "border"}`}>
              {drawings.length === 0 ? (
                <p className="m-auto p-6 text-sm text-muted-foreground">The pieces do not fit the drawing any more. Check the line roles.</p>
              ) : show === "merged" ? (
                <MergedView pieces={drawings} watermark={watermark} wheelZoom={false} />
              ) : box ? (
                <FoldPreview large wrapped geo={box.geo} thickness={box.thickness} color={WRAP_COLOR} stops={rigidStops(box)} progress={progress} onProgress={setProgress} watermark={watermark} viewRef={viewRef} />
              ) : (
                <p className="m-auto max-w-sm p-6 text-center text-sm text-muted-foreground">These boards cannot be put together in 3D yet. It works for two trays named as a bottom and a top box, and for a tray with a cover box. Check what each hard board is and the name of its part.</p>
              )}
            </div>
            {box && box.left.length > 0 ? <p className="text-xs text-muted-foreground">Not in the 3D view: {box.left.map((i) => `${i + 1}. ${drawings[i]!.name}`).join(", ")}</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
