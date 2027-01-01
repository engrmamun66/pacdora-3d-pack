"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Loader2, Move, Plus, Replace, RotateCcw, Trash2, Upload, X } from "lucide-react";
import { BACKGROUND_FITS, BACKGROUND_REPEATS, type BackgroundFit, type BackgroundRepeat, type BoxBackground, backgroundRepeat } from "@packaging/schema";
import { InfoTip } from "@/components/templates-admin/help-tip";
import { firstSetsFirst } from "@/lib/artwork-meta";
import { assetUrl } from "./fabric-map";
import { PercentField } from "./fields";

type Asset = { id: string; fileName: string };
type LibraryPicture = { id: string; name: string; category?: string };

const FIT_LABEL: Record<BackgroundFit, string> = { cover: "Fill", contain: "Fit", stretch: "Stretch" };
const REPEAT_LABEL: Record<BackgroundRepeat, string> = { none: "Once", both: "Tile", x: "Across", y: "Down" };
const REPEAT_HINT: Record<BackgroundRepeat, string> = { none: "The picture is shown once", both: "The picture repeats across and down, like tiles", x: "The picture repeats from left to right only", y: "The picture repeats from top to bottom only" };
const FIT_HINT: Record<BackgroundFit, string> = { cover: "Covers the whole box; the edges of the picture may be cut off", contain: "The whole picture is shown, with empty space around it if needed", stretch: "Stretched to the box, the picture may look squashed" };

/** A row of choices where exactly one is on: a label on the left, the choices on the right (like the number rows below it). */
function Choice<T extends string>({ label, value, options, labels, hints, onPick }: { label: string; value: T; options: readonly T[]; labels: Record<T, string>; hints: Record<T, string>; onPick: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-[3.75rem_1fr] items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex gap-0.5 rounded-lg bg-muted p-0.5">
        {options.map((o) => (
          <button key={o} type="button" aria-pressed={value === o} onClick={() => onPick(o)} title={hints[o]} className={`min-w-0 flex-1 rounded-md px-0.5 py-1 text-xs ${value === o ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
            {labels[o]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One picture to choose: a click puts it on the box, a plus over it says so. It turns while the picture is on its way. */
function PictureTile({ src, name, replace, used = false, busy, onUse, onDelete }: { src: string; name: string; /** It takes the place of another picture. */ replace: boolean; used?: boolean; busy: boolean; onUse: () => void; onDelete?: () => void }) {
  const Sign = busy ? Loader2 : replace ? Replace : Plus;
  return (
    <div className="group relative">
      <button
        type="button"
        title={replace ? `Use ${name}` : `Put ${name} on the box`}
        aria-label={replace ? `Use ${name} as the background` : `Add ${name} as a background`}
        aria-busy={busy || undefined}
        onClick={onUse}
        className={`relative block h-0 w-full overflow-hidden rounded-md border bg-muted pb-[calc(100%-2px)] outline-none hover:ring-2 hover:ring-ring focus-visible:ring-2 focus-visible:ring-ring ${used ? "ring-2 ring-primary/60" : ""}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- private route, cached by URL */}
        <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
        <span aria-hidden className={`absolute inset-0 grid place-items-center transition-opacity ${busy ? "bg-black/30" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}`}>
          <span className="grid size-7 place-items-center rounded-full bg-primary text-primary-foreground shadow-md"><Sign className={`size-4 ${busy ? "animate-spin" : ""}`} /></span>
        </span>
      </button>
      {onDelete ? (
        <button
          type="button"
          title={`Delete ${name}`}
          aria-label={`Delete ${name}`}
          onClick={onDelete}
          className="absolute top-0.5 right-0.5 grid size-5 place-items-center rounded bg-background/90 text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:opacity-100"
        >
          <Trash2 className="size-3" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

/**
 * Box background controls. While the box has no picture there is one thing to do, so the pictures to choose from (ready-made ones and the person's
 * own) are in view at once, with a line that says what a click does. After that they fold away behind "Add another picture", above the pictures
 * already on the box (top first) and the settings of the chosen one. Pictures are stacked under all artwork; each is placed on the print area
 * (the dieline plus bleed).
 */
export function BackgroundPanel({
  fill = false,
  layers,
  selected,
  max,
  onSelect,
  onRemove,
  onMove,
  assets,
  names,
  library,
  uploading,
  editing,
  soft,
  onToggleEdit,
  onPatch,
  onPreviewOpacity,
  onPick,
  onPickLibrary,
  onUpload,
  onDeleteAsset,
}: {
  /** The panel has a whole tab for itself: with no picture on the box yet, the ones to choose from take all the height there is. */
  fill?: boolean;
  layers: BoxBackground[];
  selected: number;
  max: number;
  onSelect: (i: number) => void;
  onRemove: (i: number) => void;
  onMove: (i: number, delta: -1 | 1) => void;
  assets: Asset[];
  names: Record<string, string>;
  /** Ready-made background pictures the admin keeps (category "Background Image"). */
  library: LibraryPicture[];
  uploading: boolean;
  editing: boolean;
  /** The pictures are shown paler on the dieline (View options), so the panel says that they are not really pale. */
  soft: boolean;
  onToggleEdit: () => void;
  onPatch: (i: number, p: Partial<BoxBackground>) => void;
  /** Show an opacity (0 to 1) on the dieline while the slider is dragged; nothing is saved. */
  onPreviewOpacity: (i: number, opacity: number) => void;
  /** `replace`: the index of the picture to swap the image of (its settings stay); without it the picture is added. */
  onPick: (assetId: string, replace?: number) => void | Promise<void>;
  onPickLibrary: (pictureId: string, name: string, replace?: number) => void | Promise<void>;
  onUpload: (replace?: number) => void;
  /** Delete one of the user's own uploads. */
  onDeleteAsset?: (id: string, name: string) => void;
}) {
  const bg = layers[selected] ?? null;
  const full = layers.length >= max;
  const nameOf = (b: BoxBackground, i: number) => names[b.assetId] ?? `Background ${i + 1}`;
  const used = new Set(layers.map((l) => l.assetId));

  const empty = layers.length === 0;
  // Always in view while the box has no picture; folds away once one is added so the settings are in view.
  const [addOpen, setAddOpen] = useState(false);
  /** The picture whose image is being swapped (null = adding). Its fit, size, place and opacity stay as they are. */
  const [replacing, setReplacing] = useState<number | null>(null);
  const target = replacing !== null && layers[replacing] ? replacing : null;
  const finish = () => {
    setReplacing(null);
    setAddOpen(false);
  };
  const [count, setCount] = useState(layers.length);
  const [source, setSource] = useState<"ready" | "mine">("ready");
  const [category, setCategory] = useState("");
  const categories = useMemo(() => firstSetsFirst([...new Set(library.map((l) => l.category ?? "").filter(Boolean))].sort((a, b) => a.localeCompare(b)), (c) => c), [library]);
  /** Previous / next set, in the order of the list ("All sets" first); it goes round at the ends. */
  const stepSet = (delta: number) => {
    const all = ["", ...categories];
    setCategory(all[(all.indexOf(category) + delta + all.length) % all.length] ?? "");
  };
  const shownLibrary = category ? library.filter((l) => l.category === category) : library;
  if (count !== layers.length) {
    setCount(layers.length);
    setAddOpen(false);
  }
  /** The picture (its id) that is being put on the box; a ready-made one is copied first, which takes a moment. */
  const [busy, setBusy] = useState<string | null>(null);
  const use = async (id: string, act: () => void | Promise<void>) => {
    if (busy) return;
    setBusy(id);
    await act();
    setBusy(null);
    if (target !== null) finish();
  };
  const tab = source === "mine" && assets.length === 0 ? "ready" : library.length === 0 ? "mine" : source;

  const picking = empty || (addOpen && !full) || target !== null;
  const tiles = `-m-0.5 grid auto-rows-max grid-cols-3 gap-1.5 overflow-auto p-0.5 ${fill && empty ? "min-h-40 flex-1" : "max-h-72 shrink-0"}`;

  const tabBtn = (on: boolean) => `flex-1 rounded-md px-2 py-1 text-xs ${on ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"}`;

  return (
    <section className={`flex flex-col gap-3 px-3 py-3 ${fill && empty ? "min-h-0 flex-1" : "border-b"}`} aria-label="Background">
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex min-w-0 items-center gap-1 text-sm font-semibold">
            Box background
            <InfoTip label="Background" className="font-normal">
              Pictures behind all artwork, stacked on the whole box (bleed included). Add several: each one has its own fit, size, place and opacity. They show in 3D and in every export.
            </InfoTip>
          </h3>
          <button type="button" onClick={() => onUpload(target ?? undefined)} disabled={uploading || (full && target === null)} className="flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border bg-background px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-50" title="Use a picture from your computer as the background">
            {uploading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Upload className="size-3.5" aria-hidden />} {uploading ? "Uploading…" : "Upload"}
          </button>
        </div>
        <p className="text-xs text-muted-foreground">
          {full ? `A box can have ${max} pictures at most. Remove one to add another.` : empty ? (library.length + assets.length > 0 ? "Click a picture below: it covers the whole box, behind your artwork." : "Upload a picture: it covers the whole box, behind your artwork.") : `Covers the whole box, behind your artwork.${soft ? " Paler on the dieline so the lines stay clear; 3D and exports have the real colours." : ""}`}
        </p>
      </div>

      {/* 1. The pictures to choose from: on top, above the pictures already on the box */}
      <div className={`flex flex-col gap-2 ${empty ? "min-h-0 flex-1" : picking ? "rounded-lg border bg-muted/30 p-2" : ""}`}>
        {empty ? null : (
          <button
            type="button"
            onClick={() => (target !== null ? finish() : setAddOpen((o) => !o))}
            aria-expanded={picking}
            disabled={full && target === null}
            className="flex h-8 items-center justify-center gap-1.5 rounded-md border bg-background text-xs font-medium hover:bg-muted disabled:opacity-50"
          >
            <Plus className="size-3.5" aria-hidden /> Add another picture
            <ChevronDown className={`size-3.5 transition-transform ${picking ? "rotate-180" : ""}`} aria-hidden />
          </button>
        )}

        {picking ? (
          <>
            {target !== null ? (
              <div className="flex items-center gap-2 rounded-md bg-primary/10 px-2 py-1.5 text-[11px]">
                <Replace className="size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">Pick a new picture for <b className="font-medium">{nameOf(layers[target]!, target)}</b>. Its size, place and opacity stay.</span>
                <button type="button" onClick={finish} className="grid size-6 shrink-0 place-items-center rounded hover:bg-background" title="Cancel" aria-label="Cancel replacing"><X className="size-3.5" aria-hidden /></button>
              </div>
            ) : null}
            {library.length > 0 && assets.length > 0 ? (
              <div role="tablist" aria-label="Where the picture comes from" className="flex shrink-0 gap-1 rounded-lg bg-muted p-0.5">
                <button type="button" role="tab" aria-selected={tab === "ready"} className={tabBtn(tab === "ready")} onClick={() => setSource("ready")}>Ready-made</button>
                <button type="button" role="tab" aria-selected={tab === "mine"} className={tabBtn(tab === "mine")} onClick={() => setSource("mine")}>My images ({assets.length})</button>
              </div>
            ) : null}
            {tab === "ready" && categories.length > 1 ? (
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" title="Previous set" aria-label="Previous set" onClick={() => stepSet(-1)} className="grid size-8 shrink-0 place-items-center rounded-md border bg-background hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  <ChevronLeft className="size-4" aria-hidden />
                </button>
                <select aria-label="Background set" value={category} onChange={(e) => setCategory(e.target.value)} className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs">
                  <option value="">All sets ({library.length})</option>
                  {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <button type="button" title="Next set" aria-label="Next set" onClick={() => stepSet(1)} className="grid size-8 shrink-0 place-items-center rounded-md border bg-background hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  <ChevronRight className="size-4" aria-hidden />
                </button>
              </div>
            ) : null}
            {tab === "ready" && library.length > 0 ? (
              <div className={tiles}>
                {shownLibrary.map((l) => (
                  <PictureTile key={l.id} src={`/api/artworks/${l.id}/image`} name={l.name} replace={target !== null} busy={busy === l.id} onUse={() => void use(l.id, () => onPickLibrary(l.id, l.name, target ?? undefined))} />
                ))}
              </div>
            ) : null}
            {tab === "mine" && assets.length > 0 ? (
              <div className={tiles}>
                {assets.map((a) => (
                  <PictureTile key={a.id} src={assetUrl(a.id)} name={a.fileName} replace={target !== null} used={used.has(a.id)} busy={busy === a.id} onUse={() => void use(a.id, () => onPick(a.id, target ?? undefined))} onDelete={onDeleteAsset ? () => onDeleteAsset(a.id, a.fileName) : undefined} />
                ))}
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      {/* 2. Pictures on the box */}
      {layers.length ? (
        <div className="flex flex-col gap-1">
          <p className="text-[11px] font-medium text-muted-foreground">On the box ({layers.length}), top first</p>
          <ul className="flex flex-col gap-1" aria-label="Background pictures (top first)">
            {layers.map((b, i) => ({ b, i })).reverse().map(({ b, i }) => (
              <li key={`${i}-${b.assetId}`} className={`flex items-center gap-1 rounded-lg border p-1 ${i === selected ? "border-primary bg-primary/5" : ""}`}>
                <button
                  type="button"
                  onClick={() => onSelect(i)}
                  onDoubleClick={() => {
                    // Double-click: choose it and start moving and resizing it on the dieline.
                    onSelect(i);
                    if (!editing) onToggleEdit();
                  }}
                  aria-pressed={i === selected}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  title="Click to choose, double-click to move and resize it on the dieline"
                >
                  <span className="size-9 shrink-0 overflow-hidden rounded bg-muted">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={assetUrl(b.assetId)} alt="" className="h-full w-full object-cover" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs">{nameOf(b, i)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    // Choose it, then switch moving and resizing on the dieline on (or off, when it is already on for this picture).
                    const on = editing && i === selected;
                    onSelect(i);
                    if (on || !editing) onToggleEdit();
                  }}
                  aria-pressed={editing && i === selected}
                  className={`flex size-6 items-center justify-center rounded hover:bg-muted ${editing && i === selected ? "bg-primary text-primary-foreground hover:bg-primary/90" : ""}`}
                  title="Move and resize on the dieline"
                  aria-label={`Move and resize ${nameOf(b, i)} on the dieline`}
                >
                  <Move className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelect(i);
                    if (replacing === i) return finish();
                    setReplacing(i);
                  }}
                  aria-pressed={replacing === i}
                  className={`flex size-6 items-center justify-center rounded hover:bg-muted ${replacing === i ? "bg-primary/10 text-primary" : ""}`}
                  title="Replace the picture (keeps its settings)"
                  aria-label={`Replace the picture of ${nameOf(b, i)}`}
                >
                  <Replace className="size-3.5" />
                </button>
                <button type="button" onClick={() => onMove(i, 1)} disabled={i === layers.length - 1} className="flex size-6 items-center justify-center rounded hover:bg-muted disabled:opacity-30" title="Bring forward" aria-label={`Move ${nameOf(b, i)} up`}>
                  <ArrowUp className="size-3.5" />
                </button>
                <button type="button" onClick={() => onMove(i, -1)} disabled={i === 0} className="flex size-6 items-center justify-center rounded hover:bg-muted disabled:opacity-30" title="Send backward" aria-label={`Move ${nameOf(b, i)} down`}>
                  <ArrowDown className="size-3.5" />
                </button>
                <button type="button" onClick={() => onRemove(i)} className="flex size-6 items-center justify-center rounded text-destructive hover:bg-destructive/10" title="Remove this picture" aria-label={`Remove ${nameOf(b, i)}`}>
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* 3. Settings of the chosen picture */}
      {bg ? (
        <div className="flex flex-col gap-2 rounded-lg border p-2">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-xs font-medium" title={nameOf(bg, selected)}>Adjust: {nameOf(bg, selected)}</p>
            <button type="button" title="Reset position, size, fit, repeat and opacity" aria-label="Reset position and size" onClick={() => onPatch(selected, { fit: "cover", repeat: "none", scale: 1, dx: 0, dy: 0, opacity: 1 })} className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <RotateCcw className="size-3.5" aria-hidden />
            </button>
          </div>

          {editing ? <p className="rounded-md bg-primary/5 px-2 py-1.5 text-[11px] text-muted-foreground">Drag the picture on the dieline to move it, pull a corner to resize it. Click beside it or press Esc when it is done.</p> : null}

          <div className="flex flex-col gap-2 border-t pt-2">
            <Choice label="Sizing" value={bg.fit} options={BACKGROUND_FITS} labels={FIT_LABEL} hints={FIT_HINT} onPick={(fit) => onPatch(selected, { fit })} />
            <Choice label="Repeat" value={backgroundRepeat(bg)} options={BACKGROUND_REPEATS} labels={REPEAT_LABEL} hints={REPEAT_HINT} onPick={(repeat) => onPatch(selected, { repeat })} />
            <PercentField label="Opacity" value={Math.round(bg.opacity * 100)} onPreview={(v) => onPreviewOpacity(selected, v / 100)} onCommit={(v) => onPatch(selected, { opacity: v / 100 })} />
          </div>
        </div>
      ) : null}
    </section>
  );
}
