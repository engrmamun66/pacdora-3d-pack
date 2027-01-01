"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { FoldSetup, Vec3 } from "@packaging/dieline-engine";
import { setStillShift, stillShift } from "@/lib/assembly-edit";
import { pieceNameOf } from "@/lib/fold-edit";
import { Field, Shift } from "./part-place-panel";

const ROWS: readonly { axis: keyof Vec3; text: string; label: string }[] = [
  { axis: "z", text: "Higher by", label: "Moved up" },
  { axis: "x", text: "Left to right", label: "Moved to the right" },
  { axis: "y", text: "Top to bottom", label: "Moved to the bottom" },
];

/**
 * The place of the part that lies still, in a panel like the one of the other parts (PartPlacePanel). It goes nowhere itself, so all there is
 * to set is how far it is from where the others expect it. Every change is applied at once.
 */
export function StillPlacePanel({ setup, onChange, onClose }: { setup: FoldSetup; onChange: (next: FoldSetup) => void; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  const shift = stillShift(setup);
  if (typeof document === "undefined" || !shift) return null;
  const name = pieceNameOf(setup, setup.rootId);
  return createPortal(
    <aside aria-label={`Where ${name} lies`} className="row-panel-in fixed inset-y-0 left-0 z-50 flex w-[min(17rem,100vw)] flex-col border-r bg-background text-foreground shadow-2xl">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <h2 className="min-w-0 truncate text-sm font-semibold">Place: {name}</h2>
        <button type="button" aria-label="Close" title="Close (Esc)" className="rounded p-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={onClose}><X className="size-4" /></button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-xs">
        <p className="mt-auto leading-snug text-muted-foreground">It lies still and the other parts go to it. 0 is where they expect it.</p>
        {ROWS.map((r) => <Field key={r.axis} label={r.text}><Shift label={r.label} value={shift[r.axis]} onChange={(n) => onChange(setStillShift(setup, { [r.axis]: n }))} /></Field>)}
      </div>
    </aside>,
    document.body,
  );
}
