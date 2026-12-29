"use client";

import { useState } from "react";
import { ImagePlus, Images, Palette, RefreshCw, Star, Trash2, X } from "lucide-react";
import { saveProductArtwork, type ArtworkChoice } from "@/app/doraadmin/template-view-actions";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/lib/confirm";
import { notify } from "@/lib/notify";
import { MAX_PRODUCT_IMAGES, type ProductImage } from "@/lib/product-images";
import { ArtworkChoiceDialog } from "./artwork-choice-dialog";
import { InfoTip } from "./help-tip";

const API = "/api/doraadmin/template-product-image";

/** Ask the server for a change; it answers with the whole new list. */
async function call(url: string, init: RequestInit): Promise<ProductImage[]> {
  const res = await fetch(url, init);
  const out = (await res.json().catch(() => null)) as { error?: string; images?: ProductImage[] } | null;
  if (!res.ok || !out?.images) throw new Error(out?.error ?? `Something went wrong (${res.status}). Please try again.`);
  return out.images;
}

/**
 * The product images of a template: the artwork the box wears for them, and the pictures taken of it. `shoot` takes a picture of the
 * 3D view as it is on screen (a PNG data URL, null when it is not ready). The template list shows the main one first.
 */
export function ProductImagesPanel({ slug, initial, background, artwork, artworkState, onArtwork, shoot, disabled }: { slug: string; initial: ProductImage[]; /** The colour behind the pictures on the site. */ background: string; artwork: ArtworkChoice | null; /** Whether the artwork is on the box yet: no picture is taken before it is. */ artworkState: "ready" | "loading" | "failed"; onArtwork: (a: ArtworkChoice | null) => void; shoot: () => string | null; disabled: boolean }) {
  const [images, setImages] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const full = images.length >= MAX_PRODUCT_IMAGES;
  const waiting = disabled || busy || artworkState !== "ready";

  const run = async (work: () => Promise<ProductImage[] | null>, done: string) => {
    setBusy(true);
    try {
      const next = await work();
      if (!next) return;
      setImages(next);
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

  /** The box changes at once; if it cannot be saved the old artwork comes back. */
  const wear = async (a: ArtworkChoice | null) => {
    if (a?.id === artwork?.id) return;
    const before = artwork;
    onArtwork(a);
    const r = await saveProductArtwork(slug, a?.id ?? null).catch(() => ({ ok: false, message: "Could not save the artwork. Please try again." }));
    if (r.ok) return;
    onArtwork(before);
    notify.error(r.message);
  };

  const tool = "grid size-6 place-items-center rounded text-white outline-none hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50";
  return (
    <section aria-label="Product images" className="flex flex-col gap-3 rounded-xl border p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Images className="size-4" aria-hidden /> Product images
        <InfoTip label="Product images">Pictures of the box exactly as it is on screen, shown next to the dieline in the template list. The main one comes first; the star makes another one the main one. The artwork is only for these pictures: clients still start with a plain box. The colour behind the box is set under Settings, Templates page.</InfoTip>
        <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">{images.length} of {MAX_PRODUCT_IMAGES}</span>
      </h3>

      <div className="flex items-center gap-3 rounded-xl bg-muted/50 p-2.5">
        {artwork ? (
          // eslint-disable-next-line @next/next/no-img-element -- signed-in route, cached by address
          <img src={`/api/artworks/${encodeURIComponent(artwork.id)}/image`} alt="" className="size-11 shrink-0 rounded-lg border bg-background object-cover" />
        ) : (
          <span className="grid size-11 shrink-0 place-items-center rounded-lg border border-dashed text-muted-foreground"><Palette className="size-4" aria-hidden /></span>
        )}
        <span className="min-w-0 flex-1 text-sm">
          <span className="block text-xs text-muted-foreground">Artwork</span>
          <span className="block truncate font-medium" aria-live="polite">{artwork ? (artworkState === "loading" ? "Loading…" : artwork.name) : "None"}</span>
        </span>
        {artwork ? <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove the artwork" title="Remove the artwork" onClick={() => void wear(null)}><X aria-hidden /></Button> : null}
        <Button type="button" variant="outline" size="sm" onClick={() => setPicking(true)}>{artwork ? "Change" : "Choose"}</Button>
      </div>
      {artworkState === "failed" ? <p role="alert" className="text-xs text-destructive">This artwork could not be loaded. Choose another one or remove it.</p> : null}

      <Button type="button" size="lg" className="w-full" disabled={waiting || full} onClick={() => void take()}><ImagePlus className="size-4" aria-hidden /> Add as product image</Button>
      {full ? <p className="text-xs text-muted-foreground">Delete a picture to add another one.</p> : null}

      {images.length === 0 ? (
        <p className="text-xs text-muted-foreground">No pictures yet. The template list shows only the dieline.</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2" aria-label="Saved product images">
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
      {picking ? <ArtworkChoiceDialog current={artwork} onPick={(a) => void wear(a)} onClose={() => setPicking(false)} /> : null}
    </section>
  );
}
