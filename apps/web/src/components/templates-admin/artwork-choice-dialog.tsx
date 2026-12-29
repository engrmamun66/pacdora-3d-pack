"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Ban, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { loadArtworkChoices, type ArtworkChoice } from "@/app/doraadmin/template-view-actions";

const artworkUrl = (id: string) => `/api/artworks/${encodeURIComponent(id)}/image`;

const stepButton = "grid size-9 shrink-0 place-items-center rounded-lg border border-input bg-background outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

/** Pick one picture of the artwork library (or none). Mount it to open it: the list is loaded then. */
export function ArtworkChoiceDialog({ current, onPick, onClose }: { current: ArtworkChoice | null; onPick: (a: ArtworkChoice | null) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const [items, setItems] = useState<ArtworkChoice[] | "error" | null>(null);
  const [category, setCategory] = useState(current?.category ?? "");
  const [q, setQ] = useState("");

  useEffect(() => {
    let live = true;
    loadArtworkChoices()
      .then((r) => live && setItems(r))
      .catch(() => live && setItems("error"));
    return () => {
      live = false;
    };
  }, []);

  const all = useMemo(() => (Array.isArray(items) ? items : []), [items]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of all) if (a.category) m.set(a.category, (m.get(a.category) ?? 0) + 1);
    return [...m];
  }, [all]);
  // A category that was renamed meanwhile filters nothing.
  const group = counts.some(([c]) => c === category) ? category : "";
  const list = useRef<HTMLDivElement>(null);
  const show = (next: string) => {
    setCategory(next);
    list.current?.scrollTo({ top: 0 });
  };
  /** The category before (-1) or after (1) this one, "All artwork" included; past the end it starts again. */
  const step = (by: 1 | -1) => {
    const every = ["", ...counts.map(([c]) => c)];
    show(every[(every.indexOf(group) + by + every.length) % every.length]!);
  };
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((a) => (!group || a.category === group) && words.every((w) => `${a.name} ${a.category}`.toLowerCase().includes(w)));
  }, [all, group, q]);

  const pick = (a: ArtworkChoice | null) => {
    onPick(a);
    ref.current?.close();
  };
  const tile = (on: boolean) => `block aspect-square w-full overflow-hidden rounded-lg border bg-muted outline-none transition-shadow hover:ring-2 hover:ring-ring focus-visible:ring-3 focus-visible:ring-ring ${on ? "ring-2 ring-foreground ring-offset-2 ring-offset-background" : ""}`;

  return (
    <dialog
      ref={(el) => {
        ref.current = el;
        if (el && !el.open) el.showModal();
      }}
      onClose={(e) => {
        e.stopPropagation(); // React passes "close" on to the dialog this one may be opened from, which would close too
        onClose();
      }}
      onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      aria-labelledby="artwork-choice-title"
      className="m-auto w-[min(46rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/40"
    >
      <div className="flex max-h-[min(44rem,calc(100dvh-1.5rem))] flex-col">
        <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
          <h2 id="artwork-choice-title" className="font-semibold">Artwork on the box</h2>
          <button type="button" aria-label="Close" className="rounded p-1 hover:bg-muted" onClick={() => ref.current?.close()}><X className="size-4" /></button>
        </div>
        <div className="flex flex-wrap gap-2 border-b px-5 py-3">
          <span className="flex min-w-0 flex-1 basis-60 gap-1.5">
            <select aria-label="Artwork category" value={group} onChange={(e) => show(e.target.value)} className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              <option value="">All artwork ({all.length})</option>
              {counts.map(([c, n]) => <option key={c} value={c}>{c} ({n})</option>)}
            </select>
            <button type="button" aria-label="Previous category" title="Previous category" disabled={counts.length === 0} onClick={() => step(-1)} className={stepButton}><ChevronLeft className="size-4" aria-hidden /></button>
            <button type="button" aria-label="Next category" title="Next category" disabled={counts.length === 0} onClick={() => step(1)} className={stepButton}><ChevronRight className="size-4" aria-hidden /></button>
          </span>
          <span className="relative min-w-0 flex-1 basis-48">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search artwork" className="h-9 w-full rounded-lg border border-input bg-background pr-2.5 pl-8 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
          </span>
        </div>
        <div ref={list} className="min-h-64 overflow-y-auto p-5">
          {items === null ? <p className="py-16 text-center text-sm text-muted-foreground">Loading…</p> : null}
          {items === "error" ? <p role="alert" className="py-16 text-center text-sm text-destructive">Could not load the artwork. Close this and try again.</p> : null}
          {Array.isArray(items) ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-3">
              <li>
                <button type="button" aria-pressed={current === null} onClick={() => pick(null)} className={`${tile(current === null)} grid place-items-center text-muted-foreground`}><Ban className="size-6" aria-hidden /><span className="sr-only">No artwork</span></button>
                <span aria-hidden className="mt-1 block truncate text-center text-xs">No artwork</span>
              </li>
              {shown.map((a) => (
                <li key={a.id} className="min-w-0">
                  <button type="button" aria-label={a.name} aria-pressed={a.id === current?.id} title={a.name} onClick={() => pick(a)} className={tile(a.id === current?.id)}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- signed-in route, cached by address */}
                    <img src={artworkUrl(a.id)} alt="" loading="lazy" className="size-full object-cover" />
                  </button>
                  <span aria-hidden className="mt-1 block truncate text-center text-xs">{a.name}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {Array.isArray(items) && shown.length === 0 ? <p className="pt-6 text-center text-sm text-muted-foreground">No artwork matches.</p> : null}
        </div>
      </div>
    </dialog>
  );
}
