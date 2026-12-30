"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FlipVertical2, MousePointerClick, RotateCw, X } from "lucide-react";
import { SEAT_TURNS, type FoldSetup, type PartSeat, type SeatAlign, type SeatLevel } from "@packaging/dieline-engine";
import { goes, isHidden, partsOn, seatOf, setHow, setLevel, setMainPart, setSeat } from "@/lib/assembly-edit";
import { pieceMap, pieceNameOf, rootsOf } from "@/lib/fold-edit";
import { LiveNumber } from "./fold-row-panel";

const field = "h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
const press = "rounded-md border text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none bg-background hover:bg-muted aria-pressed:border-black aria-pressed:bg-black aria-pressed:text-white";

/** The ways a part goes to a panel, each with a cut through the box: the box in grey, the part in blue. */
const HOWS: { level: SeatLevel; text: string; tip: string; box: string; part: string }[] = [
  { level: "floor", text: "In it", tip: "It stands on the panel, like a tray in a box", box: "M4 7V25H36V7", part: "M9 9V21H31V9" },
  { level: "over", text: "Lid", tip: "Over what stands on the panel, like a lid", box: "M9 9V25H31V9", part: "M4 19V5H36V19" },
  { level: "rim", text: "On top", tip: "On top of what stands on the panel", box: "M6 14V25H34V14", part: "M6 11V5H34V11" },
  { level: "around", text: "Around", tip: "Around it, like a sleeve", box: "M10 9V21H30V9", part: "M5 4H35V25H5Z" },
  { level: "beside", text: "Next to it", tip: "Next to the panel, at the same height", box: "M3 10V24H18V10", part: "M22 10V24H37V10" },
];
const POSES = [
  { value: "up", label: "As it folds, open side up" },
  { value: "down", label: "Upside down" },
  { value: "stand", label: "Standing on an edge" },
] as const;
const FROM = [
  { value: "above", label: "From above" },
  { value: "left", label: "From the left" },
  { value: "right", label: "From the right" },
  { value: "up", label: "From the top of the drawing" },
  { value: "down", label: "From the bottom of the drawing" },
] as const;
const IN_BOX = [
  { value: "goes", label: "Goes to its place" },
  { value: "stay", label: "Stays where the drawing has it" },
  { value: "hidden", label: "Not in the 3D box" },
] as const;
/** The places along one side of the panel; `a` and `b` are its two edges in the drawing. */
const places = (a: string, b: string): { value: SeatAlign; label: string }[] => [
  { value: "middle", label: "In the middle" },
  { value: "in-start", label: `Against the ${a} wall` },
  { value: "in-end", label: `Against the ${b} wall` },
  { value: "start", label: `At the ${a} edge` },
  { value: "end", label: `At the ${b} edge` },
  { value: "start-half", label: `On the ${a} half` },
  { value: "end-half", label: `On the ${b} half` },
  { value: "on-start", label: `Half over the ${a} edge` },
  { value: "on-end", label: `Half over the ${b} edge` },
  { value: "before", label: `Past the ${a} edge` },
  { value: "after", label: `Past the ${b} edge` },
];
const ACROSS = places("left", "right");
const DOWN = places("top", "bottom");
const MAX_STEP = 100;

/** A number of mm that is only used when it is finished (Enter, or leaving the field), so nothing jumps while it is typed. */
function Shift({ value, label, onCommit }: { value: number; label: string; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    setDraft(null);
    if (draft.trim() !== "" && Number.isFinite(n) && n !== value) onCommit(Math.min(1000, Math.max(-1000, n)));
  };
  return (
    <span className="flex shrink-0 items-center gap-1">
      <input
        aria-label={label}
        title={label}
        type="number"
        min={-1000}
        max={1000}
        className={`${field} !w-16 tabular-nums`}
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
      <span className="font-normal text-muted-foreground">mm</span>
    </span>
  );
}

function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select aria-label={label} className={field} value={String(value)} onChange={(e) => onChange(options.find((o) => String(o.value) === e.target.value)!.value)}>
      {options.map((o) => <option key={o.value} value={String(o.value)}>{o.label}</option>)}
    </select>
  );
}

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-0.5 text-xs font-medium">
    <span>{label}</span>
    {children}
  </div>
);

/**
 * Where a part of a box of several boards goes, in a panel that slides in from the left of the window, like the settings of a fold
 * (FoldRowPanel). The panel it goes to is clicked on the drawing or on the box, the rest is a picture to click. Every change is applied at once.
 * What is seldom needed (standing on an edge, an exact shift, the side it comes from) is under "More".
 */
export function PartPlacePanel({ setup, rootId, step, picking, onPicking, onStep, onChange, onClose }: {
  setup: FoldSetup;
  /** The base panel of the part. */
  rootId: string;
  /** The step it goes to its place in: of the setup, or of Quick sort while that is open. */
  step: number;
  /** The next panel that is clicked is the one it goes to. */
  picking: boolean;
  onPicking: (on: boolean) => void;
  onStep: (step: number) => void;
  onChange: (next: FoldSetup) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      if (picking) onPicking(false);
      else onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [picking, onPicking, onClose]);

  const part = setup.parts?.find((p) => p.rootId === rootId);
  if (typeof document === "undefined" || !part) return null;
  // A part that has no place yet gets one with the first thing chosen here: in the main part.
  const ready = goes(part) ? setup : setLevel(setup, rootId, "floor");
  const seat = seatOf(ready, ready.parts!.find((p) => p.rootId === rootId)!);
  const change = (patch: Parameters<typeof setSeat>[2]) => onChange(setSeat(ready, rootId, patch));
  const name = pieceNameOf(setup, rootId);
  const map = pieceMap(setup);
  const roots = rootsOf(setup);
  const under = partsOn(setup, rootId);
  /** Where it can go: every panel of a part that is in the box and does not lie on it itself. */
  const targets = roots.flatMap((r, i) => (r === rootId || under.has(r) || (i > 0 && isHidden(setup.parts![i - 1]!)) ? [] : [{ name: pieceNameOf(setup, r), panels: setup.panels.filter((p) => map.get(p.id) === i) }]));
  const on = setup.panels.find((p) => p.id === seat.onId)?.label ?? seat.onId;
  const pose = seat.pose ?? "up";

  return createPortal(
    <aside aria-label={`Where ${name} goes`} className="row-panel-in fixed inset-y-0 left-0 z-50 flex w-[min(17rem,100vw)] flex-col border-r bg-background text-foreground shadow-2xl">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <h2 className="min-w-0 truncate text-sm font-semibold">Place: {name}</h2>
        <button type="button" aria-label="Close" title="Close (Esc)" className="rounded p-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={onClose}><X className="size-4" /></button>
      </div>
      <div key={rootId} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-xs">
        {/* mt-auto: everything sits at the bottom, near the Quick sort bar, as in the panel of a fold. */}
        <div className="mt-auto flex flex-col gap-1.5">
          <p className="leading-snug text-muted-foreground">{name} goes to <strong className="font-semibold text-foreground">{on}</strong> ({pieceNameOf(setup, roots[map.get(seat.onId) ?? 0]!)}).</p>
          <button type="button" aria-pressed={picking} className={`${press} flex h-8 items-center justify-center gap-1.5`} onClick={() => onPicking(!picking)}>
            <MousePointerClick className="size-3.5" aria-hidden /> {picking ? "Now click a panel" : "Click another panel"}
          </button>
        </div>
        <Field label="How">
          <div role="group" aria-label="How it goes there" className="grid grid-cols-3 gap-1">
            {HOWS.map((h) => (
              <button key={h.level} type="button" aria-pressed={seat.level === h.level} title={h.tip} onClick={() => onChange(setHow(ready, rootId, h.level))} className={`${press} group flex flex-col items-center gap-0.5 px-1 pt-1 pb-1.5`}>
                <svg viewBox="0 0 40 29" className="h-7 w-10" fill="none" strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" aria-hidden>
                  <path d={h.box} className="stroke-neutral-400" />
                  <path d={h.part} className="stroke-blue-600 group-aria-pressed:stroke-sky-300" />
                </svg>
                {h.text}
              </button>
            ))}
          </div>
        </Field>
        <div className="flex gap-1">
          <button type="button" title="Turn it a quarter to the right" className={`${press} flex h-8 flex-1 items-center justify-center gap-1.5`} onClick={() => change({ turn: SEAT_TURNS[(SEAT_TURNS.indexOf(seat.turn ?? 0) + 1) % SEAT_TURNS.length]! })}>
            <RotateCw className="size-3.5" aria-hidden /> Turn 90°
          </button>
          <button type="button" aria-pressed={pose === "down"} title="Its open side down, like a lid" className={`${press} flex h-8 flex-1 items-center justify-center gap-1.5`} onClick={() => change({ pose: pose === "down" ? "up" : "down" })}>
            <FlipVertical2 className="size-3.5" aria-hidden /> Upside down
          </button>
        </div>
        {goes(part) ? <LiveNumber label="Step" min={1} max={MAX_STEP} value={step} hint="Everything in one step happens together." onValue={onStep} /> : null}
        <details className="rounded-md border">
          <summary className="cursor-pointer px-2 py-1.5 font-medium select-none">More</summary>
          <div className="flex flex-col gap-2.5 border-t p-2">
            <Field label="In the box"><Choice label="Whether it is in the 3D box" value={goes(part) ? "goes" : isHidden(part) ? "hidden" : "stay"} options={IN_BOX} onChange={(v) => onChange(setLevel(setup, rootId, v === "goes" ? "floor" : v))} /></Field>
            {goes(part) ? (
              <>
                <Field label="To the panel">
                  <select aria-label="The panel it goes to" className={field} value={seat.onId} onChange={(e) => change({ onId: e.target.value })}>
                    {targets.map((g, i) => <optgroup key={i} label={g.name}>{g.panels.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>)}
                  </select>
                </Field>
                <Field label="Held"><Choice<NonNullable<PartSeat["pose"]>> label="Which way it is held" value={pose} options={POSES} onChange={(v) => change({ pose: v })} /></Field>
                <Field label={pose === "stand" ? "Edge below" : "Turned"}><Choice label="Turned by" value={seat.turn ?? 0} options={SEAT_TURNS.map((v) => ({ value: v, label: `${v}°` }))} onChange={(turn) => change({ turn })} /></Field>
                {pose === "stand" ? <Field label="Faces"><Choice label="Turned about the upright by" value={seat.face ?? 0} options={SEAT_TURNS.map((v) => ({ value: v, label: `${v}°` }))} onChange={(face) => change({ face })} /></Field> : null}
                <Field label="Left to right"><span className="flex gap-1"><Choice<SeatAlign> label="Place from left to right" value={seat.x ?? "middle"} options={ACROSS} onChange={(x) => change({ x })} /><Shift label="Moved to the right" value={seat.shift?.x ?? 0} onCommit={(x) => change({ shift: { x } })} /></span></Field>
                <Field label="Top to bottom"><span className="flex gap-1"><Choice<SeatAlign> label="Place from top to bottom" value={seat.y ?? "middle"} options={DOWN} onChange={(y) => change({ y })} /><Shift label="Moved to the bottom" value={seat.shift?.y ?? 0} onCommit={(y) => change({ shift: { y } })} /></span></Field>
                <Field label="Higher by"><Shift label="Moved up" value={seat.shift?.z ?? 0} onCommit={(z) => change({ shift: { z } })} /></Field>
                <Field label="Comes"><Choice<NonNullable<PartSeat["from"]>> label="The side it comes from" value={seat.from ?? "above"} options={FROM} onChange={(from) => change({ from })} /></Field>
              </>
            ) : null}
            {isHidden(part) ? null : <button type="button" title="The other parts go to the part that lies still" className={`${press} h-8`} onClick={() => { onClose(); onChange(setMainPart(setup, rootId)); }}>Let this part lie still</button>}
          </div>
        </details>
      </div>
    </aside>,
    document.body,
  );
}
