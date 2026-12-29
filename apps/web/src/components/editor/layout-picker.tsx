"use client";

import { Star } from "lucide-react";
import { startLayoutId, type LayoutItem } from "@/lib/scene-layout";
import { SamplePlaceholder } from "@/components/portal/template-preview";

/**
 * Right bar of the online design page, under the properties: every layout (how the 3D view arranges the boxes) as a picture card, the same
 * cards the shared pages show as Sample tabs, plus "Default". Click one to show the box that way. The checkbox on a card says whether
 * customers get that layout on the shared page of this template ("Default" has none: it is no tab there, only what they see when
 * every layout is off). "All" at the right of the title ticks or unticks every one. The star beside a checkbox says which layout is
 * selected when a customer opens that page; one of the ticked ones always is.
 */
export function LayoutPicker({ layouts, layoutId, onPick, hidden, first, onShown, onFirst }: {
  layouts: LayoutItem[];
  layoutId: string | null;
  onPick: (id: string | null) => void;
  /** Ids of the layouts customers do not see. */
  hidden: readonly string[];
  /** The layout the Client chose to be selected first; null = no choice. */
  first: string | null;
  onFirst: (id: string) => void;
  /** Absent = no checkboxes and stars (a design that has no shared page). */
  onShown?: ((ids: string[], shown: boolean) => void) | undefined;
}) {
  const cards: { id: string | null; name: string; iconUrl: string | null }[] = [{ id: null, name: "Default", iconUrl: null }, ...layouts.map((l) => ({ id: l.id, name: l.name, iconUrl: l.iconUrl ?? null }))];
  const shownIds = layouts.filter((l) => !hidden.includes(l.id)).map((l) => l.id);
  const shownCount = shownIds.length;
  const start = startLayoutId(shownIds, first);
  const all = shownCount === layouts.length;
  return (
    <section aria-label="Layouts of the boxes in the 3D view" className="border-t">
      <div className="flex items-center justify-between px-3 pt-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Layouts</h2>
        {onShown ? (
          <label title={all ? "Hide every layout from customers" : "Show every layout to customers"} className="-my-1 -mr-1 flex cursor-pointer items-center gap-1.5 p-1 text-[11px] font-medium text-muted-foreground select-none hover:text-foreground">
            All
            <input
              type="checkbox"
              checked={all}
              // Some on, some off: a dash. A click then ticks them all.
              ref={(el) => { if (el) el.indeterminate = shownCount > 0 && !all; }}
              onChange={(e) => onShown(layouts.map((l) => l.id), e.target.checked)}
              aria-label="Show all layouts to customers"
              className="block size-3 cursor-pointer accent-foreground"
            />
          </label>
        ) : null}
      </div>
      {onShown ? <p className="px-3 pt-0.5 text-[11px] text-muted-foreground">Customers see the ticked ones. The starred one is selected first.</p> : null}
      <div role="group" aria-label="Layout" className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2 px-3 pt-2 pb-3">
        {cards.map((c) => {
          const on = c.id === layoutId;
          const { id } = c;
          const shown = id === null || !hidden.includes(id);
          return (
            <div key={id ?? "one"} className="relative">
              <button
                type="button"
                aria-pressed={on}
                title={c.name}
                onClick={() => onPick(id)}
                className="group flex w-full flex-col items-center gap-1 rounded-xl p-0.5 text-center focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className={`relative block aspect-square w-full overflow-hidden rounded-xl border bg-card shadow-xs transition-all ${on ? "ring-2 ring-[var(--ink)] ring-offset-2 ring-offset-background" : "group-hover:-translate-y-0.5 group-hover:shadow-md"}`}>
                  {c.iconUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the layout's icon, a small PNG
                    <img src={c.iconUrl} alt="" className={`size-full object-cover transition-opacity ${shown ? "" : "opacity-35"}`} />
                  ) : (
                    <span className={`block size-full transition-opacity ${shown ? "" : "opacity-35"}`}><SamplePlaceholder /></span>
                  )}
                </span>
                <span className={`w-full truncate text-[11px] font-medium ${on ? "text-foreground" : "text-muted-foreground group-hover:text-foreground"}`}>{c.name}</span>
              </button>
              {id !== null && onShown ? (
                // Beside the button, not in it: a click here must not change the layout of the 3D view. The targets are bigger than the star and the box.
                <span className="absolute top-0.5 right-0.5 z-10 flex">
                  <button type="button" aria-pressed={id === start} aria-label={`Select ${c.name} first for customers`} title={id === start ? "Selected first when a customer opens the page" : "Select this one first when a customer opens the page"} onClick={() => onFirst(id)} className="group/star grid h-7 w-6 cursor-pointer place-items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <Star aria-hidden className={`size-3.5 transition-colors ${id === start ? "fill-amber-400 text-amber-600" : "fill-background/80 text-muted-foreground group-hover/star:text-amber-600"}`} />
                  </button>
                  <label title={shown ? "Shown to customers. Untick to hide it." : "Hidden from customers. Tick to show it."} className="cursor-pointer py-2 pr-2 pl-1">
                    <input type="checkbox" checked={shown} onChange={(e) => onShown([id], e.target.checked)} aria-label={`Show ${c.name} to customers`} className="block size-3 cursor-pointer accent-foreground" />
                  </label>
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
