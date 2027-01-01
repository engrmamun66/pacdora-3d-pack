"use client";

import { useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ImagePlus, Images, Palette, RefreshCw, RotateCcw, Star, Trash2, X } from "lucide-react";
import { loadArtworkChoices, saveProductArtwork, saveProductArtworkFit, type ArtworkChoice } from "@/app/doraadmin/template-view-actions";
import { Button } from "@/components/ui/button";
import { RangeSlider } from "@/components/ui/range-slider";
import { confirmAction } from "@/lib/confirm";
import { notify } from "@/lib/notify";
import { ARTWORK_MOVE, ARTWORK_SCALE, MAX_PRODUCT_IMAGES, NORMAL_FIT, sameFit, type ArtworkFit, type ProductImage } from "@/lib/product-images";
import { ArtworkChoiceDialog } from "./artwork-choice-dialog";
import { ArtworkMap, type FlatSheet } from "./artwork-map";
import { InfoTip } from "./help-tip";

const API = "/api/doraadmin/template-product-image";

/** Ask the server for a change; it answers with the whole new list. */
async function call(url: string, init: RequestInit): Promise<ProductImage[]> {
  const res = await fetch(url, init);
  const out = (await res.json().catch(() => null)) as { error?: string; images?: ProductImage[] } | null;
  if (!res.ok || !out?.images) throw new Error(out?.error ?? `Something went wrong (${res.status}). Please try again.`);
  return out.images;
}

const pictureUrl = (artworkId: string) => `/api/artworks/${encodeURIComponent(artworkId)}/image`;

/** What the box wears for its product images. */
interface Worn {
  artwork: ArtworkChoice | null;
  fit: ArtworkFit;
}

/** The sliders for how the artwork lies on the box. */
const SLIDERS = [
  { key: "scale", text: "Pattern size", tip: "Smaller repeats the artwork over the box, larger shows less of it", reset: "Back to the normal size", ...ARTWORK_SCALE },
  { key: "x", text: "Left / right", tip: "Moves the artwork to the left or to the right of the flat sheet", reset: "Back to the middle", ...ARTWORK_MOVE },
  { key: "y", text: "Up / down", tip: "Moves the artwork up or down the flat sheet", reset: "Back to the middle", ...ARTWORK_MOVE },
] as const;
/** In percent, to the step of the slider (no 28.999999999999996). */
const percent = (v: number) => Number((v * 100).toFixed(1));

/**
 * The product images of a template: the artwork the box wears for them, and the pictures taken of it. `shoot` takes a picture of the
 * 3D view as it is on screen (a PNG data URL, null when it is not ready). The template list shows the main one first.
 */
export function ProductImagesPanel({ slug, initial, onChanged, background, artwork, artworkState, onArtwork, artworkFit, onArtworkFit, flat, stage, shoot, disabled }: { slug: string; initial: ProductImage[]; /** Called after every saved change of the pictures. */ onChanged?: () => void; /** The colour behind the pictures on the site. */ background: string; artwork: ArtworkChoice | null; /** Whether the artwork is on the box yet: no picture is taken before it is. */ artworkState: "ready" | "loading" | "failed"; onArtwork: (a: ArtworkChoice | null) => void; /** How large the artwork is, and how far it is moved. */ artworkFit: ArtworkFit; onArtworkFit: (fit: ArtworkFit) => void; /** The artwork on the flat sheet, to drag it there. Null = not ready. */ flat: FlatSheet | null; /** The 3D view on the page. */ stage: RefObject<HTMLElement | null>; shoot: () => string | null; disabled: boolean }) {
  const [images, setImages] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<Worn | null>(null); // the list is open: what the box wore before
  const full = images.length >= MAX_PRODUCT_IMAGES;
  const waiting = disabled || busy || artworkState !== "ready";

  const run = async (work: () => Promise<ProductImage[] | null>, done: string) => {
    setBusy(true);
    try {
      const next = await work();
      if (!next) return;
      setImages(next);
      onChanged?.();
      notify.success(done);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  /** Take a picture and add it, or put it in the place of another one. */
  const take = (replace?: string) =>
    run(async () => {
      const png = shoot();
      if (!png) throw new Error("The 3D view is not ready yet.");
      const body = new FormData();
      body.set("slug", slug);
      if (replace) body.set("replace", replace);
      body.set("file", new File([await (await fetch(png)).blob()], `${slug}.png`, { type: "image/png" }));
      return call(API, { method: "POST", body });
    }, replace ? "Product image replaced" : "Product image added");

  const one = (id: string, method: "PATCH" | "DELETE") => call(`${API}?${new URLSearchParams({ slug, image: id })}`, { method });

  const remove = async (id: string) => {
    if (await confirmAction({ title: "Delete this product image?", description: "The picture is removed from the template list. This cannot be undone.", confirmLabel: "Delete" })) await run(() => one(id, "DELETE"), "Product image deleted");
  };

  const savedFit = useRef(artworkFit);
  const wear = (w: Worn) => {
    onArtwork(w.artwork);
    onArtworkFit(w.fit);
  };
  /** Only on the box, not saved. A picture from the list starts by covering the box; the next and previous one lie as the one before did. */
  const tryOn = (a: ArtworkChoice | null, before: Worn, fit: ArtworkFit = NORMAL_FIT) => wear(a?.id === before.artwork?.id ? before : { artwork: a, fit });
  /** Save what the box wears now; if that fails, what it wore before comes back. Says whether it is saved. */
  const keep = async (a: ArtworkChoice | null, before: Worn, fit: ArtworkFit = NORMAL_FIT): Promise<boolean> => {
    if (a?.id === before.artwork?.id) return true;
    savedFit.current = fit;
    const r = await saveProductArtwork(slug, a?.id ?? null, fit).catch(() => ({ ok: false, message: "Could not save the artwork. Please try again." }));
    if (r.ok) return true;
    wear(before);
    savedFit.current = before.fit;
    notify.error(r.message);
    return false;
  };
  const library = useRef<Promise<ArtworkChoice[]> | null>(null); // asked for with the first step
  /** The artwork after or before this one in the whole library, whatever its category; after the last one comes the first. Its size and place stay. */
  const step = async (by: 1 | -1) => {
    try {
      const all = await (library.current ??= loadArtworkChoices());
      if (all.length === 0) return;
      const now = all.findIndex((a) => a.id === artwork?.id);
      const at = (i: number) => all[(i + all.length) % all.length]!;
      const to = now < 0 ? (by === 1 ? 0 : all.length - 1) : now + by;
      const before: Worn = { artwork, fit: artworkFit };
      tryOn(at(to), before, artworkFit);
      new Image().src = pictureUrl(at(to + by).id); // ready for the next click
      if (!(await keep(at(to), before, artworkFit))) library.current = null; // it may have been deleted meanwhile
    } catch {
      library.current = null;
      notify.error("Could not load the artworks. Please try again.");
    }
  };
  const takeOff = () => {
    const before: Worn = { artwork, fit: artworkFit };
    tryOn(null, before);
    void keep(null, before);
  };

  /** The box follows a slider at once; the number is saved when it is let go. */
  const keepFit = async (fit: ArtworkFit) => {
    if (sameFit(fit, savedFit.current)) return;
    const before = savedFit.current;
    savedFit.current = fit;
    const r = await saveProductArtworkFit(slug, fit).catch(() => ({ ok: false, message: "Could not save how the artwork lies on the box. Please try again." }));
    if (r.ok) return;
    savedFit.current = before; // so letting go once more tries again
    notify.error(r.message);
  };

  const tool = "grid size-6 place-items-center rounded text-white outline-none hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50";
  return (
    <section aria-label="Product images" className="flex flex-col gap-3 border-t pt-5">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Images className="size-4" aria-hidden /> Product images
        <InfoTip label="Product images">Pictures of the box exactly as it is on screen, shown next to the dieline in the template list. The main one comes first; the star makes another one the main one. The artwork is only for these pictures: clients still start with a plain box. The colour behind the box is set under Settings, Templates page.</InfoTip>
        <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">{images.length} of {MAX_PRODUCT_IMAGES}</span>
      </h3>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex h-10 min-w-0 flex-1 basis-56 items-center rounded-lg border bg-background">
          <button type="button" onClick={() => setPicking({ artwork, fit: artworkFit })} title={artwork ? "Choose another artwork" : "Choose an artwork"} className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg pr-2 pl-1 text-left text-sm outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
            {artwork ? (
              // eslint-disable-next-line @next/next/no-img-element -- signed-in route, cached by address
              <img src={pictureUrl(artwork.id)} alt="" className="size-7.5 shrink-0 rounded-md border bg-background object-cover" />
            ) : (
              <span className="grid size-7.5 shrink-0 place-items-center rounded-md border border-dashed text-muted-foreground"><Palette className="size-4" aria-hidden /></span>
            )}
            <span className="shrink-0 text-muted-foreground">Artwork</span>
            <span className="min-w-0 flex-1 truncate font-medium" aria-live="polite">{artwork ? (artworkState === "loading" ? "Loading…" : artwork.name) : "None"}</span>
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
          {artwork ? <Button type="button" variant="ghost" size="icon-sm" className="mr-1" aria-label="Remove the artwork" title="Remove the artwork" onClick={takeOff}><X aria-hidden /></Button> : null}
        </div>
        <div role="group" aria-label="Go through all artworks" className="flex h-10 shrink-0 divide-x rounded-lg border bg-background">
          {([[-1, "Previous artwork", ChevronLeft], [1, "Next artwork", ChevronRight]] as const).map(([by, name, Icon]) => (
            <button key={by} type="button" aria-label={name} title={`${name} (of all categories)`} className="grid w-9 place-items-center outline-none transition-colors first:rounded-l-[7px] last:rounded-r-[7px] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" onClick={() => void step(by)}>
              <Icon className="size-4" aria-hidden />
            </button>
          ))}
        </div>
        <Button type="button" className="h-10 px-3" disabled={waiting || full} onClick={() => void take()}><ImagePlus className="size-4" aria-hidden /> Add as product image</Button>
      </div>
      {artwork && artworkState !== "failed" ? (
        <div role="group" aria-label="How the artwork lies on the box" className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {flat ? <ArtworkMap flat={flat} fit={artworkFit} disabled={artworkState !== "ready"} onFit={onArtworkFit} onDone={(fit) => void keepFit(fit)} /> : null}
          <div className="flex min-w-0 flex-1 basis-72 flex-col">
            {SLIDERS.map(({ key, text, tip, reset, min, max, step }) => (
              <div key={key} className="flex h-8 items-center gap-3 text-sm">
                <label htmlFor={`artwork-${key}`} className="w-20 shrink-0 text-muted-foreground">{text}</label>
                <RangeSlider
                  id={`artwork-${key}`}
                  min={min * 100}
                  max={max * 100}
                  step={step * 100}
                  value={percent(artworkFit[key])}
                  disabled={artworkState !== "ready"}
                  aria-valuetext={`${percent(artworkFit[key])} percent`}
                  title={tip}
                  className="min-w-0 flex-1"
                  onChange={(e) => onArtworkFit({ ...artworkFit, [key]: Number(e.target.value) / 100 })}
                  onPointerUp={() => void keepFit(artworkFit)}
                  onKeyUp={() => void keepFit(artworkFit)}
                  onBlur={() => void keepFit(artworkFit)}
                />
                <span className="w-12 text-right text-xs tabular-nums">{percent(artworkFit[key])}%</span>
                <Button type="button" variant="ghost" size="icon-sm" className={artworkFit[key] === NORMAL_FIT[key] ? "invisible" : ""} aria-label={`${text}: ${reset.toLowerCase()}`} title={reset} onClick={() => { const fit = { ...artworkFit, [key]: NORMAL_FIT[key] }; onArtworkFit(fit); void keepFit(fit); }}><RotateCcw aria-hidden /></Button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {artworkState === "failed" ? <p role="alert" className="text-xs text-destructive">This artwork could not be loaded. Choose another one or remove it.</p> : null}

      {full ? <p className="text-xs text-muted-foreground">Delete a picture to add another one.</p> : null}

      {images.length === 0 ? (
        <p className="text-xs text-muted-foreground">No pictures yet. The template list shows only the dieline.</p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2 @4xl:grid-cols-[repeat(auto-fill,minmax(7rem,1fr))]" aria-label="Saved product images">
          {images.map((p, i) => (
            <li key={p.id} style={{ backgroundColor: background }} className="group/shot relative aspect-[3/4] overflow-hidden rounded-lg border">
              {/* eslint-disable-next-line @next/next/no-img-element -- admin preview of a stored PNG */}
              <img src={p.url} alt={p.main ? `Product image ${i + 1}, the main one` : `Product image ${i + 1}`} className="size-full object-cover" />
              {p.main ? <span className="pointer-events-none absolute top-1 left-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">Main</span> : null}
              <span className="absolute inset-x-0 bottom-0 flex justify-center gap-0.5 bg-black/60 p-1 opacity-0 transition-opacity group-focus-within/shot:opacity-100 group-hover/shot:opacity-100 pointer-coarse:opacity-100">
                {p.main ? null : <button type="button" className={tool} disabled={busy} aria-label={`Make picture ${i + 1} the main one`} title="Make this the main picture" onClick={() => void run(() => one(p.id, "PATCH"), "Main product image changed")}><Star className="size-3.5" aria-hidden /></button>}
                <button type="button" className={tool} disabled={waiting} aria-label={`Replace picture ${i + 1} with the 3D view on screen`} title="Replace with the 3D view on screen" onClick={() => void take(p.id)}><RefreshCw className="size-3.5" aria-hidden /></button>
                <button type="button" className={tool} disabled={busy} aria-label={`Delete picture ${i + 1}`} title="Delete this picture" onClick={() => void remove(p.id)}><Trash2 className="size-3.5" aria-hidden /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {picking ? (
        <ArtworkChoiceDialog
          current={artwork}
          stage={stage}
          onPick={(a) => tryOn(a, picking)}
          onClose={(apply) => {
            setPicking(null);
            if (apply) void keep(artwork, picking);
            else wear(picking);
          }}
        />
      ) : null}
    </section>
  );
}
