"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Ban, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { loadArtworkChoices, type ArtworkChoice } from "@/app/doraadmin/template-view-actions";
import { Button } from "@/components/ui/button";

const artworkUrl = (id: string) => `/api/artworks/${encodeURIComponent(id)}/image`;

const stepButton = "grid size-9 shrink-0 place-items-center rounded-lg border border-input bg-background outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

/** Space between the 3D view and the dialog, and from the dialog to the edge of the window, px. */
const GAP = 16;
/** Less room than this beside the 3D view: the dialog goes to the bottom of the window. */
const NARROW = 368;

/**
 * Pick one picture of the artwork library (or none). Mount it to open it: the list is loaded then. A click shows the picture on the box
 * (`onPick`) and the dialog stays open; it stands beside the 3D view (`stage`), so the box can be seen. Apply closes it and keeps the
 * picture, and so does a double click on one; everything else that closes it does not: `onClose` says which. Beside the 3D view its top
 * edge is fixed, so the header, Previous and Next stay where they are when a category has few or many pictures.
 */
export function ArtworkChoiceDialog({ current, stage, onPick, onClose }: { current: ArtworkChoice | null; stage: RefObject<HTMLElement | null>; onPick: (a: ArtworkChoice | null) => void; onClose: (apply: boolean) => void }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const pressedOutside = useRef(false);
  const [room, setRoom] = useState<{ left: number; width: number } | null>(null); // beside the 3D view; null = below it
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

  useLayoutEffect(() => {
    const measure = () => {
      const left = (stage.current?.getBoundingClientRect().right ?? Infinity) + GAP;
      const width = window.innerWidth - left - GAP;
      setRoom(width >= NARROW ? { left, width } : null);
      stage.current?.scrollIntoView({ block: width >= NARROW ? "nearest" : "start" });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [stage]);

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

  const apply = () => ref.current?.close("apply");
  const tile = (on: boolean) => `block aspect-square w-full overflow-hidden rounded-lg border bg-muted outline-none transition-shadow hover:ring-2 hover:ring-ring focus-visible:ring-3 focus-visible:ring-ring ${on ? "ring-2 ring-foreground ring-offset-2 ring-offset-background" : ""}`;

  return (
    <dialog
      ref={(el) => {
        ref.current = el;
        if (el && !el.open) el.showModal();
      }}
      onClose={(e) => {
        e.stopPropagation(); // React passes "close" on to the dialog this one may be opened from, which would close too
        onClose(e.currentTarget.returnValue === "apply");
      }}
      // A click outside closes it, only if it was pressed there too: marking the search text may end outside.
      onPointerDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedOutside.current && e.target === e.currentTarget) e.currentTarget.close();
      }}
      aria-labelledby="artwork-choice-title"
      style={room ? { marginLeft: room.left, width: `min(46rem, ${room.width}px)` } : undefined}
      className={`${room ? "mt-6 mb-auto mr-0" : "mx-auto mt-auto mb-3 w-[min(46rem,calc(100vw-1.5rem))]"} overflow-hidden rounded-xl border bg-background p-0 text-foreground shadow-2xl backdrop:bg-transparent`}
    >
      <div className={`flex flex-col ${room ? "max-h-[min(44rem,calc(100dvh-1.5rem))]" : "max-h-[50dvh]"}`}>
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
        <div ref={list} className={`overflow-y-auto p-5 ${room ? "min-h-64" : "min-h-0"}`}>
          {items === null ? <p className="py-16 text-center text-sm text-muted-foreground">Loading…</p> : null}
          {items === "error" ? <p role="alert" className="py-16 text-center text-sm text-destructive">Could not load the artwork. Close this and try again.</p> : null}
          {Array.isArray(items) ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-3">
              <li>
                <button type="button" aria-pressed={current === null} onClick={() => onPick(null)} onDoubleClick={apply} className={`${tile(current === null)} grid place-items-center text-muted-foreground`}><Ban className="size-6" aria-hidden /><span className="sr-only">No artwork</span></button>
                <span aria-hidden className="mt-1 block truncate text-center text-xs">No artwork</span>
              </li>
              {shown.map((a) => (
                <li key={a.id} className="min-w-0">
                  <button type="button" aria-label={a.name} aria-pressed={a.id === current?.id} title={a.name} onClick={() => onPick(a)} onDoubleClick={apply} className={tile(a.id === current?.id)}>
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
        <div className="flex items-center gap-2 border-t px-5 py-3">
          <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground" aria-live="polite">On the box: <span className="font-medium text-foreground">{current?.name ?? "No artwork"}</span></p>
          <Button type="button" variant="cancel" onClick={() => ref.current?.close()}>Cancel</Button>
          <Button type="button" onClick={apply}>Apply</Button>
        </div>
      </div>
    </dialog>
  );
}
