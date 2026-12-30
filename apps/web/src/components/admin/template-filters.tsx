"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, X } from "lucide-react";
import { TEMPLATE_STATUSES } from "@/lib/template-status";

export interface TemplateFilterValues {
  q: string;
  cat: string;
  source: string;
  status: string;
}

const NONE: TemplateFilterValues = { q: "", cat: "", source: "", status: "" };
const field = "h-9 rounded-lg border border-input bg-card px-2 text-sm";

/**
 * The filter bar of the template list. The statuses are buttons that apply at once (with whatever is typed or chosen in the
 * other fields); the other fields apply with Filter or Enter. Every change goes into the page address and starts at page 1.
 */
export function TemplateFilters({ values, categories, counts, total }: {
  /** The filters that are on now. */
  values: TemplateFilterValues;
  categories: { id: string; name: string; kind: string }[];
  /** How many templates each status has with the other filters on, and all of them together. */
  counts: Record<string, number>;
  total: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [draft, setDraft] = useState(values);
  const search = useRef<HTMLInputElement>(null);
  // Follow the address (the back button, a link): the fields show the filters that are really on.
  const [seen, setSeen] = useState(values);
  if (seen.q !== values.q || seen.cat !== values.cat || seen.source !== values.source || seen.status !== values.status) {
    setSeen(values);
    setDraft(values);
  }

  const go = (over: Partial<TemplateFilterValues> = {}) => {
    const next = { ...draft, ...over };
    next.q = next.q.trim();
    setDraft(next);
    const params = new URLSearchParams(Object.entries(next).filter(([, v]) => v));
    start(() => router.push(`/doraadmin/templates${params.size ? `?${params}` : ""}`));
  };
  const set = (patch: Partial<TemplateFilterValues>) => setDraft((d) => ({ ...d, ...patch }));
  const filtered = Object.values(values).some(Boolean) || Object.values(draft).some(Boolean);

  return (
    <form
      className="-mt-2 flex flex-col gap-3"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <label className="sr-only" htmlFor="q">Search name or slug</label>
          <input ref={search} id="q" name="q" value={draft.q} maxLength={100} autoComplete="off" placeholder="Search name or slug" onChange={(e) => set({ q: e.target.value })} className={`${field} w-64 pr-8`} />
          {draft.q ? (
            <button
              type="button"
              aria-label="Clear the search"
              title="Clear the search"
              onClick={() => {
                if (values.q) go({ q: "" });
                else set({ q: "" });
                search.current?.focus();
              }}
              className="absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
        <label className="sr-only" htmlFor="cat">Category</label>
        <select id="cat" name="cat" value={draft.cat} onChange={(e) => set({ cat: e.target.value })} className={field}>
          <option value="">All categories</option>
          {(["use", "model"] as const).map((k) => (
            <optgroup key={k} label={k === "use" ? "By uses" : "By models"}>
              {categories.filter((c) => c.kind === k).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </optgroup>
          ))}
        </select>
        <label className="sr-only" htmlFor="source">Source</label>
        <select id="source" name="source" value={draft.source} onChange={(e) => set({ source: e.target.value })} className={field}>
          <option value="">Any source</option>
          <option value="builtin">Built-in (parametric)</option>
          <option value="svg">Imported SVG</option>
          <option value="split">Split (separate pieces)</option>
        </select>
        <button type="submit" className="h-9 rounded-lg border bg-card px-3 text-sm hover:bg-muted">Filter</button>
        {filtered ? <button type="button" onClick={() => go(NONE)} className="h-9 rounded-lg px-2 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">Clear all</button> : null}
        {pending ? <Loader2 role="status" className="size-4 animate-spin text-muted-foreground" aria-label="Updating the list" /> : null}
      </div>
      <div role="group" aria-label="Status" className="flex flex-wrap gap-1.5">
        {[{ value: "", label: "All", count: total }, ...TEMPLATE_STATUSES.map((s) => ({ value: s.value as string, label: s.label as string, count: counts[s.value] ?? 0 }))].map((s) => {
          const on = values.status === s.value;
          return (
            <button
              key={s.value || "all"}
              type="button"
              aria-pressed={on}
              onClick={() => go({ status: s.value })}
              className={`inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${on ? "border-primary bg-primary font-medium text-primary-foreground" : "bg-card hover:bg-muted"} ${s.count || on ? "" : "text-muted-foreground"}`}
            >
              {s.label}
              <span className="text-xs tabular-nums opacity-70">{s.count}</span>
            </button>
          );
        })}
      </div>
    </form>
  );
}
