"use client";

import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** The soft grey bar with the heading, at the top of a card with p-5 and rounded-2xl. */
export const sectionBar = "-mx-5 -mt-5 rounded-t-2xl border-b bg-muted px-5 py-4";

/**
 * The heading row of a section of the template edit page that opens and closes; the whole bar is the button (closed, the bar is the whole card).
 * `summary` tells what is inside while it is closed, `problem` what is wrong in there. `tip` and `actions` belong to the content, so
 * they show only while it is open.
 */
export function SectionFold({ id, title, controls, open, onToggle, summary, problem = null, tip, actions }: { id: string; title: string; /** The id of what it opens. */ controls: string; open: boolean; onToggle: () => void; summary: string; problem?: string | null; tip?: ReactNode; actions?: ReactNode }) {
  return (
    <div className={`group/fold relative flex items-start gap-3 transition-colors hover:bg-muted/70 ${sectionBar} ${open ? "" : "-mb-5 rounded-b-2xl border-b-0"}`}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 id={id} className="text-lg font-semibold">
            <button type="button" aria-expanded={open} aria-controls={open ? controls : undefined} onClick={onToggle} className={`cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-t-2xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50 ${open ? "" : "after:rounded-b-2xl"}`}>
              {title}
            </button>
          </h2>
          {open && tip ? <span className="relative">{tip}</span> : null}
        </div>
        {open ? (actions ? <div className="relative flex flex-wrap gap-2">{actions}</div> : null) : <p className={`min-w-0 truncate text-sm ${problem ? "text-destructive" : "text-muted-foreground"}`}>{problem ?? summary}</p>}
      </div>
      <ChevronDown className={`mt-1.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover/fold:text-foreground motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden />
    </div>
  );
}
