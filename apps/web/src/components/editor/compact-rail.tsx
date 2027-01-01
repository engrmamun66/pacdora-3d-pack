"use client";

import { memo, useRef, type ReactNode } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { TAB_H, type SideTab } from "./compact-pref";

const LABEL: Record<SideTab, string> = { uploads: "Uploads", properties: "Artwork & Background", material: "Material", layouts: "Layouts", layers: "Layers" };

/** Ids that tie a tab to its panel (the panels are in artwork-editor.tsx). */
export const sideTabId = (t: SideTab) => `side-tab-${t}`;
export const sidePanelId = (t: SideTab) => `side-panel-${t}`;

/**
 * Holds its content still (no new render) while `still`. The editor renders on every frame while the bar slides, and the lists in
 * the panels can hold hundreds of pictures. What changed meanwhile shows as soon as it is over; the content's own state goes on.
 */
export const Still = memo(function Still({ children }: { still: boolean; children: ReactNode }) {
  return children;
}, (_, next) => next.still);

/**
 * The strip of upright tabs of the compact layout. A click on a tab opens its panel; a click on the open one (or the button at the
 * bottom) folds the panel away. A dot on Artwork & Background says that something is selected while its panel is not in view.
 */
export function CompactRail({ tabs, tab, open, selected, onPick, onOpen }: { /** The tabs to show, from top to bottom. */ tabs: readonly SideTab[]; tab: SideTab; open: boolean; /** How many things are selected on the dieline. */ selected: number; onPick: (t: SideTab) => void; onOpen: (open: boolean) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const Fold = open ? PanelLeftClose : PanelLeftOpen;
  const foldLabel = open ? "Hide the panel: more room for the dieline" : "Show the panel";
  return (
    // Above the panel, and not see-through: the panel slides in and out under it.
    <div className="relative z-10 grid min-h-0 grid-rows-[minmax(0,1fr)] bg-background">
      <div className="flex min-h-0 flex-col items-stretch bg-muted/50">
        <div
          ref={list}
          role="tablist"
          aria-label="Side panels"
          aria-orientation="vertical"
          className="flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-width:none]"
          onKeyDown={(e) => {
            const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
            if (!step) return;
            // Not for the dieline, where the arrow keys move what is selected.
            e.preventDefault();
            e.stopPropagation();
            const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length]!;
            onPick(next);
            list.current?.querySelector<HTMLElement>(`#${sideTabId(next)}`)?.focus();
          }}
        >
          {tabs.map((t) => {
            const on = open && t === tab;
            const dot = t === "properties" && selected > 0 && !on;
            return (
              <button
                key={t}
                type="button"
                role="tab"
                id={sideTabId(t)}
                aria-selected={on}
                aria-controls={sidePanelId(t)}
                tabIndex={t === tab ? 0 : -1}
                title={dot ? `${LABEL[t]}: ${selected} selected` : undefined}
                onClick={() => (on ? onOpen(false) : onPick(t))}
                className={`relative flex ${TAB_H[t]} items-center justify-center border-b text-xs transition-colors outline-none focus-visible:ring-1 focus-visible:ring-blue-500 focus-visible:ring-inset ${on ? "bg-zinc-200 font-semibold text-zinc-950 shadow-[inset_-3px_0_0_var(--color-blue-500)]" : "font-medium text-foreground hover:bg-muted"}`}
              >
                {/* Read from the bottom up, like the back of a book. */}
                <span className="rotate-180 tracking-wide whitespace-nowrap [writing-mode:vertical-rl]">{LABEL[t]}</span>
                {dot ? <span aria-hidden className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-blue-500" /> : null}
              </button>
            );
          })}
        </div>
        <button type="button" aria-label={foldLabel} title={foldLabel} aria-expanded={open} onClick={() => onOpen(!open)} className="grid h-8 shrink-0 place-items-center border-t text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <Fold className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
