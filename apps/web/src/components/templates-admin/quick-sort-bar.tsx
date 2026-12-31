"use client";

import { InfoTip } from "./help-tip";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDownToLine, ChevronDown, ChevronUp, GripVertical, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createSize } from "@/lib/saved-size";

const MIN_H = 150;
/** Height the bar opens with (and returns to on a double-click on the grip). */
const START_H = 200;
/** The height the admin dragged the bar to is remembered for the next visit. */
const barSize = createSize("quick-sort-bar-height", START_H, MIN_H, 4000);
/** How long a chip takes to slide in or out (ms); a little more than the CSS animation. */
const CHIP_MS = 240;
/** How long the bar takes to slide up or down (ms); the editor waits this long before it lets go of the sort. */
export const QUICK_SLIDE_MS = 260;

/** How long a step takes to slide to its new place after an arrow moved it (ms). */
const MOVE_MS = 280;

const NONE: readonly string[] = [];

export interface QuickItem {
  /** The chip. */
  id: string;
  /** The fold line it stands for; a line in several steps has a chip in each. */
  line: string;
  label: string;
  /** Which way the panel goes in this step, for a line that is in several ("90° out"). */
  note?: string | undefined;
  /** The step the line was given; lines with the same step fold together. */
  step: number;
  /** It is not a fold: a part of the box goes to its place in this step. */
  move?: boolean | undefined;
  /** The part of the box it belongs to, and its colour on the drawing: parts often have panels with the same names. */
  part?: { name: string; color: string } | undefined;
}

/**
 * Quick sort bar, fixed to the bottom of the window while it is open (it does not move when the page scrolls).
 * An empty placeholder of the same height sits in the page, so nothing hides behind the bar and the bar keeps the editor's left edge and width.
 * The fold lines the admin clicked are shown in groups, one group per step. Step 1 is open at first, and "Add step" opens
 * a new one right after the open step: the lines clicked from then on join it. Lines of one step fold together. A line can be in
 * several steps (its panel is bent one way, and later the other): it has a chip in each, with its angle on it. The arrows at the
 * right of a step move it, with its lines, before or after its neighbour. Drag a chip into another step
 * (or focus it and press Alt + left or right arrow), press x to drop it, Apply to use it.
 */
export function QuickSortBar({
  items,
  step,
  strict,
  onStrictChange,
  preview,
  onPreviewChange,
  total,
  onAddStep,
  onSelectStep,
  onEdit,
  onHover,
  partNames,
  activeId = null,
  lightIds = NONE,
  count,
  parts = false,
  onSetStep,
  onMove,
  onMoveStep,
  onRemoveStep,
  onRemove,
  onClear,
  onApply,
  onCancel,
  bottom,
  closing = false,
}: {
  items: QuickItem[];
  /** The step the next clicked line joins. */
  step: number;
  /** How many panels fold in all (every fold line swings one panel): the number to pick from. */
  total: number;
  /** Whether only the panels in the steps fold in the 3D preview (the others stay flat). Nothing to choose while the preview is off. */
  strict: boolean;
  onStrictChange: (on: boolean) => void;
  /** Whether the 3D box folds in the order being sorted. */
  preview: boolean;
  onPreviewChange: (on: boolean) => void;
  /** Make a new empty step right after the open one, and open it. */
  onAddStep: () => void;
  /** Make this step the open one: the lines clicked next join it. */
  onSelectStep: (step: number) => void;
  /** A chip's name was clicked: edit that line's step, angle, kind and direction. */
  onEdit: (id: string) => void;
  /** Names of the part(s) being sorted now (the box, a lid...). Absent when the sheet is a single piece. */
  partNames?: readonly string[];
  /** The pointer (or keyboard focus) is on this line's chip, or left it (null): the editor lights the panel it swings on the sheet and in 3D. */
  onHover?: (id: string | null) => void;
  /** The line being edited in the side panel: its chip stays highlighted. */
  activeId?: string | null;
  /** The chips of the panel under the pointer on the sheet or in the 3D view: they blink, and the first one's step is scrolled into view. */
  lightIds?: readonly string[];
  /** How many steps to show (empty ones too), at least. */
  count: number;
  /** A box of several parts: next to folds there are parts that go to their place (`move` of an item). */
  parts?: boolean;
  /** Give a line this step. */
  onSetStep: (id: string, step: number) => void;
  /** Put a line in a step just before another line of it (`beforeId`), or at the end of the step when `beforeId` is null. */
  onMove: (id: string, step: number, beforeId: string | null) => void;
  /** A whole step, with its lines, changes places with the step before (-1) or after (1) it. */
  onMoveStep: (step: number, by: -1 | 1) => void;
  /** Drop a whole step with its lines; the steps after it move up one. */
  onRemoveStep: (step: number) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onApply: () => void;
  onCancel: () => void;
  /** Distance from the window bottom (CSS length), so the bar clears a sticky save bar. */
  bottom: string;
  /** The bar is leaving: it slides down instead of sitting there. */
  closing?: boolean;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStep, setOverStep] = useState<number | null>(null);
  // Where a dragged chip would land: before or after this chip.
  const [landing, setLanding] = useState<{ id: string; after: boolean } | null>(null);
  // Height of the bar. The grip at the top centre makes it taller (as tall as the window allows) so more steps show at once.
  const [savedHeight, setHeight] = barSize.useSize();
  // A height saved on a bigger window must still fit this one.
  const height = typeof window === "undefined" ? savedHeight : Math.min(savedHeight, Math.max(MIN_H, window.innerHeight - 80));
  // The placeholder in the page tells where the bar goes sideways (the editor's column); the bar itself is fixed to the window.
  const slot = useRef<HTMLDivElement>(null);
  const [column, setColumn] = useState<{ left: number; width: number } | null>(null);
  useEffect(() => {
    const el = slot.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setColumn((c) => (c && c.left === r.left && c.width === r.width ? c : { left: r.left, width: r.width }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  const grip = useRef<{ y: number; h: number } | null>(null);
  const maxH = () => Math.max(MIN_H, window.innerHeight - 80);
  const resize = (h: number) => setHeight(Math.min(maxH(), h));

  // Chips slide in from the right when a line joins, and slide back out when it leaves. A removed chip stays on screen
  // (in `leaving`) until its exit animation is done; `fresh` holds the chips that have just joined.
  const [seen, setSeen] = useState(items);
  const [fresh, setFresh] = useState<string[]>([]);
  const [leaving, setLeaving] = useState<QuickItem[]>([]);
  if (seen !== items) {
    setSeen(items);
    const gone = seen.filter((p) => !items.some((i) => i.id === p.id));
    const added = items.filter((i) => !seen.some((p) => p.id === i.id)).map((i) => i.id);
    if (gone.length) setLeaving((l) => [...l.filter((x) => !gone.some((g) => g.id === x.id) && !items.some((i) => i.id === x.id)), ...gone]);
    else if (leaving.some((x) => items.some((i) => i.id === x.id))) setLeaving((l) => l.filter((x) => !items.some((i) => i.id === x.id)));
    if (added.length) setFresh((f) => [...f, ...added]);
  }
  useEffect(() => {
    if (!leaving.length && !fresh.length) return;
    const timer = window.setTimeout(() => {
      setLeaving([]);
      setFresh([]);
    }, CHIP_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, fresh]);

  // "Add step" opens a new group after the open one, and the arrows move a group: when it ends up out of view, glide the list to it.
  const list = useRef<HTMLOListElement>(null);
  /** Scroll only the list (not the page), and only as far as needed to show this whole step. */
  const reveal = (group: HTMLElement) => {
    const box = list.current;
    if (!box) return;
    const top = group.offsetTop - box.offsetTop; // both are measured from the bar
    const bottom = top + group.offsetHeight;
    const to = top < box.scrollTop ? top : bottom > box.scrollTop + box.clientHeight ? bottom - box.clientHeight : null;
    if (to !== null) box.scrollTo({ top: to, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const scrollToNew = useRef(false);
  useEffect(() => {
    if (!scrollToNew.current) return;
    scrollToNew.current = false;
    const group = list.current?.querySelector<HTMLElement>(`[data-step="${step}"]`);
    if (group) reveal(group);
  }, [step]);

  const groupOf = (n: number) => list.current?.querySelector<HTMLElement>(`[data-step="${n}"]`) ?? null;
  // An arrow moved a step to `step`, `by` one place. `tops` = where that step and the one it changes places with were on screen just
  // before (mid-slide too, when the arrow is pressed again quickly).
  const [moved, setMoved] = useState<{ step: number; by: -1 | 1; tops: readonly [number, number] } | null>(null);
  const moveStep = (n: number, by: -1 | 1) => {
    const topOf = (k: number) => groupOf(k)?.getBoundingClientRect().top ?? 0;
    setMoved({ step: n + by, by, tops: [topOf(n), topOf(n + by)] });
    onMoveStep(n, by);
  };
  useLayoutEffect(() => {
    if (!moved) return;
    const group = groupOf(moved.step);
    const other = groupOf(moved.step - moved.by);
    if (!group || !other) return;
    // The two rows have swapped what they show: each starts where its step was, and slides to where it is now. The moved one goes over
    // the other, on a solid ground (the rows are see-through).
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const rows = [group, other];
      for (const row of rows) {
        row.style.transition = "none"; // the row takes the look of its new step at once, not fading into it
        for (const a of row.getAnimations()) a.cancel();
      }
      const now = rows.map((row) => row.getBoundingClientRect().top);
      rows.forEach((row, i) => {
        const tint = getComputedStyle(row).backgroundColor;
        row.style.transition = "";
        const ground = { backgroundColor: "var(--card)", backgroundImage: `linear-gradient(${tint}, ${tint})`, zIndex: i === 0 ? 2 : 1 };
        const lift = i === 0 ? "0 6px 16px -4px rgba(0,0,0,0.3)" : "none";
        const timing = { duration: MOVE_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
        // The slide is an animation of its own: with nothing but a transform in it the browser runs it off the main thread, so it stays
        // smooth while the 3D box is built again for the new order.
        row.animate([{ transform: `translateY(${moved.tops[i]! - now[i]!}px)` }, { transform: "none" }], timing);
        row.animate([{ ...ground, boxShadow: lift }, { ...ground, boxShadow: "0 0 0 0 rgba(0,0,0,0)" }], timing);
      });
    }
    // The focus goes along to the same arrow of that step (the other one when it is at an end), so it can be pressed again to move the
    // step further.
    const arrow = (by: number) => group.querySelector<HTMLButtonElement>(`[data-move="${by}"]:not(:disabled)`);
    (arrow(moved.by) ?? arrow(-moved.by))?.focus({ preventScroll: true });
    reveal(group);
  }, [moved]);

  // A panel under the pointer elsewhere: bring its (first) step into view in the list (only the list scrolls, not the page).
  const firstLit = lightIds[0];
  useEffect(() => {
    if (!firstLit) return;
    const box = list.current;
    const chip = box?.querySelector<HTMLElement>(`[data-chip="${CSS.escape(firstLit)}"]`);
    const group = chip?.closest<HTMLElement>("[data-step]");
    if (!box || !group) return;
    const top = group.offsetTop;
    const bottom = top + group.offsetHeight;
    if (top >= box.scrollTop && bottom <= box.scrollTop + box.clientHeight) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ top: Math.max(0, top - 4), behavior: reduce ? "auto" : "smooth" });
  }, [firstLit]);

  // One group per step in use, in order; the open step is always shown, even while it is still empty.
  const last = Math.max(count, step, ...items.map((i) => i.step), ...leaving.map((i) => i.step));
  const stepNumbers = Array.from({ length: last }, (_, i) => i + 1);
  const groups = stepNumbers.map((n) => ({ step: n, items: items.filter((i) => i.step === n), out: leaving.filter((i) => i.step === n) }));
  const usedSteps = groups.filter((g) => g.items.length).length;
  const picked = new Set(items.map((i) => i.line)).size;
  const idle = items.length === 0 && step === 1;
  // At the very bottom of the window the bar sits flush with it (square bottom); above a save bar it floats as a card.
  const flush = parseFloat(bottom) === 0;

  return (
    <>
    <div ref={slot} aria-hidden style={{ height }} />
    {/* In <body>, not here: a parent with a transform or filter would make "fixed" relative to itself and push the bar sideways. */}
    {typeof document === "undefined" ? null : createPortal(<section
      aria-label="Quick sort"
      style={{ bottom, height, left: column?.left ?? 0, width: column?.width ?? "100%", visibility: column ? "visible" : "hidden" }}
      className={`${closing ? "quick-down" : "quick-up"} fixed z-20 flex flex-col gap-2 border-t border-t-[#444444] ${flush ? "rounded-t-xl" : "rounded-xl"} bg-card px-4 py-2.5 shadow-[0_-6px_20px_-4px_rgba(0,0,0,0.28)]`}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize the quick sort bar"
        aria-valuemin={MIN_H}
        aria-valuenow={height}
        tabIndex={0}
        title="Drag up or down to resize. Double-click to reset."
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          grip.current = { y: e.clientY, h: height };
        }}
        onPointerMove={(e) => grip.current && resize(grip.current.h + (grip.current.y - e.clientY))}
        onPointerUp={() => (grip.current = null)}
        onPointerCancel={() => (grip.current = null)}
        onDoubleClick={() => setHeight(START_H)}
        onKeyDown={(e) => {
          const next = e.key === "ArrowUp" ? height + 24 : e.key === "ArrowDown" ? height - 24 : e.key === "Home" ? START_H : null;
          if (next === null) return;
          e.preventDefault();
          resize(next);
        }}
        className="group absolute -top-3 left-1/2 flex h-6 w-20 -translate-x-1/2 cursor-ns-resize touch-none items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span aria-hidden className="h-1.5 w-12 rounded-full bg-neutral-400 shadow-xs transition-colors group-hover:bg-neutral-600 group-focus-visible:bg-neutral-600 dark:bg-neutral-500" />
      </div>

      {/* Top row: what this is, what the next click does, and the buttons. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-1">
          <h3 className="text-sm font-semibold">Quick sort</h3>
          {partNames && partNames.length ? (
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary" title="The part being sorted now. Every part has its own steps." aria-label={`${partNames.length === 1 ? "Part" : "Parts"} being sorted: ${partNames.join(", ")}`}>
              {partNames.length === 1 ? "Part" : "Parts"}: {partNames.join(", ")}
            </span>
          ) : null}
          <InfoTip label="Quick sort">{parts ? "This box is put together from several parts, in one list of steps. A click on a panel adds its fold to the open step; a click on the base of a part adds the moment the part goes to its place (the chip with an arrow). Click the name on such a chip to change where it goes. " : null}Click a step to open it, then click fold lines on the picture: they join the open step (now step {step}); click a line that is in the open step to take it out. A click on a panel in the 3D view only adds. A panel can be in several steps: open another step and click it again, and it folds there too, with the same angle and direction. Click the name on a chip to change the angle and direction of that step, for example to bend the panel back the other way, or to make it flat again. Add step makes a new empty step right after the open one. The arrows at the right of a step move it up or down with its lines. Lines with the same step fold together. Drag a chip into another step to move it, or onto another chip to put it before or after that chip. Strict: only the panels in the steps fold in the 3D view, the others stay flat. It changes the preview only: after Apply, panels that are in no step still fold, after the last step.</InfoTip>
        </div>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {`${picked} ${picked === 1 ? "panel" : "panels"} selected / ${total} ${total === 1 ? "panel" : "panels"}${items.length ? ` - in ${usedSteps} ${usedSteps === 1 ? "step" : "steps"}` : ""}`}
        </p>
        <label className="ml-auto flex shrink-0 cursor-pointer items-center gap-1.5 text-sm">
          <input type="checkbox" checked={preview} onChange={(e) => onPreviewChange(e.target.checked)} className="size-4 accent-foreground" />
          Preview 3D folding
        </label>
        <label
          className="flex shrink-0 cursor-pointer items-center gap-1.5 text-sm has-disabled:cursor-not-allowed has-disabled:opacity-50"
          title={preview ? "Only the panels in the steps below fold in 3D; the others stay flat, even when the fold is fully closed" : "Turn on Preview 3D folding first"}
        >
          <input type="checkbox" checked={strict} disabled={!preview} onChange={(e) => onStrictChange(e.target.checked)} className="size-4 accent-foreground" />
          Strict
        </label>
        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" variant="dark" size="sm" onClick={() => {
            scrollToNew.current = true;
            onAddStep();
          }} title={`Make a new empty step after step ${step}: the lines you click next join it`}>
            <Plus className="size-4" aria-hidden /> Add step
          </Button>
          <Button type="button" variant="dark" size="sm" disabled={idle} onClick={onClear} title="Remove every line and step"><Trash2 className="size-4" aria-hidden /> Clear</Button>
          <Button type="button" variant="destructive" size="sm" onClick={onCancel}>Cancel</Button>
          <Button type="button" variant="dark" size="sm" disabled={!items.length} onClick={onApply}>Apply</Button>
        </div>
      </div>

      {/* The steps, one group each. */}
      <ol ref={list} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pb-0.5" aria-label="Fold steps, in order. Lines of one step fold together.">
        {groups.map((g) => {
          const open = g.step === step;
          const target = dragId !== null && overStep === g.step;
          return (
            <li
              key={g.step}
              data-step={g.step}
              data-lit={g.items.some((x) => lightIds.includes(x.id)) ? "" : undefined}
              onDragOver={(e) => {
                if (dragId) {
                  e.preventDefault();
                  setOverStep(g.step);
                }
              }}
              onClick={() => onSelectStep(g.step)}
              onDragLeave={() => setOverStep((s) => (s === g.step ? null : s))}
              onDrop={(e) => {
                e.preventDefault();
                if (dragId) onSetStep(dragId, g.step);
                setDragId(null);
                setOverStep(null);
              }}
              className={`flex shrink-0 flex-wrap items-center gap-1.5 rounded-xl border py-1.5 pr-2 pl-1.5 cursor-pointer transition-colors ${open ? "border-primary/50 bg-primary/5" : "bg-muted/30 hover:bg-muted/50"} ${g.items.some((x) => lightIds.includes(x.id)) ? "border-amber-400 ring-2 ring-amber-300/60" : ""} ${target ? "border-primary bg-primary/10 ring-2 ring-primary/30" : ""}`}
            >
              <button type="button" aria-pressed={open} aria-label={`Open step ${g.step}: the lines you click next join it`} className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold tabular-nums focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${open ? "bg-primary text-primary-foreground" : "bg-foreground/10 text-foreground"}`}>Step {g.step}</button>
              {g.items.length === 0 ? <span className="px-1 text-xs text-muted-foreground">{parts ? "Click a panel to fold it here, or the base of a part to put the part in its place" : "Click fold lines to add them here"}</span> : null}
              {g.items.map((it, at) => (
                <div
                  key={it.id}
                  data-chip={it.id}
                  draggable
                  onDragOver={(e) => {
                    if (!dragId || dragId === it.id) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    setOverStep(g.step);
                    setLanding({ id: it.id, after: e.clientX > r.left + r.width / 2 });
                  }}
                  onDragLeave={() => setLanding((c) => (c?.id === it.id ? null : c))}
                  onDrop={(e) => {
                    if (!dragId) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const after = landing?.id === it.id && landing.after;
                    onMove(dragId, g.step, after ? (g.items[at + 1]?.id ?? null) : it.id);
                    setDragId(null);
                    setOverStep(null);
                    setLanding(null);
                  }}
                  onDragStart={(e) => {
                    setDragId(it.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", it.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOverStep(null);
                    setLanding(null);
                  }}
                  onPointerEnter={() => onHover?.(it.id)}
                  onPointerLeave={() => onHover?.(null)}
                  onFocus={() => onHover?.(it.id)}
                  onBlur={() => onHover?.(null)}
                  className={`flex shrink-0 cursor-grab items-center gap-1 rounded-lg border border-b-2 py-0.5 pr-0.5 pl-0.5 text-xs shadow-xs transition-opacity active:cursor-grabbing ${lightIds.includes(it.id) ? "animate-pulse border-amber-500 border-b-amber-500 bg-amber-100 ring-2 ring-amber-400 dark:bg-amber-500/20" : activeId === it.id ? "border-primary border-b-primary bg-primary/10 ring-2 ring-primary/40" : "border-b-[#444444] bg-background dark:border-b-white/70"} ${dragId === it.id ? "opacity-40" : ""} ${landing?.id === it.id && dragId ? (landing.after ? "shadow-[3px_0_0_0_var(--color-primary)]" : "shadow-[-3px_0_0_0_var(--color-primary)]") : ""} ${fresh.includes(it.id) ? "chip-in" : ""}`}
                >
                  <GripVertical className="size-3 text-muted-foreground" aria-hidden />
                  <button
                    type="button"
                    className="max-w-56 truncate rounded px-1 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    title={`Edit ${it.label}${it.part && !it.move ? ` (${it.part.name})` : ""}`}
                    aria-label={`Step ${it.step}: ${it.label}${it.part && !it.move ? ` of ${it.part.name}` : ""}${it.note ? `, ${it.note}` : ""}. Click to edit it. Alt plus left or right arrow moves it to another step.`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit(it.id);
                    }}
                    onKeyDown={(e) => {
                      if (!e.altKey) return;
                      if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                        e.preventDefault();
                        if (it.step > 1) onSetStep(it.id, it.step - 1);
                      } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                        e.preventDefault();
                        onSetStep(it.id, it.step + 1);
                      }
                    }}
                  >
                    {it.part ? <span aria-hidden className="mr-1 inline-block size-2 rounded-full border border-black/25" style={{ background: it.part.color }} /> : null}
                    {it.move ? <ArrowDownToLine className="mr-1 inline size-3 align-[-1px] text-blue-600" aria-hidden /> : null}
                    {it.label}
                    {it.note ? <span className="ml-1 text-[11px] text-muted-foreground tabular-nums">{it.note}</span> : null}
                  </button>
                  <button
                    type="button"
                    aria-label={it.note ? `Remove ${it.label} from step ${it.step}` : `Remove ${it.label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(it.id);
                    }}
                    className="grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </div>
              ))}
              {g.out.map((it) => (
                <div key={`out-${it.id}`} aria-hidden className="chip-out flex shrink-0 items-center gap-1 rounded-lg border border-b-2 border-b-[#444444] bg-background dark:border-b-white/70 py-0.5 pr-0.5 pl-0.5 text-xs shadow-xs">
                  <GripVertical className="size-3 text-muted-foreground" aria-hidden />
                  <span className="max-w-56 truncate px-1">{it.part ? <span className="mr-1 inline-block size-2 rounded-full border border-black/25" style={{ background: it.part.color }} /> : null}{it.move ? <ArrowDownToLine className="mr-1 inline size-3 align-[-1px] text-blue-600" aria-hidden /> : null}{it.label}{it.note ? <span className="ml-1 text-[11px] text-muted-foreground tabular-nums">{it.note}</span> : null}</span>
                  <span className="grid size-5 place-items-center"><X className="size-3" aria-hidden /></span>
                </div>
              ))}
              {groups.length > 1 ? (
                <div className="ml-auto flex shrink-0 items-center">
                  {([[-1, "up", ChevronUp], [1, "down", ChevronDown]] as const).map(([by, way, Icon]) => (
                    <button
                      key={way}
                      type="button"
                      data-move={by}
                      disabled={g.step + by < 1 || g.step + by > last}
                      aria-label={`Move step ${g.step} ${way}`}
                      title={`Move step ${g.step} ${way}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        moveStep(g.step, by);
                      }}
                      className="grid size-6 place-items-center rounded-full text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default disabled:opacity-30"
                    >
                      <Icon className="size-4" aria-hidden />
                    </button>
                  ))}
                </div>
              ) : null}
              {groups.length > 1 || g.items.length > 0 ? (
                <button
                  type="button"
                  aria-label={`Remove step ${g.step}${g.items.length ? " and its lines" : ""}`}
                  title={g.items.length ? `Remove step ${g.step} and its lines` : `Remove step ${g.step}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveStep(g.step);
                  }}
                  className={`${groups.length > 1 ? "ml-1" : "ml-auto"} grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none`}
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>, document.body)}
    </>
  );
}
