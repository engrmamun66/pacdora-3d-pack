"use client";

import { InfoTip } from "./help-tip";
import { RotateCcw, Wand2 } from "lucide-react";
import { MAX_LID_OPEN, type FoldSetup, type PartFit, type PartPlacement, type PartPlacementMode, type PartSide } from "@packaging/dieline-engine";
import { Button } from "@/components/ui/button";
import { autoPlace, changePlace, choosePlace, goes, howOf, lastStep, makeMainPiece, partsOn, seatOf, setSeatStep, setSide, sideOf, takePlace, type How, type setSeat } from "@/lib/assembly-edit";
import { pieceMap, pieceNameOf, rootsOf, setMainName, updatePart, updatePartMeta } from "@/lib/fold-edit";
import { LiveNumber } from "./fold-row-panel";
import { Choice, ComesFrom, Field as Labelled, GoesTo, HowPictures, Jump, PickButton, placeButton, PlaceDetails, StartsAway, TurnButtons } from "./part-place-panel";

const field = "h-8 rounded-lg border border-input bg-background px-2 text-sm text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
const MAX_SHIFT = 5000;
const MAX_STEP = 100;

/** The picture of a simple placement (null = automatic). */
const PICTURE: Record<PartPlacementMode, How | null> = { closed: "rim", open: "open", inside: "floor", beside: "beside", auto: null };
const SIDES: { value: PartSide; label: string }[] = [
  { value: "right", label: "Right" },
  { value: "left", label: "Left" },
  { value: "front", label: "Top of the drawing" },
  { value: "back", label: "Bottom of the drawing" },
];

const mm = (n: number) => `${Math.round(n * 10) / 10} mm`;
const size3 = (v: { x: number; y: number; z: number }) => `${Math.round(v.x)} × ${Math.round(v.y)} × ${Math.round(v.z)} mm`;

/** Placement with one field changed; an empty value removes it. */
function patchPlacement(pl: PartPlacement, patch: Partial<Record<"openDeg" | "side" | "gap" | "relativeTo" | "mode" | "hop", unknown>> & { offset?: { x?: number; y?: number; z?: number } | null; start?: { from?: PartSide | ""; x?: number; y?: number; z?: number } | null }): PartPlacement {
  const next: Record<string, unknown> = { ...pl, ...patch };
  for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === "") delete next[k];
  for (const key of ["offset", "start"] as const) {
    const v = patch[key] === undefined ? pl[key] : patch[key];
    const kept = v ? Object.entries(v as Record<string, unknown>).filter(([, n]) => n !== undefined && n !== 0 && n !== "") : [];
    if (kept.length === 0) delete next[key];
    else next[key] = Object.fromEntries(kept);
  }
  return next as unknown as PartPlacement;
}

const num = (raw: string): number | undefined => {
  if (raw.trim() === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, n)) : undefined;
};

/** What "does it fit" says, in plain words. */
function fitText(fit: PartFit, against: string): { ok: boolean; text: string } {
  const { slack } = fit;
  if (fit.fits) {
    return { ok: true, text: `Fits inside ${against} with ${mm(slack.x)} to spare across, ${mm(slack.y)} deep, ${mm(slack.z)} high.` };
  }
  const over: string[] = [];
  if (slack.x < -0.01) over.push(`${mm(-slack.x)} too wide`);
  if (slack.y < -0.01) over.push(`${mm(-slack.y)} too deep`);
  if (slack.z < -0.01) over.push(`${mm(-slack.z)} too high`);
  return { ok: false, text: `Does not fit inside ${against}: ${over.join(", ")}. It can sit on top like a lid instead.` };
}

/**
 * The pieces of a sheet with more than one: name each, say which one is the main body, and where every other piece (a lid, a tray, an insert)
 * goes in 3D. A picture says how it goes there; what is seldom needed is under "More".
 *
 * A piece has one of two kinds of place. The simple one (`placement`) is what detection gives and what older templates have: on, in or next to
 * another piece as a whole, after everything is folded. Anything it cannot do (another panel, a turn, a side to come from, a step) makes it an
 * exact place (`seat`), as the parts of a split template have. A simple place that is not touched stays as it is.
 */
export function PiecesEditor({ fold, fits, label, picking, onPicking, onChange }: {
  fold: FoldSetup;
  fits: readonly PartFit[];
  label: (panelId: string) => string;
  /** The piece (its base panel) that goes to the next panel that is clicked. */
  picking: string | null;
  onPicking: (rootId: string | null) => void;
  onChange: (f: FoldSetup) => void;
}) {
  const parts = fold.parts ?? [];
  if (!parts.length) return null;

  return (
    <section id="pieces-section" aria-label="Pieces" className="flex flex-col gap-2 rounded-xl border p-3">
      <p className="text-sm">
        <strong>{parts.length + 1} pieces.</strong>{" "}
        <InfoTip label="Pieces">Each folds on its own, with its own steps (see its tab). Click a picture to say how every piece except the main body goes to its place in 3D. A tray slides into a sleeve from the side by itself. On its way a piece jumps over what lies there; under Jump you choose whether it does, which way and how far. With a step of its own, a piece can also go to its place before other panels fold.</InfoTip>
      </p>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted/40 px-2.5 py-1.5 text-sm">
        <input aria-label="Name of the main body" className={`${field} w-32 font-medium`} maxLength={40} placeholder="Main body" value={fold.mainName ?? ""} onChange={(e) => onChange(setMainName(fold, e.target.value))} />
        <span className="text-xs text-muted-foreground">Main body · base {label(fold.rootId)} · stays in place</span>
      </div>

      <ul className="flex flex-col gap-2">
        {parts.map((part) => (
          <PieceCard key={part.rootId} fold={fold} rootId={part.rootId} fit={fits.find((f) => f.rootId === part.rootId)} label={label} picking={picking === part.rootId} onPicking={(on) => onPicking(on ? part.rootId : null)} onChange={onChange} />
        ))}
      </ul>
    </section>
  );
}

function PieceCard({ fold, rootId, fit, label, picking, onPicking, onChange }: {
  fold: FoldSetup;
  rootId: string;
  fit: PartFit | undefined;
  label: (panelId: string) => string;
  picking: boolean;
  onPicking: (on: boolean) => void;
  onChange: (f: FoldSetup) => void;
}) {
  const roots = rootsOf(fold);
  const part = fold.parts!.find((p) => p.rootId === rootId)!;
  const pl = part.placement;
  const exact = goes(part);
  // The setup in which this piece has an exact place: what its first exact change starts from.
  const ready = exact ? fold : takePlace(fold, rootId, fit?.auto);
  const seat = seatOf(ready, ready.parts!.find((p) => p.rootId === rootId)!);
  const change = (patch: Parameters<typeof setSeat>[2]) => onChange(changePlace(ready, rootId, patch));
  const setSimple = (patch: Parameters<typeof patchPlacement>[1]) => onChange(updatePart(fold, rootId, patchPlacement(pl, patch)));

  // For "Max": the highest step of all the parts. Not the one this piece goes to its place in, else a number that is too high could never come down.
  const last = Math.min(MAX_STEP, lastStep(ready, rootId));
  const toStep = (n: number) => (n === seat.step ? undefined : onChange(setSeatStep(ready, rootId, n)));

  const how = exact ? howOf(seat) : PICTURE[pl.mode];
  const auto = !exact && pl.mode === "auto";
  const who = pieceNameOf(fold, rootId);
  const against = pieceNameOf(fold, roots[pieceMap(fold).get(seat.onId) ?? 0]!);
  const verdict = fit && (!exact || how === "floor") ? fitText(fit, against) : null;
  return (
    <li className="flex flex-col gap-3 rounded-lg border px-2.5 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <input aria-label={`Name of ${who}`} className={`${field} w-32 font-medium`} maxLength={40} placeholder={`Part ${roots.indexOf(rootId) + 1}`} value={part.name ?? ""} onChange={(e) => onChange(updatePartMeta(fold, rootId, { name: e.target.value }))} />
        <span className="text-xs text-muted-foreground">base {label(rootId)}</span>
        {verdict ? (
          <span className={`rounded-full px-2 py-0.5 text-xs ${verdict.ok ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200" : "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"}`}>
            {verdict.ok ? "Fits inside" : "Too big to fit inside"}
          </span>
        ) : null}
        <Button type="button" variant="outline" size="xs" className="ml-auto" onClick={() => onChange(makeMainPiece(fold, rootId))}>Make main body</Button>
      </div>

      <HowPictures value={how} onPick={(h) => (h === how ? undefined : onChange(choosePlace(fold, rootId, h)))} className="grid grid-cols-[repeat(auto-fit,minmax(5.25rem,1fr))] gap-1.5">
        <button type="button" aria-pressed={auto} title="In it when it fits, on top when it does not. After everything is folded." onClick={() => (auto ? undefined : onChange(autoPlace(fold, rootId)))} className={`${placeButton} flex flex-col items-center gap-0.5 px-1 pt-1 pb-1.5`}>
          <Wand2 className="m-1 size-5" aria-hidden /> Automatic
        </button>
      </HowPictures>

      <div className="flex flex-wrap items-end gap-x-2 gap-y-2">
        <div className="flex flex-col gap-1">
          <p className="text-xs text-muted-foreground">{exact ? <><GoesTo setup={fold} rootId={rootId} onId={seat.onId} /> in step {seat.step}.</> : <>{who} goes to {against} when everything is folded.</>}</p>
          <div className="flex flex-wrap gap-1.5">
            <PickButton picking={picking} onPicking={onPicking} />
            <TurnButtons seat={seat} onChange={change} />
          </div>
        </div>
        {how === "open" ? <div className="w-20"><LiveNumber label="Opened by °" min={0} max={MAX_LID_OPEN} emptyIs={0} value={exact ? (seat.open ?? 0) : (pl.openDeg ?? 30)} onValue={(n) => (exact ? change({ open: n }) : setSimple({ openDeg: n }))} /></div> : null}
        {how === "beside" ? <div className="w-44"><Labelled label="Side"><Choice<PartSide> label={`Which side ${who} stands on`} value={exact ? sideOf(seat) : (pl.side ?? "right")} options={SIDES} onChange={(side) => (exact ? onChange(setSide(fold, rootId, side)) : setSimple({ side }))} /></Labelled></div> : null}
        <div className="w-44"><Labelled label="Comes"><ComesFrom seat={seat} onChange={change} /></Labelled></div>
        {exact ? <div><Labelled label="From how far"><StartsAway setup={fold} rootId={rootId} onChange={change} /></Labelled></div> : null}
        {/* A simple place can jump up or not at all; to a side only a piece with an exact place can. */}
        <div className="w-56"><Labelled label="Jump on the way"><Jump setup={ready} rootId={rootId} onChange={(j) => (exact || (j.hop && j.hopTo && j.hopTo !== "above") ? change(j) : setSimple({ hop: j.hop }))} /></Labelled></div>
        <div className="w-20">
          <LiveNumber
            label="Step"
            min={1}
            max={MAX_STEP}
            value={seat.step}
            onValue={toStep}
            action={<button type="button" aria-label={`Put ${who} in the last step, ${last}`} title={`The last step of all the parts: ${last}`} onClick={() => onChange(setSeatStep(ready, rootId, last))} className={`${placeButton} px-1 text-[10px] leading-3.5`}>Max</button>}
          />
        </div>
      </div>

      <details className="rounded-md border">
        <summary className="cursor-pointer px-2 py-1.5 text-xs font-medium select-none">More</summary>
        {exact ? (
          <div className="grid gap-2.5 border-t p-2 sm:grid-cols-2 lg:grid-cols-3"><PlaceDetails setup={fold} rootId={rootId} onChange={change} /></div>
        ) : (
          <SimpleDetails fold={fold} rootId={rootId} set={setSimple} onChange={onChange} />
        )}
      </details>

      {fit ? (
        <p className="text-xs text-muted-foreground" role="status">
          {who} {size3(fit.size)} · {against} {size3(fit.space)}.{verdict ? ` ${verdict.text}` : ""}
          {auto ? ` Automatic: ${fit.auto === "inside" ? "in it" : "on top"}.` : ""}
        </p>
      ) : null}
    </li>
  );
}

/** The distances of a simple placement, in mm. */
function SimpleDetails({ fold, rootId, set, onChange }: { fold: FoldSetup; rootId: string; set: (patch: Parameters<typeof patchPlacement>[1]) => void; onChange: (f: FoldSetup) => void }) {
  const roots = rootsOf(fold);
  const part = fold.parts!.find((p) => p.rootId === rootId)!;
  const pl = part.placement;
  const { mode } = pl;
  const who = pieceNameOf(fold, rootId);
  const againstId = pl.relativeTo && roots.includes(pl.relativeTo) && pl.relativeTo !== rootId ? pl.relativeTo : fold.rootId;
  const under = partsOn(fold, rootId);
  const off = pl.offset ?? {};
  const start = pl.start ?? {};
  const setStart = (axis: "x" | "y" | "z", raw: string) => set({ start: { ...start, [axis]: num(raw) } });
  const setOff = (axis: "x" | "y" | "z", raw: string) => set({ offset: { ...off, [axis]: num(raw) } });
  const distanceLabel = mode === "beside" ? "Gap" : mode === "inside" ? "Above floor" : mode === "auto" ? "Distance" : "Above rim";
  const changed = !!pl.offset || !!pl.start || pl.gap !== undefined;
  return (
    <div className="flex flex-wrap items-end gap-x-2 gap-y-2 border-t p-2">
      <Field label="Placed against">
        <select aria-label={`Which piece ${who} is placed against`} className={`${field} w-32`} value={againstId} onChange={(e) => set({ relativeTo: e.target.value === fold.rootId ? undefined : e.target.value })}>
          {roots.filter((r) => r !== rootId && !under.has(r)).map((r) => <option key={r} value={r}>{pieceNameOf(fold, r)}</option>)}
        </select>
      </Field>
      <Field label={`${distanceLabel} mm`}>
        <input aria-label={`${distanceLabel} of ${who}, in millimetres`} className={`${field} w-20`} type="number" min={-MAX_SHIFT} max={MAX_SHIFT} step={1} placeholder={mode === "beside" ? "auto" : "0"} value={pl.gap ?? ""} onChange={(e) => set({ gap: num(e.target.value) })} />
      </Field>
      {([["x", "Shift side"], ["y", "Shift back"], ["z", "Shift up"]] as const).map(([axis, text]) => (
        <Field key={axis} label={`${text} mm`}>
          <input aria-label={`${text} of ${who}, in millimetres`} className={`${field} w-20`} type="number" min={-MAX_SHIFT} max={MAX_SHIFT} step={1} placeholder="0" value={off[axis] ?? ""} onChange={(e) => setOff(axis, e.target.value)} />
        </Field>
      ))}
      <Field label="Start up in">
        <select aria-label={`Which side ${who} starts from`} title="Where the part starts: clear of the piece it goes against, on this side. Default: where it lies on the sheet." className={`${field} w-32`} value={start.from ?? ""} onChange={(e) => set({ start: { ...start, from: e.target.value as PartSide | "" } })}>
          <option value="">Where it lies</option>
          <option value="left">Left</option>
          <option value="right">Right</option>
          <option value="back">Back</option>
          <option value="front">Front</option>
        </select>
      </Field>
      {([["x", "Start side"], ["y", "Start back"], ["z", "Start up"]] as const).map(([axis, text]) => (
        <Field key={`s${axis}`} label={`${text} mm`}>
          <input aria-label={`${text} of ${who}, in millimetres`} title="Where the part starts, as a shift from its flat place, before it folds and travels into position." className={`${field} w-20`} type="number" min={-MAX_SHIFT} max={MAX_SHIFT} step={1} placeholder="0" value={start[axis] ?? ""} onChange={(e) => setStart(axis, e.target.value)} />
        </Field>
      ))}
      {/* With an exact place among the pieces, all of them share one list of steps. */}
      {fold.parts!.some(goes) ? null : (
        <Field label="Folds">
          <select aria-label={`When ${who} folds`} className={`${field} w-40`} value={part.timing ?? "together"} onChange={(e) => onChange(updatePartMeta(fold, rootId, { timing: e.target.value as "together" | "after" }))}>
            <option value="together">By step number</option>
            <option value="after">After previous</option>
          </select>
        </Field>
      )}
      <button type="button" aria-label={`Reset distance and shift of ${who}`} title="Reset distance, shift and start" disabled={!changed} onClick={() => set({ offset: null, start: null, gap: undefined })} className="grid size-8 place-items-center rounded-lg border text-muted-foreground hover:bg-muted disabled:opacity-40">
        <RotateCcw className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-0.5 text-[11px] font-medium leading-none text-muted-foreground">
      {label}
      {children}
    </label>
  );
}
