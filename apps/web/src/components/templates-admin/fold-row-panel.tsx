"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

const field = "h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
/** Angles the buttons under the angle field set at once. */
const QUICK_ANGLES = [45, 90, 135, 180] as const;
const MAX_STEP = 100;

export interface FoldRowPatch {
  order?: number;
  angleDeg?: number;
  /** The kind (role) of the panel that swings. */
  kind?: string;
}

/**
 * A number field that applies each valid number as it is typed. While the box is empty (or being retyped) the
 * typed text stays on screen; leaving the field shows the real value again.
 */
export function LiveNumber({ value, min, max, label, hint, action, onValue }: { value: number; min: number; max: number; label: string; hint?: string; /** A small button right of the label. */ action?: ReactNode; onValue: (n: number) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-0.5 text-xs font-medium">
      <span className="flex items-center gap-1.5">
        <label htmlFor={id}>{label}</label>
        {action}
      </span>
      <input
        id={id}
        className={field}
        type="number"
        min={min}
        max={max}
        step={1}
        inputMode="numeric"
        value={draft ?? String(value)}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Math.round(Number(e.target.value));
          if (e.target.value.trim() !== "" && Number.isFinite(n)) onValue(Math.min(max, Math.max(min, n)));
        }}
        onBlur={() => setDraft(null)}
      />
      {hint ? <span className="text-[11px] font-normal text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

/**
 * One row of the Steps table in a panel that slides in from the left of the window: every column of a fold line
 * (step, angle, kind, direction). There is no Save: each change is applied to that row at once. The page behind stays usable.
 * For a line that folds in several steps it is about one of them (`times`), and that one may also lay the panel flat again.
 */
export function FoldRowPanel({
  rowKey,
  order,
  angleDeg,
  times = null,
  name,
  parentName,
  kinds,
  kind,
  onChange,
  onClose,
}: {
  /** Tells the rows apart, so what is being typed for one does not show in the next. */
  rowKey: string;
  order: number;
  angleDeg: number;
  /** Which of its folds this is (1 = the first) and how many the line has; null = it folds once. */
  times?: { at: number; of: number } | null;
  /** The panel that swings, and the panel it hangs from. */
  name: string;
  parentName: string;
  /** The kinds a panel can have. None = the kind is not asked for (the boards of a split template). */
  kinds: readonly { value: string; label: string; hint?: string }[];
  kind: string;
  onChange: (patch: FoldRowPatch) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  if (typeof document === "undefined") return null;
  const way = Math.sign(angleDeg);
  const sign = way || 1;
  const size = Math.abs(angleDeg);
  // Flat (0) is an angle only on the way from one fold to another: a line that folds once must fold.
  const angles = times ? [0, ...QUICK_ANGLES] : QUICK_ANGLES;
  return createPortal(
    <aside aria-label={`Fold settings of ${name}`} className="row-panel-in fixed inset-y-0 left-0 z-50 flex w-[min(15rem,100vw)] flex-col border-r bg-background text-foreground shadow-2xl">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <h2 className="min-w-0 truncate text-sm font-semibold">Fold: {name}</h2>
        <button type="button" aria-label="Close" title="Close (Esc)" className="rounded p-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={onClose}><X className="size-4" /></button>
      </div>
      <div key={rowKey} className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3 text-xs">
        {/* mt-auto: everything sits at the bottom, near the Quick sort bar. (Not justify-end: in a low window the top could not be scrolled to.) */}
        <p className="mt-auto text-[11px] leading-snug text-muted-foreground">{name} folds along its edge with {parentName}.{times ? ` It folds in ${times.of} steps: this is fold ${times.at} of ${times.of}. The angle is where the panel is after this step.` : ""}</p>
        <LiveNumber label="Step" min={1} max={MAX_STEP} value={order} hint="Lines with the same step fold together." onValue={(n) => onChange({ order: n })} />
        <div className="flex flex-col gap-0.5 text-xs font-medium">
          <span id="fold-direction-label">Direction</span>
          <div role="group" aria-labelledby="fold-direction-label" className="flex gap-1">
            {([[1, "Inward", "Inward: the print stays outside"], [-1, "Outward", "Outward: reverse"]] as const).map(([v, text, tip]) => (
              <button key={v} type="button" aria-pressed={way === v} title={tip} onClick={() => onChange({ angleDeg: v * (size || 90) })} className={`h-7 flex-1 rounded-md border text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${way === v ? "border-black bg-black text-white" : "bg-background hover:bg-muted"}`}>{text}</button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <LiveNumber label="Angle (°)" min={times ? 0 : 1} max={180} value={size} onValue={(n) => onChange({ angleDeg: sign * n || 0 })} />
          <div role="group" aria-label="Set the angle" className="flex gap-1">
            {angles.map((a) => (
              <button key={a} type="button" aria-pressed={size === a} title={a === 0 ? "Flat again: in line with the panel it hangs from" : `Set the angle to ${a}°`} onClick={() => onChange({ angleDeg: sign * a || 0 })} className={`h-7 flex-1 rounded-md border text-xs font-medium tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${size === a ? "border-black bg-black text-white" : "bg-background hover:bg-muted"}`}>{a === 0 ? "Flat" : a}</button>
            ))}
          </div>
        </div>
        {kinds.length > 0 ? (
          <div className="flex flex-col gap-0.5 text-xs font-medium">
            <span id="fold-kind-label">Kind</span>
            <div role="group" aria-labelledby="fold-kind-label" className="flex flex-wrap gap-1">
              {kinds.map((k) => (
                <button key={k.value} type="button" aria-pressed={kind === k.value} title={k.hint ?? k.label} onClick={() => onChange({ kind: k.value })} className={`h-7 rounded-md border px-2 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${kind === k.value ? "border-black bg-black text-white" : "bg-background hover:bg-muted"}`}>{k.label}</button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </aside>,
    document.body,
  );
}
