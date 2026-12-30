"use client";

import { useMemo, useState, useTransition } from "react";
import { Check, Undo2 } from "lucide-react";
import { generateDieline } from "@packaging/dieline-engine";
import { savePaperPatterns } from "@/app/doraadmin/actions";
import { MATERIAL_TYPES } from "@/components/dielines/units";
import { Button } from "@/components/ui/button";
import { CartonView } from "@/components/viewer3d/carton-view";
import { PaperSwatch } from "@/components/viewer3d/paper-swatch";
import { boardLookOf } from "@/lib/board-look";
import { notify } from "@/lib/notify";
import { PAPER_FAMILIES, PAPER_PATTERNS, paperPatternOf, type PaperChoice, type PaperFamily } from "@/lib/paper-patterns";
import { SAMPLE_BOXES } from "@/lib/sample-boxes";

/** A usual thickness (mm) of each family, for the sample box. */
const THICKNESS: Readonly<Record<PaperFamily, number>> = { "white-paperboard": 0.5, "kraft-paperboard": 0.46, "art-paper": 0.32, corrugated: 1.5 };

const family = (id: PaperFamily) => {
  const type = MATERIAL_TYPES.find((m) => m.id === id);
  return { label: type?.label ?? id, color: type?.color ?? "#ffffff" };
};

/** Settings > Paper patterns: the patterns of one board family as cards, and a box that wears the picked one at once. Saving saves every family. */
export function PaperPatternsForm({ initial }: { initial: PaperChoice }) {
  const [choice, setChoice] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [open, setOpen] = useState<PaperFamily>("kraft-paperboard");
  const [pending, start] = useTransition();
  const changed = PAPER_FAMILIES.filter((f) => choice[f] !== saved[f]);
  const { label, color } = family(open);
  const look = boardLookOf(open);
  const thickness = THICKNESS[open];
  const box = useMemo(() => generateDieline(SAMPLE_BOXES[0]!.generatorId, { ...SAMPLE_BOXES[0]!.params, thickness }), [thickness]);
  const picked = paperPatternOf(open, choice);

  const save = () =>
    start(async () => {
      try {
        const r = await savePaperPatterns(choice);
        if (r.ok) {
          setSaved(choice);
          notify.success(r.message, { id: "paper-save" });
        } else notify.error(r.message, { id: "paper-save" });
      } catch {
        notify.error("Could not save. Check the connection and try again.", { id: "paper-save" });
      }
    });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="@container flex flex-col gap-5"
    >
      <div role="tablist" aria-label="Paper" className="flex flex-wrap gap-1 self-start rounded-lg border bg-muted/40 p-1">
        {PAPER_FAMILIES.map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={f === open}
            onClick={() => setOpen(f)}
            className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-selected:bg-primary aria-selected:font-medium aria-selected:text-primary-foreground"
          >
            <span aria-hidden className="size-3 rounded-full border border-black/20" style={{ background: family(f).color }} />
            {family(f).label}
            {choice[f] === saved[f] ? null : <span className="size-1.5 rounded-full bg-amber-500"><span className="sr-only">Not saved</span></span>}
          </button>
        ))}
      </div>

      <div className="grid gap-5 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <fieldset>
          <legend className="sr-only">Pattern of {label}</legend>
          <div className="grid gap-3 @md:grid-cols-2 @2xl:grid-cols-1 @4xl:grid-cols-2">
            {PAPER_PATTERNS[open].map((p) => {
              const on = p.id === picked.id;
              return (
                <label key={`${open}-${p.id}`} className={`relative cursor-pointer overflow-hidden rounded-xl border bg-background transition-shadow has-focus-visible:ring-3 has-focus-visible:ring-ring/50 ${on ? "border-primary ring-2 ring-primary" : "hover:border-foreground/30"}`}>
                  <input type="radio" name={`pattern-${open}`} value={p.id} checked={on} onChange={() => setChoice((c) => ({ ...c, [open]: p.id }))} className="sr-only" />
                  <PaperSwatch paper={p} color={color} thickness={thickness} width={600} height={130} className="h-20" />
                  {on ? <span aria-hidden className="absolute top-2 right-2 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"><Check className="size-3.5" /></span> : null}
                  <span className="block border-t px-3 py-2">
                    <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {p.name}
                      {saved[open] === p.id ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-normal text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">On the site</span> : null}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{p.note}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <figure className="self-start overflow-hidden rounded-xl border shadow-xs @2xl:sticky @2xl:top-24">
          <CartonView
            className="h-[26rem] w-full"
            geo={box}
            texture={null}
            textureRect={null}
            progress={1}
            outsideColor={color}
            insideColor={look.inside}
            thickness={thickness}
            boardEdge={{ color: look.edge, flute: look.flute }}
            paper={picked}
            shadowOn
          />
          <figcaption className="border-t bg-background px-3 py-2 text-xs text-muted-foreground">{label}, {picked.name}. Drag to turn the box, scroll to see the paper from close by.</figcaption>
        </figure>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending || changed.length === 0}>{pending ? "Saving…" : "Save patterns"}</Button>
        <Button type="button" variant="ghost" disabled={pending || changed.length === 0} onClick={() => setChoice(saved)}>
          <Undo2 aria-hidden /> Undo changes
        </Button>
        {changed.length > 0 ? <p role="status" className="text-xs text-muted-foreground">Not saved yet: {changed.map((f) => family(f).label).join(", ")}. The site still shows the old pattern.</p> : null}
      </div>
    </form>
  );
}
