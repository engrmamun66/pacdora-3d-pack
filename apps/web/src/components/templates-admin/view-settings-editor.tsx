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
import { GridToggle } from "@/components/viewer3d/grid-toggle";
import { STUDIO_BACKDROP_CSS } from "@/components/viewer3d/studio";
import { boardOf } from "@/lib/board-look";
import { notify } from "@/lib/notify";
import { STANDARD_VIEW, type ViewSettings } from "@/lib/view-settings";
import { RangeSlider } from "@/components/ui/range-slider";
import type { BoxTexture } from "./artwork-texture";
import { ProductImagesPanel } from "./product-images-panel";

/** Dieline geometry of a template at its default size (what clients see first). */
export function geometryForViewData(data: TemplateViewData, windows: readonly WindowSpec[] = data.windows): DielineGeometry {
  let geo: DielineGeometry;
  if (data.kind === "builtin") geo = generateDieline(data.generatorId, data.params);
  else {
    const flat = data.flat as FlatDieline;
    geo = createImportedGenerator(data.templateId, flat, data.fold).generate(importedStartParams(data.flat, data.fold));
  }
  // The template's window holes are cut into the box too, as clients will see it (and as the product image is taken).
  return windows.length > 0 ? applyWindows(geo, windows).geo : geo;
}

/** Size of the picture saved for the template list: portrait, because it fills the narrow right side of a card. */
const PRODUCT_IMAGE = { width: 900, height: 1200 } as const;

const same = (a: ViewSettings | null, b: ViewSettings | null) =>
  a === b || (a !== null && b !== null && (Object.keys(a) as (keyof ViewSettings)[]).every((k) => Math.abs(Number(a[k]) - Number(b[k])) < 0.011));

/** What one click changes: degrees, box sizes (pan) and the zoom factor. */
const STEP = { angle: 15, move: 0.1, zoom: 1.15 } as const;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/** One round arrow-style button of the camera pad. */
function PadButton({ label, onClick, children, className = "" }: { label: string; onClick: () => void; children: React.ReactNode; className?: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={`inline-flex size-9 items-center justify-center rounded-lg border border-input bg-background text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted ${className}`}
    >
      {children}
    </button>
  );
}

/** A titled group of pad buttons. */
function PadGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 p-3">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      {children}
    </div>
  );
}

/**
 * Set the view a template's 3D preview starts with. Turn, zoom and pan the box as a
 * client would; or use the buttons, and "Save view"
 * stores exactly what is on screen, including how far the box is folded.
 */
export function ViewSettingsEditor({ slug, data, windows, watermark = null, onSaved, onDone }: { slug: string; data: TemplateViewData; /** Shown on the box on screen, never on the saved product image. */ watermark?: WatermarkSpec | null; /** Window holes to show instead of the saved ones (the admin page may have unsaved changes). */ windows?: readonly WindowSpec[]; onSaved?: (v: ViewSettings | null) => void; /** Called after an action button (save / remove) succeeded, so the host can close the editor. */ onDone?: () => void }) {
  const ref = useRef<CartonViewHandle>(null);
  const [saved, setSaved] = useState<ViewSettings | null>(data.view);
  const [live, setLive] = useState<ViewSettings>(data.view ?? STANDARD_VIEW);
  const [progress, setProgress] = useState((data.view ?? STANDARD_VIEW).progress);
  const [busy, setBusy] = useState(false);
  const [clean, setClean] = useState(false); // true only while the product image is taken: the box without its watermark
  const [artwork, setArtwork] = useState(data.artwork); // on the box for the product images
  const [texture, setTexture] = useState<{ id: string; geo: DielineGeometry; made: BoxTexture | null } | null>(null); // `made` null = it could not be loaded
  const built = useMemo(() => {
    try {
      return { geo: geometryForViewData(data, windows ?? data.windows), error: null };
    } catch (e) {
      return { geo: null, error: e instanceof Error ? e.message : "This template could not be built." };
    }
  }, [data, windows]);
  const [startView] = useState(data.view); // the view the 3D starts with; later moves come from the camera itself

  const current: ViewSettings = { ...live, progress };
  const dirty = !same(current, saved);

  const move = (patch: Partial<ViewSettings>) => {
    const next = { ...current, ...patch };
    if ("progress" in patch) setProgress(next.progress);
    else ref.current?.setView(next);
    setLive(next);
  };

  async function save() {
    const v = ref.current?.getView() ?? current;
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
        ref.current?.setView(STANDARD_VIEW);
      } else notify.error(r.message);
    } catch {
      notify.error("Could not clear the view. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const board = useMemo(() => (built.geo ? boardOf(built.geo) : null), [built.geo]);

  const geo = built.geo;
  const artworkId = artwork?.id ?? null;
  const boardColor = board?.color ?? null;
  useEffect(() => {
    if (!geo || !artworkId || !boardColor) return;
    let live = true;
    void import("./artwork-texture")
      .then((m) => m.artworkTexture(geo, artworkId, boardColor))
      .catch(() => null)
      .then((made) => live && setTexture({ id: artworkId, geo, made }));
    return () => {
      live = false;
    };
  }, [geo, artworkId, boardColor]);
  const worn = texture && texture.id === artworkId && texture.geo === geo ? texture : null; // the texture of this box and this artwork, not of the ones before
  const artworkState = !artworkId || worn?.made ? "ready" : worn ? "failed" : "loading";

  if (!built.geo || !board) return <p role="alert" className="text-sm text-destructive">{built.error}</p>;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="mx-auto flex w-full flex-col gap-2" style={{ maxWidth: "min(100%, 52vh)" }}>
          {/* 3:4, the shape of the product image, so what you see is what gets saved. */}
          <div className="relative overflow-hidden rounded-xl border" style={{ background: STUDIO_BACKDROP_CSS }}>
            <CartonView
              ref={ref}
              transparent
              className="aspect-[3/4] w-full"
              geo={built.geo}
              texture={worn?.made?.canvas ?? null}
              textureRect={worn?.made?.rect ?? null}
              progress={progress}
              outsideColor={board.color}
              insideColor={board.look.inside}
              thickness={board.thickness}
              boardGrain={board.look.grain}
              boardEdge={{ color: board.look.edge, flute: board.look.flute }}
              surface={board.look.surface}
              watermark={clean ? null : watermark}
              initialView={startView}
              onViewChange={(v) => setLive((old) => ({ ...v, progress: old.progress }))}
            />
            <GridToggle viewRef={ref} />
          </div>
          <label className="flex items-center gap-3 rounded-xl border px-3 py-2 text-sm">
            <span className="text-muted-foreground">Folded</span>
            <RangeSlider min={0} max={100} value={Math.round(progress * 100)} aria-label="How far the box is folded" className="min-w-0 flex-1" onChange={(e) => move({ progress: Number(e.target.value) / 100 })} />
            <span className="w-10 text-right text-xs tabular-nums">{Math.round(progress * 100)}%</span>
          </label>
        </div>
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          Camera
          <InfoTip label="Camera">Drag to turn the box, scroll to zoom, right-drag or two fingers to move it, or use the buttons for small steps. What you see here is the whole product image, and the template list shows all of it.</InfoTip>
        </p>
      </div>

      <div className="flex flex-col gap-4">
        <section aria-label="Starting view" className="flex flex-col gap-3 rounded-xl border p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><Camera className="size-4" aria-hidden /> Starting view</h3>
            {saved ? (
              dirty ? <StatusPill tone="amber">Unsaved changes</StatusPill> : <StatusPill tone="green">Saved</StatusPill>
            ) : (
              <StatusPill tone="grey">{dirty ? "Not saved" : "Standard view"}</StatusPill>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <PadGroup title="Rotate">
              <div className="grid grid-cols-3 gap-1">
                <span />
                <PadButton label="Tilt up" onClick={() => move({ elevationDeg: clamp(current.elevationDeg + STEP.angle, -89, 89) })}><ChevronUp className="size-4" aria-hidden /></PadButton>
                <span />
                <PadButton label="Turn left" onClick={() => move({ azimuthDeg: wrap(current.azimuthDeg - STEP.angle) })}><ChevronLeft className="size-4" aria-hidden /></PadButton>
                <PadButton label="Roll left" onClick={() => move({ rollDeg: wrap(current.rollDeg - STEP.angle) })}><RotateCcw className="size-4" aria-hidden /></PadButton>
                <PadButton label="Turn right" onClick={() => move({ azimuthDeg: wrap(current.azimuthDeg + STEP.angle) })}><ChevronRight className="size-4" aria-hidden /></PadButton>
                <span />
                <PadButton label="Tilt down" onClick={() => move({ elevationDeg: clamp(current.elevationDeg - STEP.angle, -89, 89) })}><ChevronDown className="size-4" aria-hidden /></PadButton>
                <PadButton label="Roll right" onClick={() => move({ rollDeg: wrap(current.rollDeg + STEP.angle) })}><RotateCw className="size-4" aria-hidden /></PadButton>
              </div>
            </PadGroup>
            <PadGroup title="Move">
              <div className="grid grid-cols-3 gap-1">
                <span />
                <PadButton label="Move up" onClick={() => move({ panY: clamp(current.panY + STEP.move, -3, 3) })}><ChevronUp className="size-4" aria-hidden /></PadButton>
                <PadButton label="Move closer" onClick={() => move({ panZ: clamp(current.panZ + STEP.move, -3, 3) })}><ArrowUpRight className="size-4" aria-hidden /></PadButton>
                <PadButton label="Move left" onClick={() => move({ panX: clamp(current.panX - STEP.move, -3, 3) })}><ChevronLeft className="size-4" aria-hidden /></PadButton>
                <span />
                <PadButton label="Move right" onClick={() => move({ panX: clamp(current.panX + STEP.move, -3, 3) })}><ChevronRight className="size-4" aria-hidden /></PadButton>
                <PadButton label="Move away" onClick={() => move({ panZ: clamp(current.panZ - STEP.move, -3, 3) })}><ArrowDownLeft className="size-4" aria-hidden /></PadButton>
                <PadButton label="Move down" onClick={() => move({ panY: clamp(current.panY - STEP.move, -3, 3) })}><ChevronDown className="size-4" aria-hidden /></PadButton>
                <span />
              </div>
            </PadGroup>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/50 p-3">
            <span className="text-xs font-medium text-muted-foreground">Zoom</span>
            <span className="flex items-center gap-2">
              <PadButton label="Zoom out" onClick={() => move({ zoom: clamp(current.zoom / STEP.zoom, 0.2, 10) })}><Minus className="size-4" aria-hidden /></PadButton>
              <span className="w-12 text-center text-sm tabular-nums">{current.zoom.toFixed(2)}×</span>
              <PadButton label="Zoom in" onClick={() => move({ zoom: clamp(current.zoom * STEP.zoom, 0.2, 10) })}><Plus className="size-4" aria-hidden /></PadButton>
            </span>
          </div>
          <div className="flex flex-col gap-2 border-t pt-3">
            <Button type="button" size="lg" className="w-full" disabled={busy} onClick={() => void save()}><Save className="size-4" aria-hidden /> Save view</Button>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => { move({ ...STANDARD_VIEW, progress }); }} title="Move the camera back to the standard position"><RotateCcw aria-hidden /> Standard view</Button>
              {saved ? <Button type="button" variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={busy} onClick={() => void clear()}><Trash2 aria-hidden /> Remove saved</Button> : null}
            </div>
            {!saved ? <p className="flex items-center gap-1 text-xs text-muted-foreground">Not saved yet <InfoTip label="Not saved yet">Clients see the standard view until you save one.</InfoTip></p> : null}
          </div>
        </section>

        <ProductImagesPanel slug={slug} initial={data.productImages} background={data.productImageBackground} artwork={artwork} artworkState={artworkState} onArtwork={setArtwork} shoot={shoot} disabled={busy} />
      </div>
    </div>
  );
}

function StatusPill({ tone, children }: { tone: "green" | "amber" | "grey"; children: React.ReactNode }) {
  const color = tone === "green" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : tone === "amber" ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300" : "bg-muted text-muted-foreground";
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${color}`}>{children}</span>;
}
