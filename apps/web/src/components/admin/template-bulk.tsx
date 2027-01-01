"use client";

import { useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronUp, Download, X } from "lucide-react";
import { setTemplateStatuses } from "@/app/doraadmin/template-actions";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { notify } from "@/lib/notify";
import { TEMPLATE_STATUSES, type TemplateStatus } from "@/lib/template-status";
import { BulkSelect, useBulk } from "./bulk-select";

/**
 * Selection for the template list, with a bar that changes the status of the picked templates or exports them. That bar and the page numbers
 * (`pages`) stay at the bottom of the window while the list scrolls, one above the other; on phones only the bar does, for lack of room.
 */
export function TemplateBulk({ ids, pages, children }: { ids: string[]; pages: ReactNode; children: ReactNode }) {
  return (
    <BulkSelect ids={ids}>
      {children}
      {/* The strip under the bars hides the rows that would show between them and the edge of the window. */}
      <div className="pointer-events-none sticky bottom-3 z-20 flex flex-col gap-2 *:pointer-events-auto sm:after:absolute sm:after:inset-x-0 sm:after:top-full sm:after:h-3 sm:after:bg-background empty:hidden max-sm:contents">
        <BulkBar />
        {pages}
      </div>
    </BulkSelect>
  );
}

function BulkBar() {
  const router = useRouter();
  const { selected, setAll } = useBulk();
  const [pending, start] = useTransition();
  if (selected.size === 0) return null;
  // The rows stay picked: a wrong choice is put right at once, and they can be exported next.
  const setStatus = (status: TemplateStatus) =>
    start(async () => {
      try {
        const r = await setTemplateStatuses([...selected], status);
        if (r.ok) {
          notify.success(r.message);
          router.refresh();
        } else notify.error(r.message);
      } catch {
        notify.error("Could not change the status. Please try again.");
      }
    });
  return (
    <div role="region" aria-label="Bulk actions" className="mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-xl border border-t-[#444444] bg-card px-3 py-2 shadow-[0_-6px_20px_-4px_rgba(0,0,0,0.28)] max-sm:sticky max-sm:bottom-3 max-sm:z-20">
      <span className="text-sm font-medium tabular-nums" aria-live="polite">{selected.size} selected</span>
      <DropdownMenu>
        <DropdownMenuTrigger disabled={pending} className="flex h-8 items-center gap-1.5 rounded-lg border bg-background px-3 text-[0.8rem] font-medium hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50">
          {pending ? "Changing…" : "Set status"} <ChevronUp className="size-3.5" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" sideOffset={8} className="w-56">
          {TEMPLATE_STATUSES.map((s) => (
            <DropdownMenuItem key={s.value} onClick={() => setStatus(s.value)} className="justify-between gap-3">
              {s.label} <span className="text-xs text-muted-foreground">{s.public ? "Clients see it" : "Hidden from clients"}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <a href={`/api/doraadmin/template-transfer?ids=${[...selected].join(",")}`} download className="flex h-8 items-center gap-1.5 rounded-lg border border-black bg-black px-3 text-[0.8rem] font-medium text-white hover:bg-neutral-800"><Download className="size-3.5" aria-hidden /> Export selected</a>
      <button type="button" onClick={() => setAll(false)} aria-label="Clear the selection" title="Clear the selection" className="grid size-8 place-items-center rounded-lg border hover:bg-muted"><X className="size-4" aria-hidden /></button>
    </div>
  );
}
