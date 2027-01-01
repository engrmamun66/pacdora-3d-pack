"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Play, RotateCcw } from "lucide-react";
import { applyWindows, generateDieline } from "@packaging/dieline-engine";
import { ShadowTool } from "@/components/viewer3d/shadow-menu";
import { CameraViewTool } from "@/components/viewer3d/camera-view-menu";
import { DimensionTool } from "@/components/viewer3d/dimension-tool";
import { useSceneTheme } from "@/components/viewer3d/scene-theme";
import { CartonView, type CartonViewHandle } from "@/components/viewer3d/carton-view";
import { paperUnder } from "@/components/viewer3d/paper";
import { usePaperPattern } from "@/components/viewer3d/paper-pattern-provider";
import { sceneBackdropCss } from "@/lib/scene-backdrop";
import { boardColors, boardOf, wrapOf } from "@/lib/board-look";
import { rigidPictures } from "@/lib/rigid-art";
import { rigidBoxOf } from "@/lib/rigid-box";
import { importedGenerator } from "@/lib/split-sheet";
import { useFoldRange } from "@/components/viewer3d/fold-range";
import { useAutoFocus } from "@/components/viewer3d/auto-focus";
import { AutoFocusCorner } from "@/components/viewer3d/auto-focus-toggle";
import { renderArtwork, type RasterRect } from "@/components/editor/artwork-raster";
import { setAssetUrlBase } from "@/components/editor/fabric-map";
import type { PortalScene } from "@/server/portal";
import type { LayoutSpec } from "@/lib/scene-layout";
import { RangeSlider } from "@/components/ui/range-slider";

/** The box of a shared template in 3D: drag to turn, scroll to zoom, a slider (and a button) to fold it. */
export function Scene3D({ userHash, scene, foldable, onFoldable, layout = null, backgroundUrl = null, onReady }: {
  /** Called once the box is drawn with its artwork (or cannot be shown), so the page can fade the view in. */
  onReady?: () => void; userHash: string; scene: PortalScene; foldable: boolean; onFoldable: (v: boolean) => void; /** Copies of the box in an arrangement (a template layout); null = the one box. */ layout?: LayoutSpec | null; /** A picture behind the box (a featured background); null = the plain studio colour. */ backgroundUrl?: string | null }) {
  const [raster, setRaster] = useState<{ canvas: HTMLCanvasElement; inside?: HTMLCanvasElement; rect: RasterRect } | null>(null);
  const [failed, setFailed] = useState(false);
  const view = useRef<CartonViewHandle>(null);
  const theme = useSceneTheme();

  // Effects run in order, so this is set before the texture below asks for the pictures.
  // Pictures come from the public route of this page, not the owner's private one. Put it back when the view goes away.
  useEffect(() => {
    // Not put back on unmount: while a new view fades in over the old one both exist, and this page never uses the owner's private route.
    setAssetUrlBase(`/api/portal/assets/${encodeURIComponent(userHash)}`);
  }, [userHash]);

  const geo = useMemo(() => {
    try {
      const base = scene.imported ? importedGenerator(scene.imported).generate(scene.params) : generateDieline(scene.generatorId, scene.params);
      return applyWindows(base, scene.windows).geo;
    } catch {
      return null;
    }
  }, [scene]);

  /** The box of a split template: `geo` is only the sheet with its pieces. */
  const rigid = useMemo(() => rigidBoxOf(scene.imported, geo), [scene, geo]);
  const board = useMemo(() => (rigid ? wrapOf(scene.material) : geo ? boardOf(geo, scene.material) : null), [geo, rigid, scene]);
  const colors = board ? boardColors(scene.threeD, board) : null;
  const sheetColor = colors?.outside;
  const insideColor = rigid && colors ? colors.inside : "";
  const paper = usePaperPattern(board?.family, scene.pattern);
  const thickness = board?.thickness ?? 0;

  useEffect(() => onFoldable(rigid !== null || (geo?.foldTree.hinges.length ?? 0) > 0), [geo, rigid, onFoldable]);

  useEffect(() => {
    if (!geo || !sheetColor) return;
    let cancelled = false;
    renderArtwork(geo, scene.artwork, { pxPerMm: 6, background: rigid ? "transparent" : sheetColor, paintBoard: rigid ? undefined : paperUnder(paper, sheetColor, thickness) })
      .then((r) => {
        if (cancelled) return;
        const made = rigid ? rigidPictures(rigid, r.canvas, r.rect, { outside: sheetColor, inside: insideColor }, { outside: paperUnder(paper, sheetColor, 0), inside: paperUnder(paper, insideColor, 0) }) : null;
        setRaster(made ? { canvas: made.outside, inside: made.inside, rect: made.rect } : { canvas: r.canvas, rect: r.rect });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [geo, rigid, scene, sheetColor, insideColor, paper, thickness]);

  // The Client can leave the folding out (a checkbox of the online design page): then the slider shows only how the folded pieces go together.
  const { progress, percent, setPercent, only, play } = useFoldRange(rigid?.geo ?? geo, scene.threeD.placementOnly === true, scene.initialView?.progress ?? scene.threeD.foldProgress);
  const what = only ? "Placement" : "Fold";
  const autoFocus = useAutoFocus();

  // Ready: the box has its artwork (two frames later, so it has been drawn), or there is nothing to wait for.
  const readyRef = useRef(onReady);
  useEffect(() => {
    readyRef.current = onReady;
  }, [onReady]);
  const noBox = !geo || failed;
  useEffect(() => {
    if (!raster && !noBox) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => readyRef.current?.());
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [raster, noBox]);

  if (!geo || !board || !colors || failed) return <div className="grid h-full place-items-center p-6 text-center text-sm text-muted-foreground">The 3D view is not available for this template.</div>;
  return (
    <div className="flex h-full flex-col">
      {/* The canvas is see-through, so the background picture (or the studio colour) behind it shows, with the box's shadow on it. */}
      <div className="relative min-h-0 flex-1 bg-cover bg-center" style={{ backgroundImage: backgroundUrl ? `url("${backgroundUrl}")` : sceneBackdropCss(theme) }}>
        <CartonView ref={view} className="size-full" transparent geo={rigid?.geo ?? geo} layout={layout} autoFocus={autoFocus} insideArt={raster?.inside ?? null} texture={raster?.canvas ?? null} textureRect={raster?.rect ?? null} progress={progress} outsideColor={colors.outside} insideColor={colors.inside} thickness={rigid?.thickness ?? board.thickness} paper={paper} boardEdge={rigid ? { color: colors.outside, wrapped: true } : { color: board.look.edge, flute: board.look.flute }} initialView={scene.initialView} watermark={scene.watermark} />
        <ShadowTool viewRef={view} />
        <CameraViewTool viewRef={view} />
        <DimensionTool viewRef={view} background={!backgroundUrl} />
        {foldable ? <AutoFocusCorner /> : null}
      </div>
      {/* The slider stands in the middle, where the hand is; on phones it has a line of its own. */}
      <div className="flex flex-wrap items-center gap-3 border-t bg-background/80 px-3 py-2 text-xs">
        {foldable ? (
          <button type="button" onClick={() => play()} className="flex items-center gap-1 rounded-md border px-2 py-1 hover:bg-muted"><Play className="size-3" aria-hidden /> {only ? "Place" : "Fold"}</button>
        ) : (
          <span className="text-muted-foreground">This dieline is flat.</span>
        )}
        <button type="button" onClick={() => view.current?.resetView()} className="flex items-center gap-1 rounded-md border px-2 py-1 hover:bg-muted"><RotateCcw className="size-3" aria-hidden /> Reset view</button>
        {foldable ? (
          <label className="mx-auto flex max-w-80 flex-1 basis-52 items-center gap-2">
            {what}
            <RangeSlider min={0} max={100} value={percent} aria-label={`${what} amount`} className="min-w-0 flex-1" onChange={(e) => setPercent(Number(e.target.value))} />
            <span className="w-8 tabular-nums">{percent}%</span>
          </label>
        ) : null}
        <span className={`text-muted-foreground ${foldable ? "max-sm:hidden" : "ml-auto"}`}>Drag to turn · scroll to zoom</span>
      </div>
    </div>
  );
}
