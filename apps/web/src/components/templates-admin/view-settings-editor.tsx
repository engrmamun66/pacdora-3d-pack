"use client";

import { InfoTip } from "./help-tip";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowDownLeft, ArrowUpRight, Camera, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Minus, Plus, RotateCcw, RotateCw, Save, Trash2 } from "lucide-react";
import { applyWindows, createImportedGenerator, generateDieline, type DielineGeometry, type FlatDieline, type WindowSpec, type WatermarkSpec } from "@packaging/dieline-engine";
import { importedStartParams } from "@/lib/imported-start";
import { saveTemplateView, type TemplateViewData } from "@/app/doraadmin/template-view-actions";
import { Button } from "@/components/ui/button";
import { CartonView, type CartonViewHandle } from "@/components/viewer3d/carton-view";
import { useAutoFocus } from "@/components/viewer3d/auto-focus";
import { FOLD_STEP, foldPercent, isAtFold } from "@/components/viewer3d/fold-range";
import { SceneTools } from "@/components/viewer3d/scene-tools";
import { paperUnder } from "@/components/viewer3d/paper";
import { usePaperPattern } from "@/components/viewer3d/paper-pattern-provider";
import { useSceneTheme } from "@/components/viewer3d/scene-theme";
import { boardOf, wrapOf } from "@/lib/board-look";
import { outsideOnly, rigidPictures } from "@/lib/rigid-art";
import { rigidBoxOf, rigidStops, type RigidBox } from "@/lib/rigid-box";
import { sceneBackdropCss } from "@/lib/scene-backdrop";
import { importedGenerator } from "@/lib/split-sheet";
import { notify } from "@/lib/notify";
import { STANDARD_VIEW, type ViewSettings } from "@/lib/view-settings";
import { RangeSlider } from "@/components/ui/range-slider";
import type { ArtworkPicture } from "./artwork-texture";
import { useLiveNumber } from "./live-number";
import { ProductImagesPanel } from "./product-images-panel";

/** The box of a template at its default size (what clients see first). `rigid`: it is made of separate hard boards, and `geo` is theirs. */
function boxForViewData(data: TemplateViewData, windows: readonly WindowSpec[]): { geo: DielineGeometry; rigid: RigidBox | null } {
  if (data.kind === "split") {
    const rigid = rigidBoxOf(data.imported, importedGenerator(data.imported).generate(importedStartParams(data.imported.flat, null, data.imported.boxMaterial)));
    if (!rigid) throw new Error("No hard board could be read in this drawing, so there is no 3D box to show.");
    return { geo: rigid.geo, rigid };
  }
  let geo: DielineGeometry;
  if (data.kind === "builtin") geo = generateDieline(data.generatorId, data.params);
  else {
    const flat = data.flat as FlatDieline;
    geo = createImportedGenerator(data.templateId, flat, data.fold).generate(importedStartParams(data.flat, data.fold));
  }
  // The template's window holes are cut into the box too, as clients will see it (and as the product image is taken).
  return { geo: windows.length > 0 ? applyWindows(geo, windows).geo : geo, rigid: null };
}

/** Size of the picture saved for the template list: portrait, because it fills the narrow right side of a card. */
const PRODUCT_IMAGE = { width: 900, height: 1200 } as const;

/** The same view to the eye. Every fold that can be typed (to 0.0001) is a change. */
const same = (a: ViewSettings | null, b: ViewSettings | null) =>
  a === b || (a !== null && b !== null && (Object.keys(a) as (keyof ViewSettings)[]).every((k) => Math.abs(Number(a[k]) - Number(b[k])) < (k === "progress" ? 0.00005 : 0.011)));

/** What one click changes: degrees, box sizes (pan) and the zoom factor. */
const STEP = { angle: 15, move: 0.1, zoom: 1.15 } as const;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/** One step of a camera strip. */
function StepButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick} className="grid h-8 w-[30px] place-items-center outline-none transition-colors first:rounded-l-[7px] last:rounded-r-[7px] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted [&_svg]:size-4">
      {children}
    </button>
  );
}

/** The steps that belong together, in one strip with its name above. */
function Strip({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={title} className="flex flex-col gap-1">
      <span aria-hidden className="text-xs text-muted-foreground">{title}</span>
      <div className="flex w-fit items-center divide-x rounded-lg border bg-background">{children}</div>
    </div>
  );
}

/** How far the box is folded, in percent, to type it: as exact as a view is saved, so finer than the slider. */
function FoldNumber({ progress, onChange }: { progress: number; onChange: (progress: number) => void }) {
  const input = useLiveNumber({ value: Number((progress * 100).toFixed(2)), min: 0, max: 100, onValue: (n) => onChange(Number((n / 100).toFixed(4))) });
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs">
      <input {...input} step="any" inputMode="decimal" aria-label="Folded, in percent" title="Type how far the box is folded" className="h-7 w-13 rounded-md border border-input bg-background px-1.5 text-right tabular-nums outline-none [appearance:textfield] focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-inner-spin-button]:appearance-none" />
      <span aria-hidden className="text-muted-foreground">%</span>
    </span>
  );
}

/**
 * Set the view a template's 3D preview starts with. Turn, zoom and pan the box as a
 * client would; or use the buttons, and "Save view"
 * stores exactly what is on screen, including how far the box is folded.
 */
export function ViewSettingsEditor({ slug, data, windows, watermark = null, onSaved, onImages, onDone }: { slug: string; data: TemplateViewData; /** Shown on the box on screen, never on the saved product image. */ watermark?: WatermarkSpec | null; /** Window holes to show instead of the saved ones (the admin page may have unsaved changes). */ windows?: readonly WindowSpec[]; onSaved?: (v: ViewSettings | null) => void; /** Called after a product image was added, replaced or deleted, or another one became the main one. */ onImages?: () => void; /** Called after an action button (save / remove) succeeded, so the host can close the editor. */ onDone?: () => void }) {
  const ref = useRef<CartonViewHandle>(null);
  const stage = useRef<HTMLDivElement>(null);
  const theme = useSceneTheme();
  const [saved, setSaved] = useState<ViewSettings | null>(data.view);
  const [live, setLive] = useState<ViewSettings>(data.view ?? STANDARD_VIEW);
  /** The same view as it would be saved (its zoom is measured in another way, see lib/fold-focus.ts). */
  const [toSave, setToSave] = useState<ViewSettings>(live);
  const [progress, setProgress] = useState((data.view ?? STANDARD_VIEW).progress);
  const [busy, setBusy] = useState(false);
  const [clean, setClean] = useState(false); // true only while the product image is taken: the box without its watermark
  const [artwork, setArtwork] = useState(data.artwork); // on the box for the product images
  const [artworkFit, setArtworkFit] = useState(data.artworkFit);
  const [picture, setPicture] = useState<{ id: string; loaded: ArtworkPicture | null } | null>(null); // `loaded` null = it could not be loaded
  const built = useMemo(() => {
    try {
      return { ...boxForViewData(data, windows ?? data.windows), error: null };
    } catch (e) {
      return { geo: null, rigid: null, error: e instanceof Error ? e.message : "This template could not be built." };
    }
  }, [data, windows]);
  const [startView] = useState(data.view); // the view the 3D starts with; later moves come from the camera itself

  const autoFocus = useAutoFocus();
  const current: ViewSettings = { ...live, progress };
  const dirty = !same({ ...toSave, progress }, saved);

  const move = (patch: Partial<ViewSettings>) => {
    const next = { ...current, ...patch };
    if ("progress" in patch) setProgress(next.progress);
    else ref.current?.setView(next);
    setLive(next);
  };

  async function save() {
    const v = ref.current?.getStartView() ?? toSave;
    setBusy(true);
    try {
      const r = await saveTemplateView(slug, { ...v, progress });
      if (r.ok) {
        notify.success(r.message);
        setSaved({ ...v, progress });
        onSaved?.({ ...v, progress });
        onDone?.();
      } else notify.error(r.message);
    } catch {
      notify.error("Could not save the view. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  /** A picture of the box exactly as it is on screen, for the product images. Transparent around the box: the pages put a colour behind it. */
  const shoot = () => {
    // The picture stays clean: the watermark comes off for it and is back before the screen is drawn again.
    flushSync(() => setClean(true));
    const url = ref.current?.snapshot(PRODUCT_IMAGE) ?? null;
    setClean(false);
    return url;
  };

  async function clear() {
    setBusy(true);
    try {
      const r = await saveTemplateView(slug, null);
      if (r.ok) {
        notify.success(r.message);
        setSaved(null);
        onSaved?.(null);
        onDone?.();
        setProgress(STANDARD_VIEW.progress);
        setLive(STANDARD_VIEW);
        setToSave(STANDARD_VIEW);
        ref.current?.setView(STANDARD_VIEW);
      } else notify.error(r.message);
    } catch {
      notify.error("Could not clear the view. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const boxPaper = data.kind === "split" ? data.imported.boxMaterial?.paper?.typeId : undefined;
  const board = useMemo(() => (built.rigid ? { ...wrapOf(boxPaper), thickness: built.rigid.thickness } : built.geo ? boardOf(built.geo) : null), [built, boxPaper]);
  const paper = usePaperPattern(board?.family);

  const { geo, rigid } = built;
  const artworkId = artwork?.id ?? null;
  const boardColor = board?.color ?? null;
  useEffect(() => {
    if (!artworkId) return;
    let live = true;
    void import("./artwork-texture")
      .then((m) => m.loadArtwork(artworkId))
      .catch(() => null)
      .then((loaded) => live && setPicture({ id: artworkId, loaded }));
    return () => {
      live = false;
    };
  }, [artworkId]);
  const worn = picture?.id === artworkId ? picture : null; // this artwork, not the one before
  const loaded = worn?.loaded ?? null;
  // Drawn at once, not in an effect: a picture taken right after a change always has the artwork where the sliders put it.
  const texture = useMemo(() => {
    if (!geo || !boardColor || !loaded) return null;
    if (!rigid) {
      const art = loaded.wrap(geo, boardColor, artworkFit);
      return art && { canvas: art.canvas, rect: art.rect, flat: { art, geo } };
    }
    const box = outsideOnly(rigid);
    const art = loaded.wrap(box.geo, boardColor, artworkFit);
    if (!art) return null;
    const plain = paperUnder(paper, boardColor, 0);
    const { outside, inside, rect } = rigidPictures(box, art.canvas, art.rect, { outside: boardColor, inside: boardColor }, { outside: plain, inside: plain });
    return { canvas: outside, inside, rect, flat: { art, geo: box.geo } };
  }, [geo, rigid, boardColor, loaded, artworkFit, paper]);
  const artworkState = !artworkId || loaded ? "ready" : worn ? "failed" : "loading";
  // The artwork before stays on the box until the next one is there, so the plain board does not flash in between.
  const [last, setLast] = useState(texture);
  if (texture && texture !== last) setLast(texture);
  const shown = artworkState === "loading" ? last : texture;

  if (!built.geo || !board) return <p role="alert" className="text-sm text-destructive">{built.error}</p>;
  return (
    <div className="@container">
      <div className="grid gap-x-6 gap-y-5 @3xl:grid-cols-[min(20rem,max(16rem,50vh))_minmax(0,1fr)] @4xl:grid-cols-[min(23.75rem,max(16rem,50vh))_minmax(0,1fr)]">
        {/* 3:4, the shape of the product image, so what you see is what gets saved. How far the box is folded belongs to it. */}
        <div ref={stage} className="mx-auto w-full max-w-[min(23.75rem,max(16rem,50vh))] scroll-my-20 self-start overflow-hidden rounded-xl border">
          <div className="relative" style={{ background: sceneBackdropCss(theme) }}>
            <CartonView
              ref={ref}
              transparent
              className="aspect-[3/4] w-full"
              geo={built.geo}
              texture={shown?.canvas ?? null}
              textureRect={shown?.rect ?? null}
              insideArt={shown && "inside" in shown ? shown.inside : null}
              progress={progress}
              outsideColor={board.color}
              insideColor={board.look.inside}
              thickness={board.thickness}
              paper={paper}
              boardEdge={{ color: board.look.edge, flute: board.look.flute, wrapped: rigid !== null }}
              watermark={clean ? null : watermark}
              initialView={startView}
              autoFocus={autoFocus}
              onViewChange={(v) => {
                setLive((old) => ({ ...v, progress: old.progress }));
                setToSave(ref.current?.getStartView() ?? v);
              }}
            />
            <SceneTools viewRef={ref} without={["rotate"]} />
          </div>
          <div className="flex items-center gap-3 border-t px-3 py-2 text-sm">
            {rigid ? (
              <span role="group" aria-label="Show the box" className="flex shrink-0 rounded-md border p-0.5 text-xs">
                {rigidStops(rigid).map((s) => (
                  <button key={s.label} type="button" aria-pressed={isAtFold(progress, s.at)} onClick={() => move({ progress: s.at })} className="rounded px-1.5 py-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-muted aria-pressed:text-foreground">
                    {s.label}
                  </button>
                ))}
              </span>
            ) : <span className="text-muted-foreground">Folded</span>}
            <RangeSlider min={0} max={100} step={FOLD_STEP} value={foldPercent(progress)} aria-label="How far the box is folded" className="min-w-0 flex-1" onChange={(e) => move({ progress: Number(e.target.value) / 100 })} />
            <FoldNumber progress={progress} onChange={(p) => move({ progress: p })} />
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <section aria-label="Camera" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Camera className="size-4" aria-hidden /> Camera
                <InfoTip label="Camera">Drag to turn the box, scroll to zoom, right-drag or two fingers to move it, or use the buttons for small steps. Save view keeps what is on screen, the fold too: clients see the template like this first. Until a view is saved they see the standard view.</InfoTip>
              </h3>
              {saved ? (
                dirty ? <StatusPill tone="amber">Unsaved changes</StatusPill> : <StatusPill tone="green">Saved</StatusPill>
              ) : (
                <StatusPill tone="grey">{dirty ? "Not saved" : "Standard view"}</StatusPill>
              )}
              <div className="ml-auto flex items-center gap-1">
                {saved ? <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={busy} aria-label="Remove the saved view" title="Remove the saved view: clients get the standard view again" onClick={() => void clear()}><Trash2 aria-hidden /></Button> : null}
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => { move({ ...STANDARD_VIEW, progress }); }} title="Move the camera back to the standard position">Standard view</Button>
                <Button type="button" size="sm" disabled={busy} onClick={() => void save()}><Save aria-hidden /> Save view</Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-3">
              <Strip title="Rotate">
                <StepButton label="Turn left" onClick={() => move({ azimuthDeg: wrap(current.azimuthDeg - STEP.angle) })}><ChevronLeft aria-hidden /></StepButton>
                <StepButton label="Turn right" onClick={() => move({ azimuthDeg: wrap(current.azimuthDeg + STEP.angle) })}><ChevronRight aria-hidden /></StepButton>
                <StepButton label="Tilt up" onClick={() => move({ elevationDeg: clamp(current.elevationDeg + STEP.angle, -89, 89) })}><ChevronUp aria-hidden /></StepButton>
                <StepButton label="Tilt down" onClick={() => move({ elevationDeg: clamp(current.elevationDeg - STEP.angle, -89, 89) })}><ChevronDown aria-hidden /></StepButton>
                <StepButton label="Roll left" onClick={() => move({ rollDeg: wrap(current.rollDeg - STEP.angle) })}><RotateCcw aria-hidden /></StepButton>
                <StepButton label="Roll right" onClick={() => move({ rollDeg: wrap(current.rollDeg + STEP.angle) })}><RotateCw aria-hidden /></StepButton>
              </Strip>
              <Strip title="Move">
                <StepButton label="Move left" onClick={() => move({ panX: clamp(current.panX - STEP.move, -3, 3) })}><ChevronLeft aria-hidden /></StepButton>
                <StepButton label="Move right" onClick={() => move({ panX: clamp(current.panX + STEP.move, -3, 3) })}><ChevronRight aria-hidden /></StepButton>
                <StepButton label="Move up" onClick={() => move({ panY: clamp(current.panY + STEP.move, -3, 3) })}><ChevronUp aria-hidden /></StepButton>
                <StepButton label="Move down" onClick={() => move({ panY: clamp(current.panY - STEP.move, -3, 3) })}><ChevronDown aria-hidden /></StepButton>
                <StepButton label="Move closer" onClick={() => move({ panZ: clamp(current.panZ + STEP.move, -3, 3) })}><ArrowUpRight aria-hidden /></StepButton>
                <StepButton label="Move away" onClick={() => move({ panZ: clamp(current.panZ - STEP.move, -3, 3) })}><ArrowDownLeft aria-hidden /></StepButton>
              </Strip>
              <Strip title="Zoom">
                <StepButton label="Zoom out" onClick={() => move({ zoom: clamp(current.zoom / STEP.zoom, 0.2, 10) })}><Minus aria-hidden /></StepButton>
                <span className="w-12 text-center text-xs tabular-nums">{current.zoom.toFixed(2)}×</span>
                <StepButton label="Zoom in" onClick={() => move({ zoom: clamp(current.zoom * STEP.zoom, 0.2, 10) })}><Plus aria-hidden /></StepButton>
              </Strip>
            </div>
          </section>

          <ProductImagesPanel slug={slug} initial={data.productImages} {...(onImages ? { onChanged: onImages } : {})} background={data.productImageBackground} artwork={artwork} artworkState={artworkState} onArtwork={setArtwork} artworkFit={artworkFit} onArtworkFit={setArtworkFit} flat={artworkId ? (shown?.flat ?? null) : null} stage={stage} shoot={shoot} disabled={busy} />
        </div>
      </div>
    </div>
  );
}

function StatusPill({ tone, children }: { tone: "green" | "amber" | "grey"; children: React.ReactNode }) {
  const color = tone === "green" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : tone === "amber" ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300" : "bg-muted text-muted-foreground";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${color}`}>{children}</span>;
}
