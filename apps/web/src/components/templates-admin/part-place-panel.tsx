"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { FlipVertical2, MousePointerClick, RotateCw, X } from "lucide-react";
import { AUTO_HOP, MAX_LID_OPEN, MAX_PART_SHIFT_MM, SEAT_TURNS, type FoldSetup, type PartSeat, type SeatAlign, type Vec3 } from "@packaging/dieline-engine";
import { awayOf, changePlace, goes, howOf, isHidden, partsOn, seatOf, setHow, setLevel, type How, type setSeat } from "@/lib/assembly-edit";
import { pieceMap, pieceNameOf, rootsOf } from "@/lib/fold-edit";
import { LiveNumber } from "./fold-row-panel";
import { useLiveNumber } from "./live-number";

export const placeField = "h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
export const placeButton = "rounded-md border text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none bg-background hover:bg-muted aria-pressed:border-black aria-pressed:bg-black aria-pressed:text-white";

/** The ways a part goes to a panel, each with a cut through the box: the box in grey, the part in blue. */
const HOWS: { how: How; text: string; tip: string; box: string; part: string }[] = [
  { how: "floor", text: "In it", tip: "It stands on the panel, like a tray in a box", box: "M4 7V25H36V7", part: "M9 9V21H31V9" },
  { how: "over", text: "Lid", tip: "Over what stands on the panel, like a lid", box: "M9 9V25H31V9", part: "M4 19V5H36V19" },
  { how: "open", text: "Open lid", tip: "A lid that stands open: it lies on the rim and is turned up at the back", box: "M6 18V26H34V18", part: "M8 6.5L9.9 2L35.9 12.4L34 17" },
  { how: "rim", text: "On top", tip: "On top of what stands on the panel", box: "M6 14V25H34V14", part: "M6 11V5H34V11" },
  { how: "around", text: "Around", tip: "Around it, like a sleeve", box: "M10 9V21H30V9", part: "M5 4H35V25H5Z" },
  { how: "beside", text: "Next to it", tip: "Next to the panel, at the same height", box: "M3 10V24H18V10", part: "M22 10V24H37V10" },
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
/** The edge of the panel an open lid hangs on. */
const EDGES = [
  { value: "down", label: "The bottom edge on the drawing" },
  { value: "up", label: "The top edge on the drawing" },
  { value: "left", label: "The left edge on the drawing" },
  { value: "right", label: "The right edge on the drawing" },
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

/** A number of mm. Every change is applied at once: typed, with the arrows, or with the wheel (see `useLiveNumber`). Emptied = 0, where 0 is allowed. */
export function Shift({ value, label, min = -1000, max = 1000, onChange }: { value: number; label: string; min?: number; max?: number; onChange: (n: number) => void }) {
  const input = useLiveNumber({ value, min, max, emptyIs: min <= 0 ? 0 : undefined, onValue: onChange });
  return (
    <span className="flex shrink-0 items-center gap-1">
      <input {...input} aria-label={label} title={label} className={`${placeField} !w-16 tabular-nums`} />
      <span className="font-normal text-muted-foreground">mm</span>
    </span>
  );
}

export function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select aria-label={label} className={placeField} value={String(value)} onChange={(e) => onChange(options.find((o) => String(o.value) === e.target.value)!.value)}>
      {options.map((o) => <option key={o.value} value={String(o.value)}>{o.label}</option>)}
    </select>
  );
}

export const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-0.5 text-xs font-medium">
    <span>{label}</span>
    {children}
  </div>
);

/** The ways a part can go to its panel, as pictures. `value` = the one it has now. */
export function HowPictures({ value, onPick, className, children }: { value: How | null; onPick: (how: How) => void; className: string; children?: React.ReactNode }) {
  return (
    <div role="group" aria-label="How it goes there" className={className}>
      {HOWS.map((h) => (
        <button key={h.how} type="button" aria-pressed={value === h.how} title={h.tip} onClick={() => onPick(h.how)} className={`${placeButton} group flex flex-col items-center gap-0.5 px-1 pt-1 pb-1.5`}>
          <svg viewBox="0 0 40 29" className="h-7 w-10" fill="none" strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" aria-hidden>
            <path d={h.box} className="stroke-neutral-400" />
            <path d={h.part} className="stroke-blue-600 group-aria-pressed:stroke-sky-300" />
          </svg>
          {h.text}
        </button>
      ))}
      {children}
    </div>
  );
}

/** Turn a part by a quarter, or put it upside down. */
export function TurnButtons({ seat, onChange }: { seat: PartSeat; onChange: (patch: Parameters<typeof setSeat>[2]) => void }) {
  const down = seat.pose === "down";
  return (
    <>
      <button type="button" title="Turn it a quarter to the right" className={`${placeButton} flex h-8 flex-1 items-center justify-center gap-1.5 px-2.5`} onClick={() => onChange({ turn: SEAT_TURNS[(SEAT_TURNS.indexOf(seat.turn ?? 0) + 1) % SEAT_TURNS.length]! })}>
        <RotateCw className="size-3.5" aria-hidden /> Turn 90°
      </button>
      <button type="button" aria-pressed={down} title="Its open side down, like a lid" className={`${placeButton} flex h-8 flex-1 items-center justify-center gap-1.5 px-2.5 whitespace-nowrap`} onClick={() => onChange({ pose: down ? "up" : "down" })}>
        <FlipVertical2 className="size-3.5" aria-hidden /> Upside down
      </button>
    </>
  );
}

/** The side a part comes from on the way to its place. */
export const ComesFrom = ({ seat, onChange }: { seat: PartSeat; onChange: (patch: Parameters<typeof setSeat>[2]) => void }) => (
  <Choice<NonNullable<PartSeat["from"]>> label="The side it comes from" value={seat.from ?? "above"} options={FROM} onChange={(from) => onChange({ from })} />
);

/** How far from its place a part starts its way in from that side. Until it is set, the number the system takes is shown. `setup` = the setup in which it has that place. */
export function StartsAway({ setup, rootId, onChange }: { setup: FoldSetup; rootId: string; onChange: (patch: { away: number | undefined }) => void }) {
  const auto = seatOf(setup, setup.parts!.find((p) => p.rootId === rootId)!).away === undefined;
  return (
    <span className="flex items-center gap-1">
      <Shift label="How far from its place it starts, in millimetres" min={1} max={MAX_PART_SHIFT_MM} value={awayOf(setup, rootId)} onChange={(away) => onChange({ away })} />
      <button type="button" aria-pressed={auto} title="Far enough to be clear of the box" className={`${placeButton} h-8 px-2`} onClick={() => onChange({ away: undefined })}>Automatic</button>
    </span>
  );
}

const JUMPS = [
  { value: "auto", label: "Automatic" },
  { value: "none", label: "No jump, it slides there" },
  { value: "above", label: "Upwards" },
  { value: "left", label: "To the left" },
  { value: "right", label: "To the right" },
  { value: "up", label: "To the top of the drawing" },
  { value: "down", label: "To the bottom of the drawing" },
] as const;
const MAX_JUMP = 1000;

/** Whether a part jumps on the way to its place, which way and how far. `setup` = the setup in which it has that place. */
export function Jump({ setup, rootId, onChange }: { setup: FoldSetup; rootId: string; onChange: (patch: Pick<Parameters<typeof setSeat>[2], "hop" | "hopTo">) => void }) {
  const seat = seatOf(setup, setup.parts!.find((p) => p.rootId === rootId)!);
  const way = seat.hop === undefined ? "auto" : seat.hop === 0 ? "none" : (seat.hopTo ?? "above");
  // A way that is chosen first jumps as far as the automatic one.
  const base = setup.panels.find((p) => p.id === rootId)!.polygon;
  const side = (k: 0 | 1) => { const v = base.filter((_, i) => i % 2 === k); return Math.max(...v) - Math.min(...v); };
  const usual = Math.min(MAX_JUMP, Math.max(1, Math.round(Math.max(side(0), side(1)) * AUTO_HOP)));
  return (
    <span className="flex items-end gap-1">
      <Choice<(typeof JUMPS)[number]["value"]> label="Jump on the way to its place" value={way} options={JUMPS} onChange={(v) => onChange(v === "auto" ? { hop: undefined } : v === "none" ? { hop: 0 } : { hop: seat.hop || usual, hopTo: v })} />
      {seat.hop ? <Shift label="How far it jumps, in millimetres" min={1} max={MAX_JUMP} value={seat.hop} onChange={(hop) => onChange({ hop, hopTo: seat.hopTo })} /> : null}
    </span>
  );
}

/** Every detail of the place of a part, for the cases the pictures do not cover. `setup` = the setup in which it has that place. `moved` = how far it was moved, when that is kept somewhere else. */
export function PlaceDetails({ setup, rootId, moved, onChange }: { setup: FoldSetup; rootId: string; moved?: Moved | undefined; onChange: (patch: Parameters<typeof setSeat>[2]) => void }) {
  const seat = seatOf(setup, setup.parts!.find((p) => p.rootId === rootId)!);
  const map = pieceMap(setup);
  const under = partsOn(setup, rootId);
  /** Where it can go: every panel of a part that is in the box and does not lie on it itself. */
  const targets = rootsOf(setup).flatMap((r, i) => (r === rootId || under.has(r) || (i > 0 && isHidden(setup.parts![i - 1]!)) ? [] : [{ name: pieceNameOf(setup, r), panels: setup.panels.filter((p) => map.get(p.id) === i) }]));
  const pose = seat.pose ?? "up";
  const shift = moved?.by ?? seat.shift;
  const move = moved?.onMove ?? ((by: Partial<Vec3>) => onChange({ shift: by }));
  return (
    <>
      <Field label="To the panel">
        <select aria-label="The panel it goes to" className={placeField} value={seat.onId} onChange={(e) => onChange({ onId: e.target.value })}>
          {targets.map((g, i) => <optgroup key={i} label={g.name}>{g.panels.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>)}
        </select>
      </Field>
      <Field label="Held"><Choice<NonNullable<PartSeat["pose"]>> label="Which way it is held" value={pose} options={POSES} onChange={(v) => onChange({ pose: v })} /></Field>
      <Field label={pose === "stand" ? "Edge below" : "Turned"}><Choice label="Turned by" value={seat.turn ?? 0} options={SEAT_TURNS.map((v) => ({ value: v, label: `${v}°` }))} onChange={(turn) => onChange({ turn })} /></Field>
      {pose === "stand" ? <Field label="Faces"><Choice label="Turned about the upright by" value={seat.face ?? 0} options={SEAT_TURNS.map((v) => ({ value: v, label: `${v}°` }))} onChange={(face) => onChange({ face })} /></Field> : null}
      {howOf(seat) === "open" ? <Field label="Hangs on"><Choice<NonNullable<PartSeat["edge"]>> label="The edge the open lid hangs on" value={seat.edge ?? "down"} options={EDGES} onChange={(edge) => onChange({ edge })} /></Field> : null}
      <Field label="Left to right"><span className="flex gap-1"><Choice<SeatAlign> label="Place from left to right" value={seat.x ?? "middle"} options={ACROSS} onChange={(x) => onChange({ x })} /><Shift label="Moved to the right" value={shift?.x ?? 0} onChange={(x) => move({ x })} /></span></Field>
      <Field label="Top to bottom"><span className="flex gap-1"><Choice<SeatAlign> label="Place from top to bottom" value={seat.y ?? "middle"} options={DOWN} onChange={(y) => onChange({ y })} /><Shift label="Moved to the bottom" value={shift?.y ?? 0} onChange={(y) => move({ y })} /></span></Field>
      <Field label="Higher by"><Shift label="Moved up" value={shift?.z ?? 0} onChange={(z) => move({ z })} /></Field>
    </>
  );
}

/** How far a part was moved from its place, mm, and the way to change that. */
export interface Moved {
  by: Vec3;
  onMove: (by: Partial<Vec3>) => void;
}

interface PlaceProps {
  setup: FoldSetup;
  /** The base panel of the part. */
  rootId: string;
  /** A split template: a part can also stay where the drawing has it, or be left out of the 3D box. */
  boards: boolean;
  /** The step it goes to its place in: of the setup, or of Quick sort while that is open. */
  step: number;
  /** The next panel that is clicked is the one it goes to. */
  picking: boolean;
  onPicking: (on: boolean) => void;
  onStep: (step: number) => void;
  onChange: (next: FoldSetup) => void;
  /** Make it the part that lies still. Absent = it does. */
  onMain?: (() => void) | undefined;
  /** It lies still now: `setup` is the box as it would be if this part moved and `to` lay still (letMove), which the first change makes it. */
  still?: { to: string; moved: Moved } | undefined;
}

/**
 * Everything there is to set about the place of a part. The panel it goes to is clicked on the drawing or on the box, the rest is a picture to
 * click. Every change is applied at once. What is seldom needed (standing on an edge, an exact shift, the side it comes from) is under "More",
 * which starts open.
 */
export function PlaceControls({ setup, rootId, boards, step, picking, onPicking, onStep, onChange, onMain, still }: PlaceProps) {
  const part = setup.parts?.find((p) => p.rootId === rootId);
  if (!part) return null;
  // A part that has no place yet gets one with the first thing chosen here: in the main part.
  const ready = goes(part) ? setup : setLevel(setup, rootId, "floor");
  const seat = seatOf(ready, ready.parts!.find((p) => p.rootId === rootId)!);
  const change = (patch: Parameters<typeof setSeat>[2]) => onChange(changePlace(ready, rootId, patch));
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <p className="leading-snug text-muted-foreground">
          {still ? <>It lies still, and {pieceNameOf(setup, still.to)} goes to it. Change something here and it is this part that moves. The closed box stays the same.</> : <><GoesTo setup={setup} rootId={rootId} onId={seat.onId} />.</>}
        </p>
        <PickButton picking={picking} onPicking={onPicking} />
      </div>
      <Field label="How"><HowPictures value={goes(part) ? howOf(seat) : null} onPick={(how) => onChange(setHow(setup, rootId, how))} className="grid grid-cols-3 gap-1" /></Field>
      <div className="flex gap-1"><TurnButtons seat={seat} onChange={change} /></div>
      {goes(part) && howOf(seat) === "open" ? <LiveNumber label="Opened by °" min={0} max={MAX_LID_OPEN} emptyIs={0} value={seat.open ?? 0} onValue={(open) => change({ open })} /> : null}
      {goes(part) ? <LiveNumber label="Step" min={1} max={MAX_STEP} value={step} hint="Everything in one step happens together." onValue={onStep} /> : null}
      <details open className="rounded-md border">
        <summary className="cursor-pointer px-2 py-1.5 font-medium select-none">More</summary>
        <div className="flex flex-col gap-2.5 border-t p-2">
          {boards ? <Field label="In the box"><Choice label="Whether it is in the 3D box" value={goes(part) ? "goes" : isHidden(part) ? "hidden" : "stay"} options={IN_BOX} onChange={(v) => onChange(setLevel(setup, rootId, v === "goes" ? "floor" : v))} /></Field> : null}
          {goes(part) ? (
            <>
              <PlaceDetails setup={setup} rootId={rootId} moved={still?.moved} onChange={change} />
              <Field label="Comes"><ComesFrom seat={seat} onChange={change} /></Field>
              <Field label="From how far"><StartsAway setup={setup} rootId={rootId} onChange={change} /></Field>
              <Field label="Jump on the way"><Jump setup={setup} rootId={rootId} onChange={change} /></Field>
            </>
          ) : null}
          {isHidden(part) || !onMain ? null : <button type="button" title="The other parts go to the part that lies still" className={`${placeButton} h-8`} onClick={onMain}>Let this part lie still</button>}
        </div>
      </details>
    </>
  );
}

/** The panel that slides in from the left of the window, like the settings of a fold (FoldRowPanel). Escape closes it, or first stops the picking of a panel. */
export function PlaceAside({ name, label, picking, onPicking, onClose, children }: { name: string; label: string; picking: boolean; onPicking: (on: boolean) => void; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      if (picking) onPicking(false);
      else onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [picking, onPicking, onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <aside aria-label={label} className="row-panel-in fixed inset-y-0 left-0 z-50 flex w-[min(17rem,100vw)] flex-col border-r bg-background text-foreground shadow-2xl">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <h2 className="min-w-0 truncate text-sm font-semibold">Place: {name}</h2>
        <button type="button" aria-label="Close" title="Close (Esc)" className="rounded p-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={onClose}><X className="size-4" /></button>
      </div>
      <div key={name} className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 text-xs">
        {/* mt-auto: everything sits at the bottom, near the Quick sort bar, as in the panel of a fold. */}
        <div className="mt-auto flex flex-col gap-3">{children}</div>
      </div>
    </aside>,
    document.body,
  );
}

/** Where a part of a box of several boards goes, in a panel of its own. */
export function PartPlacePanel({ onClose, onMain, ...place }: PlaceProps & { onClose: () => void }) {
  const { setup, rootId, picking, onPicking } = place;
  const name = pieceNameOf(setup, rootId);
  return (
    <PlaceAside name={name} label={`Where ${name} goes`} picking={picking} onPicking={onPicking} onClose={onClose}>
      <PlaceControls {...place} onMain={onMain && (() => { onClose(); onMain(); })} />
    </PlaceAside>
  );
}

/** "Lid goes to Bottom (Bottom box)" */
export const GoesTo = ({ setup, rootId, onId }: { setup: FoldSetup; rootId: string; onId: string }) => (
  <>{pieceNameOf(setup, rootId)} goes to <strong className="font-semibold text-foreground">{setup.panels.find((p) => p.id === onId)?.label ?? onId}</strong> ({pieceNameOf(setup, rootsOf(setup)[pieceMap(setup).get(onId) ?? 0]!)})</>
);

/** The next click on a panel says where the part goes. */
export const PickButton = ({ picking, onPicking }: { picking: boolean; onPicking: (on: boolean) => void }) => (
  <button type="button" aria-pressed={picking} className={`${placeButton} flex h-8 items-center justify-center gap-1.5 px-2.5`} onClick={() => onPicking(!picking)}>
    <MousePointerClick className="size-3.5" aria-hidden /> {picking ? "Now click a panel" : "Click another panel"}
  </button>
);
