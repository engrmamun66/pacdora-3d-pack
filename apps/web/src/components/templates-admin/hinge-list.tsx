"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ChevronDown, ChevronUp, GripVertical } from "lucide-react";
import type { FoldRow } from "@/lib/fold-edit";

const field = "h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
const COLS = "grid grid-cols-[2.25rem_minmax(6rem,1fr)_6.5rem_6rem_minmax(5.5rem,170px)_minmax(9rem,1.2fr)] items-center";
/** The same without the Kind column. */
const COLS_PLAIN = "grid grid-cols-[2.25rem_minmax(6rem,1fr)_6.5rem_6rem_minmax(9rem,1.2fr)] items-center";
const SETTLE_MS = 180;
/** How long a row takes to glide to its new place when the order changes (arrows, typed step, keys). */
const GLIDE_MS = 320;

type Drag = {
  /** Key of the row. */
  id: string;
  from: number;
  over: number;
  dy: number;
  settling: boolean;
  /** Row positions measured when the drag started (px, inside the list). */
  tops: number[];
  heights: number[];
};

const MAX_STEP = 100;

/**
 * The step number as a typeable field. The row moves to its new place only when the number is
 * committed (Enter or leaving the field), so it does not jump away while the admin is typing.
 */
function StepInput({ value, label, onCommit }: { value: number; label: string; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Math.round(Number(draft));
    setDraft(null);
    if (draft.trim() !== "" && Number.isFinite(n)) {
      const v = Math.min(MAX_STEP, Math.max(1, n));
      if (v !== value) onCommit(v);
    }
  };
  return (
    <input
      aria-label={label}
      className="h-6 w-10 rounded border border-input bg-background text-center text-sm tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      type="number"
      min={1}
      max={MAX_STEP}
      step={1}
      inputMode="numeric"
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

const sign = (h: FoldRow) => (h.angleDeg < 0 ? -1 : 1);

/**
 * The folds in the order they happen: a row per fold line, or a row per fold for a line that folds in several steps. Grab the handle on the left and drag a row to
 * change the order: the other rows slide out of the way, and the step numbers are renumbered
 * on drop. The handle also works with the arrow keys.
 */
export function HingeList({
  hinges,
  label,
  selectedId,
  onSelect,
  onSetHinge,
  onMove,
  kinds,
  kindOf,
  onKind,
}: {
  /** Already sorted by step. */
  hinges: readonly FoldRow[];
  label: (panelId: string) => string;
  /** The selected fold line: all its rows are lit. */
  selectedId: string | null;
  /** A row was clicked; null = the selected one again, so nothing is selected any more. */
  onSelect: (id: string | null) => void;
  /** Change one row (its key, see FoldRow). */
  onSetHinge: (key: string, patch: { angleDeg?: number; order?: number }) => void;
  /** Move a row (its key) to this position (0-based). */
  onMove: (key: string, toIndex: number) => void;
  /** The kinds a panel can have (the "Kind" column; none = no such column), the kind of a panel, and a change of it. */
  kinds: readonly { value: string; label: string }[];
  kindOf: (panelId: string) => string;
  onKind: (panelId: string, kind: string) => void;
}) {
  const cols = kinds.length > 0 ? COLS : COLS_PLAIN;
  const [drag, setDrag] = useState<Drag | null>(null);
  const rows = useRef(new Map<string, HTMLElement>());
  const startY = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Where each row was after the last render, and whether the next change of place was already shown by a drag. */
  const lastTops = useRef(new Map<string, number>());
  const dragShown = useRef(false);

  // When the order changes (a step arrow, a typed step, the arrow keys), every row that moved glides from where it was
  // to where it is now, instead of jumping. A drag already animated its own move, so that one is only noted.
  useLayoutEffect(() => {
    if (drag) return;
    const calm = dragShown.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    dragShown.current = false;
    const next = new Map<string, number>();
    for (const h of hinges) {
      const el = rows.current.get(h.key);
      if (!el) continue;
      const top = el.offsetTop;
      next.set(h.key, top);
      const was = lastTops.current.get(h.key);
      if (!calm && was !== undefined && was !== top && typeof el.animate === "function") {
        el.animate([{ transform: `translateY(${was - top}px)`, zIndex: 1 }, { transform: "translateY(0)", zIndex: 1 }], { duration: GLIDE_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      }
    }
    lastTops.current = next;
  });

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const begin = (e: PointerEvent<HTMLButtonElement>, row: FoldRow, from: number) => {
    if (e.button !== 0 || drag) return;
    const els = hinges.map((h) => rows.current.get(h.key));
    if (els.some((el) => !el)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    startY.current = e.clientY;
    setDrag({ id: row.key, from, over: from, dy: 0, settling: false, tops: els.map((el) => el!.offsetTop), heights: els.map((el) => el!.offsetHeight) });
    onSelect(row.id);
  };

  const move = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag || drag.settling) return;
    const { from, tops, heights } = drag;
    const last = hinges.length - 1;
    const minDy = tops[0]! - tops[from]!;
    const maxDy = tops[last]! + heights[last]! - heights[from]! - tops[from]!;
    const dy = Math.min(maxDy, Math.max(minDy, e.clientY - startY.current));
    const center = tops[from]! + dy + heights[from]! / 2;
    let over = from;
    for (let j = 0; j < hinges.length; j++) {
      const mid = tops[j]! + heights[j]! / 2;
      if (j > from && center >= mid) over = Math.max(over, j);
      if (j < from && center <= mid) over = Math.min(over, j);
    }
    // Rows differ by a pixel or so (the last has no bottom border): at the ends of the list, go all the way.
    if (dy >= maxDy - 2) over = last;
    else if (dy <= minDy + 2) over = 0;
    setDrag({ ...drag, dy, over });
  };

  const end = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag || drag.settling) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const { id, from, over, tops, heights } = drag;
    const slot = over > from ? tops[over]! + heights[over]! - heights[from]! - tops[from]! : over < from ? tops[over]! - tops[from]! : 0;
    setDrag({ ...drag, dy: slot, settling: true });
    timer.current = setTimeout(() => {
      timer.current = null;
      dragShown.current = true;
      setDrag(null);
      if (over !== from) onMove(id, over);
    }, SETTLE_MS);
  };

  const keys = (e: KeyboardEvent<HTMLButtonElement>, row: FoldRow, i: number) => {
    if (e.key === "ArrowUp" && i > 0) onMove(row.key, i - 1);
    else if (e.key === "ArrowDown" && i < hinges.length - 1) onMove(row.key, i + 1);
    else return;
    e.preventDefault();
    onSelect(row.id);
  };

  const shiftOf = (i: number): number => {
    if (!drag) return 0;
    const h = drag.heights[drag.from]!;
    if (drag.from < drag.over && i > drag.from && i <= drag.over) return -h;
    if (drag.from > drag.over && i >= drag.over && i < drag.from) return h;
    return 0;
  };

  return (
    <div className="overflow-x-auto rounded-xl border">
      <div className="min-w-[600px]">
        <div className={`${cols} gap-x-1 border-b bg-muted/40 px-1 py-2 text-xs font-medium text-muted-foreground`}>
          <span className="sr-only">Drag to reorder</span>
          <span aria-hidden />
          <span className="px-1">Fold</span>
          <span className="px-1">Step</span>
          <span className="px-1">Angle</span>
          {kinds.length > 0 ? <span className="px-1">Kind</span> : null}
          <span className="px-1">Direction</span>
        </div>
        <ul aria-label="Fold lines, in folding order" className="relative">
          {hinges.map((h, i) => {
            const dragging = drag?.id === h.key;
            // A line that folds in several steps says which fold this row is, also to screen readers.
            const nth = h.of > 1 ? `, fold ${h.at + 1} of ${h.of}` : "";
            const selected = selectedId === h.id;
            const style = dragging
              ? { transform: `translateY(${drag.dy}px)`, transition: drag.settling ? `transform ${SETTLE_MS}ms ease-out` : "none" }
              : { transform: `translateY(${shiftOf(i)}px)`, transition: drag ? `transform ${SETTLE_MS}ms ease-out` : "none" };
            return (
              <li
                key={h.key}
                data-hinge-row={h.key}
                ref={(el) => {
                  if (el) rows.current.set(h.key, el);
                  else rows.current.delete(h.key);
                }}
                style={style}
                className={`${cols} relative gap-x-1 border-b bg-background px-1 py-1.5 last:border-b-0 motion-reduce:!transition-none ${selected ? "bg-primary/10 ring-1 ring-inset ring-primary/40" : ""} ${dragging ? "z-10 rounded-lg border shadow-lg ring-2 ring-primary/40" : ""}`}
              >
                <button
                  type="button"
                  aria-label={`Move ${label(h.parentId)} to ${label(h.childId)}${nth} in the folding order. Drag, or use the up and down arrow keys. Now step ${h.order}, position ${i + 1} of ${hinges.length}.`}
                  title="Drag to change the folding order"
                  className={`grid size-8 touch-none select-none place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
                  onPointerDown={(e) => begin(e, h, i)}
                  onPointerMove={move}
                  onPointerUp={end}
                  onPointerCancel={end}
                  onKeyDown={(e) => keys(e, h, i)}
                >
                  <GripVertical className="size-4" aria-hidden />
                </button>
                <button type="button" aria-pressed={selected} title={selected ? "Click again to stop showing this panel" : "Show this panel on the sheet and in the 3D view"} className="px-1 text-left text-sm hover:underline" onClick={() => onSelect(selected ? null : h.id)}>
                  {label(h.childId)}
                  {h.of > 1 ? <span className="ml-1.5 text-xs whitespace-nowrap text-muted-foreground" title="This panel folds in several steps. The angle is where it is after this one.">fold {h.at + 1} of {h.of}</span> : null}
                </button>
                <span className="flex items-center gap-1 px-1">
                  <button type="button" aria-label={`Fold ${label(h.childId)}${nth} earlier`} className="grid size-6 place-items-center rounded border hover:bg-muted disabled:opacity-40" disabled={h.order <= 1} onClick={() => onSetHinge(h.key, { order: h.order - 1 })}><ChevronUp className="size-3.5" /></button>
                  <StepInput value={h.order} label={`Step of ${label(h.parentId)} to ${label(h.childId)}${nth}`} onCommit={(n) => onSetHinge(h.key, { order: n })} />
                  <button type="button" aria-label={`Fold ${label(h.childId)}${nth} later`} className="grid size-6 place-items-center rounded border hover:bg-muted disabled:opacity-40" disabled={h.order >= MAX_STEP} onClick={() => onSetHinge(h.key, { order: h.order + 1 })}><ChevronDown className="size-3.5" /></button>
                </span>
                <span className="px-1">
                  <input
                    aria-label={`Angle of ${label(h.parentId)} to ${label(h.childId)}${nth}`}
                    className={`${field} w-16`}
                    type="number"
                    min={h.of > 1 ? 0 : 1}
                    max={180}
                    step={1}
                    value={Math.abs(h.angleDeg)}
                    onChange={(e) => {
                      // 0 (flat again) is an angle only for a line that folds in several steps.
                      const typed = Math.round(Number(e.target.value));
                      const v = h.of > 1 && e.target.value.trim() !== "" && typed === 0 ? 0 : Math.min(180, Math.max(1, typed || 90));
                      onSetHinge(h.key, { angleDeg: sign(h) * v || 0 });
                    }}
                  />
                  <span className="ml-1 text-xs text-muted-foreground">°</span>
                </span>
                {kinds.length > 0 ? (
                  <span className="px-1">
                    <select aria-label={`Kind of ${label(h.childId)}`} className={`${field} w-full`} value={kindOf(h.childId)} onChange={(e) => onKind(h.childId, e.target.value)}>
                      {kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                    </select>
                  </span>
                ) : null}
                <span className="px-1">
                  <select aria-label={`Direction of ${label(h.parentId)} to ${label(h.childId)}${nth}`} className={`${field} w-full`} value={h.angleDeg === 0 ? 0 : sign(h)} onChange={(e) => onSetHinge(h.key, { angleDeg: Number(e.target.value) * (Math.abs(h.angleDeg) || 90) || 0 })}>
                    <option value={1}>Inward (print stays outside)</option>
                    <option value={-1}>Outward (reverse)</option>
                    {h.of > 1 ? <option value={0}>Flat again</option> : null}
                  </select>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
