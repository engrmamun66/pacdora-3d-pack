"use client";

import { useState } from "react";
import type { FoldSetup, Vec3 } from "@packaging/dieline-engine";
import { goes, setStillShift, stillShift } from "@/lib/assembly-edit";
import { pieceNameOf } from "@/lib/fold-edit";
import { Field, placeButton, PlaceAside, PlaceControls, Shift } from "./part-place-panel";

const ROWS: readonly { axis: keyof Vec3; text: string; label: string }[] = [
  { axis: "z", text: "Higher by", label: "Moved up" },
  { axis: "x", text: "Left to right", label: "Moved to the right" },
  { axis: "y", text: "Top to bottom", label: "Moved to the bottom" },
];

/**
 * The place of a part that has to lie still, because the box would be turned over on any of the others (letMove gives null: a bottom under a
 * lid). It can be moved against the others. How the box goes together is set in a part that goes to it, so those settings are here too.
 */
export function StillPlacePanel({ setup, picking, stepOf, onPicking, onStep, onChange, onMain, onClose }: {
  setup: FoldSetup;
  picking: boolean;
  /** The step a part goes to its place in, by its base panel. */
  stepOf: (rootId: string) => number;
  onPicking: (rootId: string | null) => void;
  onStep: (rootId: string, step: number) => void;
  onChange: (next: FoldSetup) => void;
  onMain: (rootId: string) => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const shift = stillShift(setup);
  if (!shift) return null;
  const name = pieceNameOf(setup, setup.rootId);
  const movers = (setup.parts ?? []).filter(goes);
  const open = (movers.find((p) => p.rootId === chosen) ?? movers[0]!).rootId;
  return (
    <PlaceAside name={name} label={`Where ${name} lies`} picking={picking} onPicking={() => onPicking(null)} onClose={onClose}>
      <p className="leading-snug text-muted-foreground">The box stands on it, so it lies still. Move it against the other parts here: 0 is where they expect it.</p>
      <div className="flex flex-col gap-2.5">
        {ROWS.map((r) => <Field key={r.axis} label={r.text}><Shift label={r.label} value={shift[r.axis]} onChange={(n) => onChange(setStillShift(setup, { [r.axis]: n }))} /></Field>)}
      </div>
      <div role="group" aria-label="The parts that go to it" className="flex flex-col gap-1.5 border-t pt-3">
        <h3 className="text-sm font-semibold">{movers.length > 1 ? "The parts that go to it" : pieceNameOf(setup, open)}</h3>
        {movers.length > 1 ? (
          <div className="flex flex-wrap gap-1">
            {movers.map((p) => <button key={p.rootId} type="button" aria-pressed={p.rootId === open} className={`${placeButton} max-w-full truncate px-2 py-1.5`} onClick={() => { onPicking(null); setChosen(p.rootId); }}>{pieceNameOf(setup, p.rootId)}</button>)}
          </div>
        ) : null}
      </div>
      <PlaceControls key={open} setup={setup} rootId={open} boards step={stepOf(open)} picking={picking} onPicking={(on) => onPicking(on ? open : null)} onStep={(n) => onStep(open, n)} onChange={onChange} onMain={() => { onClose(); onMain(open); }} />
    </PlaceAside>
  );
}
