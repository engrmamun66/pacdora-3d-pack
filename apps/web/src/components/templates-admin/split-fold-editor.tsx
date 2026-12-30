"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, Play, Redo2, Undo2, Wand2 } from "lucide-react";
import { SEAT_TURNS, validateFoldSetup, type FoldSetup, type PartSeat, type SeatAlign, type SeatLevel, type WatermarkSpec } from "@packaging/dieline-engine";
import { frontTurnDeg } from "@packaging/model3d";
import { pieceDrawings, type FlatDielineData, type SheetPiece } from "@packaging/svg-import";
import { FoldPreview } from "@/components/dielines/side-cards";
import { Button } from "@/components/ui/button";
import { RangeSlider } from "@/components/ui/range-slider";
import type { CartonViewHandle } from "@/components/viewer3d/carton-view";
import { assemblySteps, isHidden, nudgeItem, nudgeStep, partsOn, placeItem, seatOf, setLevel, setMainPart, setSeat, type AssemblyItem } from "@/lib/assembly-edit";
import { confirmAction } from "@/lib/confirm";
import { pieceMap, pieceNameOf, rootAt, rootsOf, setFront, setMainName, updateHinge, updatePanel, updatePartMeta } from "@/lib/fold-edit";
import { WRAP_PAPERS } from "@/components/dielines/units";
import { drawnBoxOf, rigidBox, rigidStops, setupFits } from "@/lib/rigid-box";
import { isTyping } from "@/lib/shortcut-target";
import { InfoTip } from "./help-tip";

const field = "h-8 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
const iconBtn = "grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-30";
/** A colour for each part, the main one first. */
const PART_COLORS = ["#fde68a", "#bfdbfe", "#bbf7d0", "#fbcfe8", "#ddd6fe", "#fed7aa", "#a5f3fc", "#d9f99d"];
const colorOf = (part: number) => PART_COLORS[part % PART_COLORS.length]!;
/** Changes that come this quickly after each other (typing, a slider) are one step of Undo. */
const TOGETHER_MS = 600;

const LEVELS: { value: SeatLevel; label: string }[] = [
  { value: "floor", label: "In it: stands on the panel" },
  { value: "over", label: "Over it, like a lid" },
  { value: "rim", label: "On top of what stands there" },
  { value: "around", label: "Around it, like a sleeve" },
  { value: "beside", label: "Next to it, at the same height" },
  { value: "stay", label: "Stays where the drawing has it" },
  { value: "hidden", label: "Not in the 3D box" },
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

/** A number that is only used when it is finished (Enter, or leaving the field), so nothing jumps while it is typed. */
function NumberField({ value, min, max, label, unit, onCommit }: { value: number; min: number; max: number; label: string; unit?: string; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    setDraft(null);
    if (draft.trim() !== "" && Number.isFinite(n) && n !== value) onCommit(Math.min(max, Math.max(min, n)));
  };
  return (
    <span className="flex items-center gap-1">
      <input
        aria-label={label}
        type="number"
        min={min}
        max={max}
        className={`${field} !w-20 tabular-nums`}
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
      {unit ? <span className="text-xs text-muted-foreground">{unit}</span> : null}
    </span>
  );
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-2 text-sm">
    <span className="text-muted-foreground">{label}</span>
    {children}
  </div>
);

function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select aria-label={label} className={field} value={String(value)} onChange={(e) => onChange(options.find((o) => String(o.value) === e.target.value)!.value)}>
      {options.map((o) => <option key={o.value} value={String(o.value)}>{o.label}</option>)}
    </select>
  );
}

const boundsOf = (setup: FoldSetup) => {
  const pts = setup.panels.flatMap((p) => p.polygon);
  const [xs, ys] = [pts.filter((_, i) => i % 2 === 0), pts.filter((_, i) => i % 2 === 1)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};
const extent = (poly: readonly number[]) => boundsOf({ panels: [{ polygon: poly }] } as unknown as FoldSetup);

/** The boards as the drawing has them: a click chooses a panel, and every fold line shows the step it folds in. */
function BoardsPicture({ setup, stepOf, selected, lit, onSelect, onLit }: { setup: FoldSetup; stepOf: ReadonlyMap<string, number>; selected: string | null; lit: string | null; onSelect: (id: string) => void; onLit: (id: string | null) => void }) {
  const map = useMemo(() => pieceMap(setup), [setup]);
  const roots = rootsOf(setup);
  const b = useMemo(() => boundsOf(setup), [setup]);
  const unit = Math.max(b.w, b.h) / 100;
  const hidden = (part: number) => part > 0 && isHidden(setup.parts![part - 1]!);
  return (
    <svg role="group" aria-label="The boards of the box" viewBox={`${b.x - 2 * unit} ${b.y - 2 * unit} ${b.w + 4 * unit} ${b.h + 4 * unit}`} className="size-full" onPointerLeave={() => onLit(null)}>
      {setup.panels.map((p) => {
        const part = map.get(p.id) ?? 0;
        const e = extent(p.polygon);
        const base = roots.includes(p.id);
        // The name is written along the longer side of a narrow panel.
        const upright = e.w < e.h * 0.6 && e.w < p.label.length * 1.35 * unit;
        const [long, short] = upright ? [e.h, e.w] : [e.w, e.h];
        const size = Math.min(2.4 * unit, (long * 0.92) / Math.max(4, p.label.length * 0.56), short * 0.5);
        const [cx, cy] = [e.x + e.w / 2, e.y + e.h / 2];
        return (
          <g key={p.id} role="button" tabIndex={0} aria-pressed={selected === p.id} aria-label={`${p.label}, ${pieceNameOf(setup, roots[part]!)}`} className="cursor-pointer outline-none [&:focus-visible>polygon]:stroke-ring" opacity={hidden(part) ? 0.35 : 1}
            onPointerEnter={() => onLit(p.id)} onClick={() => onSelect(p.id)} onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onSelect(p.id); } }}>
            <polygon points={p.polygon.join(" ")} fill={colorOf(part)} stroke={selected === p.id ? "var(--primary)" : "#64748b"} strokeWidth={selected === p.id ? 0.7 * unit : 0.18 * unit} fillOpacity={lit === p.id || selected === p.id ? 1 : 0.6} strokeLinejoin="round" />
            {size > 0.7 * unit ? (
              <text x={cx} y={cy} {...(upright ? { transform: `rotate(-90 ${cx} ${cy})` } : {})} fontSize={size} textAnchor="middle" dominantBaseline="central" fill="#0f172a" pointerEvents="none">
                {p.label}
                {base && short > size * 3.4 ? <tspan x={cx} dy={size * 1.25} fontSize={size * 0.75} fill="#475569">{part === 0 ? "lies still" : "base"}{setup.frontId === p.id ? ", front" : ""}</tspan> : null}
              </text>
            ) : null}
          </g>
        );
      })}
      {setup.hinges.map((h) => {
        const step = stepOf.get(h.id);
        if (step === undefined) return null;
        const [x, y] = [(h.line[0] + h.line[2]) / 2, (h.line[1] + h.line[3]) / 2];
        return (
          <g key={h.id} pointerEvents="none">
            <line x1={h.line[0]} y1={h.line[1]} x2={h.line[2]} y2={h.line[3]} stroke="#2563eb" strokeWidth={0.3 * unit} strokeDasharray={`${unit} ${0.6 * unit}`} />
            <circle cx={x} cy={y} r={1.35 * unit} fill="#2563eb" />
            <text x={x} y={y} fontSize={1.7 * unit} fontWeight={600} textAnchor="middle" dominantBaseline="central" fill="#fff">{step}</text>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * How the boards of a split template fold and go together in 3D. The system works it out for the kinds of box it knows; the first change
 * here makes it the admin's own setup, which is saved with the template. It holds for every size of the box.
 */
export function SplitFoldEditor({ source: given, assembly, onChange, watermark }: {
  /** The lines of the template (with its size arrows) and the pieces on them. */
  source: { flat: FlatDielineData; pieces: SheetPiece[] };
  /** The admin's setup; null = worked out by the system. */
  assembly: FoldSetup | null;
  onChange: (next: FoldSetup | null) => void;
  watermark: WatermarkSpec | null;
}) {
  // Reading the boards takes a moment, so it waits until the typing of a part's name is over.
  const source = useDeferredValue(given);
  const drawings = useMemo(() => pieceDrawings(source.flat, source.pieces), [source]);
  const drawn = useMemo(() => drawnBoxOf(source), [source]);
  const box = useMemo(() => rigidBox(drawings, drawn.thickness, { setup: assembly, drawn: { box: drawn } }), [drawings, drawn, assembly]);
  const shownBox = useDeferredValue(box);
  const [sel, setSel] = useState<string | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const [progress, setProgress] = useState(1);
  const view = useRef<CartonViewHandle>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const [history, setHistory] = useState<{ past: (FoldSetup | null)[]; future: (FoldSetup | null)[]; /** A change was made just now: the next one joins it. */ hot: boolean }>({ past: [], future: [], hot: false });
  const cool = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(cool.current), []);
  const commit = (next: FoldSetup | null) => {
    if (next === assembly) return;
    setHistory((h) => ({ past: h.hot && h.past.length > 0 ? h.past : [...h.past.slice(-99), assembly], future: [], hot: true }));
    clearTimeout(cool.current);
    cool.current = setTimeout(() => setHistory((h) => ({ ...h, hot: false })), TOGETHER_MS);
    onChange(next);
  };
  const step = (from: "past" | "future") => {
    const list = history[from];
    if (list.length === 0) return;
    if (from === "past") setHistory({ past: list.slice(0, -1), future: [assembly, ...history.future], hot: false });
    else setHistory({ past: [...history.past, assembly], future: list.slice(1), hot: false });
    onChange(from === "past" ? list.at(-1)! : list[0]!);
  };
  const keys = useRef(step);
  useEffect(() => {
    keys.current = step;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || !(e.ctrlKey || e.metaKey) || isTyping(e.target) || document.querySelector("dialog[open], [role='dialog']")) return;
      const k = e.key.toLowerCase();
      const redo = (k === "z" && e.shiftKey) || (k === "y" && !e.metaKey && !e.shiftKey);
      if (k !== "z" && !redo) return;
      e.preventDefault();
      keys.current(redo ? "future" : "past");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The panel under the mouse (in the drawing or in the list) blinks on the box.
  useEffect(() => {
    view.current?.highlightPanel(lit);
  }, [lit, shownBox]);

  const anim = useRef<number | null>(null);
  useEffect(() => () => { if (anim.current) cancelAnimationFrame(anim.current); }, []);
  /** Show one step (from 0) of `of` on the box. */
  const playStep = (at: number, of: number) => {
    if (anim.current) cancelAnimationFrame(anim.current);
    let start: number | null = null;
    const frame = (now: number) => {
      start ??= now;
      const t = Math.min(1, (now - start) / 1200);
      setProgress((at + t) / of);
      anim.current = t < 1 ? requestAnimationFrame(frame) : null;
    };
    anim.current = requestAnimationFrame(frame);
  };

  if (!box || !shownBox) return <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">There is no hard board in this drawing that can be folded. Check in Pieces what each piece is.</p>;

  const setup = box.setup;
  const stale = assembly !== null && box.by !== "admin";
  const why = stale ? (drawn.plan && !setupFits(assembly, drawn.plan.setup) ? "The boards changed after the 3D was set up, so the automatic 3D is shown. Use the automatic 3D, then set it up for these boards." : (validateFoldSetup(assembly)[0] ?? null)) : null;
  const edit = (to: (s: FoldSetup) => FoldSetup) => {
    if (stale) return;
    const next = to(setup);
    if (next !== setup) commit(next);
  };
  const automatic = async () => {
    if (await confirmAction({ title: "Use the automatic 3D again?", description: "The steps, angles, names and places set up here are removed. Undo brings them back until you leave this page.", confirmLabel: "Use automatic" })) commit(null);
  };

  const steps = assemblySteps(setup);
  const stepOf = new Map(steps.flatMap((items, i) => items.flatMap((item) => (item.fold ? [[item.fold.id, i + 1] as const] : []))));
  const map = pieceMap(setup);
  const roots = rootsOf(setup);
  const parts = setup.parts ?? [];
  const nameOf = (part: number) => pieceNameOf(setup, roots[part]!);
  const labelOf = (id: string) => setup.panels.find((p) => p.id === id)?.label ?? id;

  const panel = setup.panels.find((p) => p.id === sel) ?? null;
  const at = panel ? (map.get(panel.id) ?? 0) : 0;
  const root = roots[at]!;
  const part = at > 0 ? parts[at - 1]! : null;
  const seat = part ? seatOf(setup, part) : null;
  const seated = seat !== null && seat.level !== "stay" && seat.level !== "hidden";
  const hinge = panel ? setup.hinges.find((h) => h.childId === panel.id) : undefined;
  const itemOf = (key: string) => steps.findIndex((items) => items.some((i) => i.key === key)) + 1;
  const canFront = panel !== null && box.geo.foldTree.panels.some((p) => p.id === panel.id) && frontTurnDeg(box.geo, panel.id) !== null;
  const under = part ? partsOn(setup, part.rootId) : new Set<string>();
  /** Where a part can go: every panel of a part that is in the box and does not lie on it itself. */
  const places = part ? roots.flatMap((r, i) => (r === part.rootId || under.has(r) || (i > 0 && isHidden(parts[i - 1]!)) ? [] : [{ name: nameOf(i), panels: setup.panels.filter((p) => map.get(p.id) === i) }])) : [];
  const change = (patch: Parameters<typeof setSeat>[2]) => part && edit((s) => setSeat(s, part.rootId, patch));

  const textOf = (item: AssemblyItem) => {
    if (item.fold) return { main: labelOf(item.panelId), more: `folds ${Math.abs(item.fold.angleDeg)}° ${item.fold.angleDeg < 0 ? "outward" : "inward"}` };
    const s = seatOf(setup, parts[item.part - 1]!);
    return { main: nameOf(item.part), more: `goes to ${labelOf(s.onId)} (${nameOf(map.get(s.onId) ?? 0)})` };
  };
  const dropProps = (to: number) => ({
    onDragOver: (e: React.DragEvent) => { if (drag) { e.preventDefault(); setOver(to); } },
    onDragLeave: () => setOver((o) => (o === to ? null : o)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (drag) edit((s) => placeItem(s, drag, to)); setDrag(null); setOver(null); },
  });
  /** The gap after `n` steps: what is dropped here gets a step of its own. */
  const gap = (n: number) => (
    <li aria-hidden key={`gap ${n}`} {...dropProps(n + 0.5)} className="-my-2 flex h-6 shrink-0 items-center">
      <span className={`h-1 w-full rounded-full ${over === n + 0.5 ? "bg-primary" : ""}`} />
    </li>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm text-muted-foreground">
          {assembly && !stale ? "Set up by hand." : box.by === "loose" ? "This kind of box is not known yet: the boards only fold. Choose a part and say where it goes." : "Worked out automatically. Any change here makes it your own setup."}
        </p>
        <button type="button" aria-label="Undo" title="Undo" className={iconBtn} disabled={history.past.length === 0} onClick={() => step("past")}><Undo2 className="size-4" aria-hidden /></button>
        <button type="button" aria-label="Redo" title="Redo" className={iconBtn} disabled={history.future.length === 0} onClick={() => step("future")}><Redo2 className="size-4" aria-hidden /></button>
        <Button type="button" variant="outline" size="sm" disabled={assembly === null} onClick={() => void automatic()}><Wand2 className="size-4" aria-hidden /> Use automatic</Button>
      </div>
      {why ? <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">{why}</p> : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="flex h-[28rem] flex-col rounded-2xl border bg-background p-2">
          <BoardsPicture setup={setup} stepOf={stepOf} selected={sel} lit={lit} onSelect={setSel} onLit={setLit} />
        </div>
        <div className="flex h-[28rem] min-w-0">
          <FoldPreview large wrapped geo={shownBox.geo} thickness={shownBox.thickness} materialId={WRAP_PAPERS[0]!.id} color={WRAP_PAPERS[0]!.color} stops={rigidStops(shownBox)} progress={progress} onProgress={setProgress} watermark={watermark} viewRef={view} onPanelClick={setSel} />
        </div>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <section aria-labelledby="split-order" className="flex flex-col gap-2 rounded-2xl border p-3">
          <h3 id="split-order" className="flex items-center gap-1.5 text-sm font-semibold">
            Order
            <InfoTip label="Order">What happens first is at the top. Everything in one step happens at the same time. Drag a row onto a step to put it in that step, or between two steps to give it a step of its own. The arrows do the same.</InfoTip>
          </h3>
          <ol className="flex max-h-[32rem] flex-col gap-2 overflow-y-auto pr-1">
            {gap(0)}
            {steps.flatMap((items, i) => [
              <li key={i} {...dropProps(i + 1)} className={`rounded-xl border ${over === i + 1 ? "border-primary ring-2 ring-primary/30" : ""}`}>
                <div className="flex items-center gap-1 rounded-t-xl bg-muted/60 py-0.5 pr-1 pl-3 text-xs font-medium">
                  <span className="mr-auto">Step {i + 1}</span>
                  <button type="button" aria-label={`Show step ${i + 1} on the box`} title="Show this step" className={iconBtn} onClick={() => playStep(i, steps.length)}><Play className="size-3.5" aria-hidden /></button>
                  <button type="button" aria-label={`Move step ${i + 1} up`} title="Whole step earlier" className={iconBtn} disabled={i === 0 || stale} onClick={() => edit((s) => nudgeStep(s, i + 1, -1))}><ArrowUp className="size-3.5" aria-hidden /></button>
                  <button type="button" aria-label={`Move step ${i + 1} down`} title="Whole step later" className={iconBtn} disabled={i === steps.length - 1 || stale} onClick={() => edit((s) => nudgeStep(s, i + 1, 1))}><ArrowDown className="size-3.5" aria-hidden /></button>
                </div>
                <ul className="flex flex-col p-1">
                  {items.map((item) => {
                    const { main, more } = textOf(item);
                    const alone = items.length === 1;
                    return (
                      <li key={item.key} draggable={!stale} data-item={item.key}
                        onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", item.key); setDrag(item.key); }}
                        onDragEnd={() => { setDrag(null); setOver(null); }}
                        onPointerEnter={() => setLit(item.panelId)} onPointerLeave={() => setLit(null)}
                        className={`flex items-center gap-1 rounded-lg pr-0.5 pl-1 text-sm ${sel === item.panelId ? "bg-primary/10" : "hover:bg-muted/50"} ${drag === item.key ? "opacity-40" : ""}`}>
                        <GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden />
                        <span aria-hidden className="size-2.5 shrink-0 rounded-full border border-black/20" style={{ background: colorOf(item.part) }} />
                        <button type="button" className="min-w-0 flex-1 truncate px-1 py-1.5 text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none" onClick={() => setSel(item.panelId)}>
                          <span className="font-medium">{main}</span> <span className="text-muted-foreground">{more}{item.fold && roots.length > 1 ? `, ${nameOf(item.part)}` : ""}</span>
                        </button>
                        <button type="button" aria-label={`${main} earlier`} title={alone ? "Together with the step before" : "In a step of its own, before"} className={iconBtn} disabled={stale || (alone && i === 0)} onClick={() => edit((s) => nudgeItem(s, item.key, -1))}><ArrowUp className="size-3.5" aria-hidden /></button>
                        <button type="button" aria-label={`${main} later`} title={alone ? "Together with the step after" : "In a step of its own, after"} className={iconBtn} disabled={stale || (alone && i === steps.length - 1)} onClick={() => edit((s) => nudgeItem(s, item.key, 1))}><ArrowDown className="size-3.5" aria-hidden /></button>
                      </li>
                    );
                  })}
                </ul>
              </li>,
              gap(i + 1),
            ])}
          </ol>
        </section>

        <section aria-labelledby="split-place" className="flex flex-col gap-3 rounded-2xl border p-3">
          <h3 id="split-place" className="flex items-center gap-1.5 text-sm font-semibold">
            Parts
            <InfoTip label="Parts">A part is a board, or boards that the paper around them joins. One part lies still, and the others go to a panel of it or of each other. Choose a part here, or click a panel in the drawing, in the 3D box or in the order.</InfoTip>
          </h3>
          <div role="group" aria-label="Parts of the box" className="flex flex-wrap gap-1.5">
            {roots.map((r, i) => (
              <button key={r} type="button" aria-pressed={panel !== null && at === i} onClick={() => setSel(r)} onPointerEnter={() => setLit(r)} onPointerLeave={() => setLit(null)}
                className="flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none aria-pressed:border-primary aria-pressed:bg-primary/10">
                <span aria-hidden className="size-2.5 rounded-full border border-black/20" style={{ background: colorOf(i) }} />
                <span className="max-w-44 truncate">{nameOf(i)}</span>
                {i === 0 ? <span className="text-muted-foreground">lies still</span> : isHidden(parts[i - 1]!) ? <span className="text-muted-foreground">not in 3D</span> : null}
              </button>
            ))}
          </div>

          {panel ? (
            <fieldset key={`panel ${panel.id}`} disabled={stale} className="flex flex-col gap-2 border-t pt-3">
              <legend className="sr-only">The panel</legend>
              <Row label="Panel"><input aria-label="Name of the panel" className={field} maxLength={40} defaultValue={panel.label} onBlur={(e) => { const label = e.target.value.trim(); if (label && label !== panel.label) edit((s) => updatePanel(s, panel.id, { label })); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></Row>
              {hinge && !(part && isHidden(part)) ? (
                <>
                  <Row label="Angle">
                    <span className="flex items-center gap-2">
                      <RangeSlider aria-label="Angle of the fold" className="min-w-0 flex-1" min={1} max={180} step={1} value={Math.abs(hinge.angleDeg)} onChange={(e) => edit((s) => updateHinge(s, hinge.id, { angleDeg: Math.sign(hinge.angleDeg) * Number(e.target.value) }))} />
                      <NumberField label="Angle of the fold in degrees" min={1} max={180} unit="°" value={Math.abs(hinge.angleDeg)} onCommit={(n) => edit((s) => updateHinge(s, hinge.id, { angleDeg: Math.sign(hinge.angleDeg) * Math.round(n) }))} />
                    </span>
                  </Row>
                  <Row label="Direction"><Choice label="Direction of the fold" value={hinge.angleDeg < 0 ? -1 : 1} options={[{ value: 1, label: "Inward (print stays outside)" }, { value: -1, label: "Outward" }]} onChange={(d) => edit((s) => updateHinge(s, hinge.id, { angleDeg: d * Math.abs(hinge.angleDeg) }))} /></Row>
                  <Row label="Folds in step"><NumberField label="Step the panel folds in" min={1} max={steps.length + 1} value={itemOf(hinge.id)} onCommit={(n) => edit((s) => placeItem(s, hinge.id, n > steps.length ? steps.length + 0.5 : Math.round(n)))} /></Row>
                </>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" aria-pressed={setup.frontId === panel.id} disabled={!canFront && setup.frontId !== panel.id} title="The panel that faces the viewer when the box is closed" onClick={() => edit((s) => setFront(s, s.frontId === panel.id ? null : panel.id))}>{setup.frontId === panel.id ? "Front of the box: on" : "Make it the front"}</Button>
                {panel.id !== root ? <Button type="button" variant="outline" size="sm" title="The panel that stays flat while the others of its part fold" onClick={() => edit((s) => rootAt(s, panel.id))}>Make it the base of its part</Button> : null}
              </div>
            </fieldset>
          ) : <p className="border-t pt-3 text-sm text-muted-foreground">Choose a part or a panel to change how it folds and where it goes.</p>}

          {panel ? (
            <fieldset key={`part ${root}`} disabled={stale} className="flex flex-col gap-2 border-t pt-3">
              <legend className="sr-only">Its part</legend>
              <Row label="Part"><input aria-label="Name of the part" className={field} maxLength={40} defaultValue={nameOf(at)} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== nameOf(at)) edit((s) => (part ? updatePartMeta(s, part.rootId, { name }) : setMainName(s, name))); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></Row>
              {part && seat ? (
                <>
                  <Row label="Goes"><Choice<SeatLevel> label="How the part goes in the box" value={seat.level} options={LEVELS} onChange={(level) => edit((s) => setLevel(s, part.rootId, level))} /></Row>
                  {seated ? (
                    <>
                      <Row label="To the panel">
                        <select aria-label="The panel it goes to" className={field} value={seat.onId} onChange={(e) => change({ onId: e.target.value })}>
                          {places.map((g, i) => <optgroup key={i} label={g.name}>{g.panels.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>)}
                        </select>
                      </Row>
                      <Row label="Held"><Choice<NonNullable<PartSeat["pose"]>> label="Which way it is held" value={seat.pose ?? "up"} options={POSES} onChange={(pose) => change({ pose })} /></Row>
                      <Row label={seat.pose === "stand" ? "Edge below" : "Turned"}><Choice label="Turned by" value={seat.turn ?? 0} options={SEAT_TURNS.map((v) => ({ value: v, label: `${v}°` }))} onChange={(turn) => change({ turn })} /></Row>
                      {seat.pose === "stand" ? <Row label="Faces"><Choice label="Turned about the upright by" value={seat.face ?? 0} options={SEAT_TURNS.map((v) => ({ value: v, label: `${v}°` }))} onChange={(face) => change({ face })} /></Row> : null}
                      <Row label="Left to right"><span className="flex gap-2"><Choice<SeatAlign> label="Place from left to right" value={seat.x ?? "middle"} options={ACROSS} onChange={(x) => change({ x })} /><NumberField label="Moved to the right" unit="mm" min={-1000} max={1000} value={seat.shift?.x ?? 0} onCommit={(x) => change({ shift: { x } })} /></span></Row>
                      <Row label="Top to bottom"><span className="flex gap-2"><Choice<SeatAlign> label="Place from top to bottom" value={seat.y ?? "middle"} options={DOWN} onChange={(y) => change({ y })} /><NumberField label="Moved to the bottom" unit="mm" min={-1000} max={1000} value={seat.shift?.y ?? 0} onCommit={(y) => change({ shift: { y } })} /></span></Row>
                      <Row label="Higher by"><NumberField label="Moved up" unit="mm" min={-1000} max={1000} value={seat.shift?.z ?? 0} onCommit={(z) => change({ shift: { z } })} /></Row>
                      <Row label="Comes"><Choice<NonNullable<PartSeat["from"]>> label="The side it comes from" value={seat.from ?? "above"} options={FROM} onChange={(from) => change({ from })} /></Row>
                      <Row label="Goes in step"><NumberField label="Step the part goes to its place in" min={1} max={steps.length + 1} value={itemOf(`move:${part.rootId}`)} onCommit={(n) => edit((s) => placeItem(s, `move:${part.rootId}`, n > steps.length ? steps.length + 0.5 : Math.round(n)))} /></Row>
                    </>
                  ) : null}
                  {seat.level !== "hidden" ? <Button type="button" variant="outline" size="sm" className="w-fit" title="The other parts go to the part that lies still" onClick={() => edit((s) => setMainPart(s, part.rootId))}>Let this part lie still</Button> : null}
                </>
              ) : <p className="text-sm text-muted-foreground">This part lies still. The other parts go to it.</p>}
            </fieldset>
          ) : null}
        </section>
      </div>
    </div>
  );
}
