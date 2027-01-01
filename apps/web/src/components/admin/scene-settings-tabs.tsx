"use client";

import { Activity, useState, type KeyboardEvent, type ReactNode } from "react";

const TABS = [
  { id: "theme", label: "Theme" },
  { id: "tools", label: "Shadow & tools" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** The two halves of Settings > 3D view. The one that is not shown keeps what was changed in it; only its 3D preview is put away. */
export function SceneSettingsTabs({ theme, tools }: Record<Tab, ReactNode>) {
  const [tab, setTab] = useState<Tab>("theme");
  const panels = { theme, tools };
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = TABS.find((t) => t.id !== tab)!.id;
    setTab(next);
    document.getElementById(`scene-tab-${next}`)?.focus();
  };
  return (
    <>
      <div role="tablist" aria-label="3D view settings" className="mb-3 flex w-fit max-w-full gap-1 rounded-lg border bg-muted/40 p-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            id={`scene-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={t.id === tab}
            aria-controls={`scene-panel-${t.id}`}
            tabIndex={t.id === tab ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={move}
            className="rounded-md px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-selected:bg-primary aria-selected:font-medium aria-selected:text-primary-foreground"
          >
            {t.label}
          </button>
        ))}
      </div>
      {TABS.map((t) => (
        <Activity key={t.id} mode={t.id === tab ? "visible" : "hidden"}>
          <div role="tabpanel" id={`scene-panel-${t.id}`} aria-labelledby={`scene-tab-${t.id}`}>
            {panels[t.id]}
          </div>
        </Activity>
      ))}
    </>
  );
}
