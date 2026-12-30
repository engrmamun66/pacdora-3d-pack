"use client";

import { useOptimistic, useTransition } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { setAdminPageSize } from "@/app/doraadmin/page-size-actions";
import { PAGE_SIZES } from "@/lib/admin-paging";

/** "Per page": keeps the choice for every admin list and opens the first page of this one (`first`, its address with the filters). */
export function PageSizeSelect({ size, first }: { size: number; first: string }) {
  const [pending, start] = useTransition();
  const [shown, show] = useOptimistic(size);
  return (
    <label className="flex items-center gap-2">
      <span>Per page</span>
      <span className="relative">
        <select
          value={shown}
          disabled={pending}
          onChange={(e) => {
            const next = Number(e.target.value);
            start(async () => {
              show(next);
              await setAdminPageSize(next, first);
            });
          }}
          className="h-9 cursor-pointer appearance-none rounded-lg border border-input bg-background pr-8 pl-3 text-sm font-medium text-foreground tabular-nums transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-wait"
        >
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        {pending ? <Loader2 role="status" aria-label="Updating the list" className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 animate-spin" /> : <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2" />}
      </span>
    </label>
  );
}
