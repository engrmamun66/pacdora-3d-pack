"use client";

import { useId } from "react";
import { Check } from "lucide-react";
import { PaperSwatch } from "@/components/viewer3d/paper-swatch";
import { usePaperPattern } from "@/components/viewer3d/paper-pattern-provider";
import { patternsOf } from "@/lib/paper-patterns";

/**
 * The paper patterns of the chosen material as small cards; the 3D box wears the picked one at once. `picked` null = the customer
 * did not choose: the one from Settings > Paper patterns is marked. Nothing is shown for a material without patterns.
 */
export function PatternPicker({ family, picked, color, thickness, onPick }: { family: string; picked: string | null; color: string; thickness: number; onPick: (id: string) => void }) {
  const uid = useId();
  const shown = usePaperPattern(family, false, picked);
  const patterns = patternsOf(family);
  if (patterns.length < 2) return null;
  return (
    <fieldset className="min-w-0" aria-describedby={`${uid}-note`}>
      <legend className="mb-1 text-xs font-medium">Paper pattern</legend>
      <div className="grid grid-cols-3 gap-2">
        {patterns.map((p) => {
          const on = p.id === shown.id;
          return (
            <label key={`${family}-${p.id}`} title={p.note} className={`relative cursor-pointer overflow-hidden rounded-lg border bg-background transition-shadow has-focus-visible:ring-3 has-focus-visible:ring-ring/50 ${on ? "border-primary ring-1 ring-primary" : "hover:border-foreground/30"}`}>
              <input type="radio" name={`${uid}-pattern`} value={p.id} checked={on} onChange={() => onPick(p.id)} className="sr-only" />
              <PaperSwatch paper={p} color={color} thickness={thickness} width={240} height={132} className="h-11" />
              {on ? <span aria-hidden className="absolute top-1 right-1 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="size-3" /></span> : null}
              <span className={`block truncate border-t px-1.5 py-1 text-center text-[11px] ${on ? "font-medium" : "text-muted-foreground"}`}>{p.name}</span>
            </label>
          );
        })}
      </div>
      <p id={`${uid}-note`} aria-live="polite" className="mt-1.5 text-xs text-muted-foreground">{shown.note}</p>
    </fieldset>
  );
}
