"use client";

import type { ReactNode } from "react";
import { Download, X } from "lucide-react";
import { BulkSelect, useBulk } from "./bulk-select";

/** Selection for the template list, with a bar that exports the picked templates. */
export function TemplateBulk({ ids, children }: { ids: string[]; children: ReactNode }) {
  return (
    <BulkSelect ids={ids}>
      {children}
      <ExportBar />
    </BulkSelect>
  );
}

function ExportBar() {
  const { selected, setAll } = useBulk();
  if (selected.size === 0) return null;
  return (
    <div role="region" aria-label="Bulk actions" className="sticky bottom-3 z-20 mx-auto mt-4 flex w-fit max-w-full flex-wrap items-center gap-2 rounded-xl border border-t-[#444444] bg-card px-3 py-2 shadow-[0_-6px_20px_-4px_rgba(0,0,0,0.28)]">
      <span className="text-sm font-medium tabular-nums" aria-live="polite">{selected.size} selected</span>
      <a href={`/api/doraadmin/template-transfer?ids=${[...selected].join(",")}`} download className="flex h-8 items-center gap-1.5 rounded-lg border border-black bg-black px-3 text-[0.8rem] font-medium text-white hover:bg-neutral-800"><Download className="size-3.5" aria-hidden /> Export selected</a>
      <button type="button" onClick={() => setAll(false)} aria-label="Clear the selection" title="Clear the selection" className="grid size-8 place-items-center rounded-lg border hover:bg-muted"><X className="size-4" aria-hidden /></button>
    </div>
  );
}
