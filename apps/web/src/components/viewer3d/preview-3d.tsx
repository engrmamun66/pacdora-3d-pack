"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Play, RotateCcw } from "lucide-react";
import type { DielineGeometry, WatermarkSpec } from "@packaging/dieline-engine";
import type { Artwork, ProjectDoc } from "@packaging/schema";
import { renderArtwork, type RasterRect } from "@/components/editor/artwork-raster";
import type { ViewSettings } from "@/lib/view-settings";
import { CartonView, type CartonViewHandle } from "./carton-view";
import { GridToggle } from "./grid-toggle";
import { RotationControls } from "./rotation-controls";
import { RangeSlider } from "@/components/ui/range-slider";
import { boardColors, boardOf, wrapOf } from "@/lib/board-look";
import { paperUnder } from "./paper";
import { usePaperPattern } from "./paper-pattern-provider";
import type { LayoutItem } from "@/lib/scene-layout";
import { CaptureBar } from "./capture-bar";

import type { RigidBox } from "@/lib/rigid-box";
import { rigidPictures } from "@/lib/rigid-art";
import { useFoldRange } from "./fold-range";
import { useFollowFold } from "./follow-fold";

export type ThreeDSettings = ProjectDoc["threeD"];

/**
 * Live 3D preview: renders the artwork in flat-sheet space (same mapping as the
 * 2D editor) and folds it with the engine's fold tree.
 */
export function Preview3D({
  geo,
  rigid = null,
  artwork,
  material = null,
  pattern = null,
  settings,
  onSettings,
  viewRef,
  initialView = null,
  watermark = null,
  projectId,
  layouts = [],
  layoutId,
  onLayoutId,
  onPanelHover,
  beforeCapture,
  hasSharedPage = false,
}: {
  /** This design has a page for customers: then there is a checkbox for what they see of the fold. */
  hasSharedPage?: boolean;
  /** Saves the design before a 3D picture is taken (the picture keeps a copy of the design). */
  beforeCapture?: () => Promise<void>;
  /** The pointer is over a panel of the box in the 3D view (null = over none). */
  onPanelHover?: (id: string | null) => void;
  /** With a saved project: layouts to show the box in, and the button that keeps 3D pictures of it. */
  projectId?: string;
  layouts?: LayoutItem[];
  /** The layout shown (null = one box) and how to change it: the page picks it in its own bar. */
  layoutId: string | null;
  onLayoutId: (id: string | null) => void;
  watermark?: WatermarkSpec | null;
  initialView?: ViewSettings | null;
  geo: DielineGeometry;
  /** The box of a split template: `geo` is the sheet with its pieces, this is what they are put together to. */
  rigid?: RigidBox | null;
  artwork: Artwork;
  /** The board family saved with the project; null = read it from the thickness. For a split template the paper around its boards. */
  material?: string | null;
  /** The paper pattern saved with the project; null = the one of the site. */
  pattern?: string | null;
  settings: ThreeDSettings;
  onSettings: (s: ThreeDSettings) => void;
  viewRef?: React.RefObject<CartonViewHandle | null>;
}) {
  const [raster, setRaster] = useState<{ canvas: HTMLCanvasElement; inside?: HTMLCanvasElement; rect: RasterRect } | null>(null);
  const range = useFoldRange(rigid?.geo ?? geo, settings.placementOnly === true, settings.foldProgress);
  const { progress, percent, only, placing } = range;
  const localRef = useRef<CartonViewHandle>(null);
  const inner = viewRef ?? localRef;
  const board = useMemo(() => (rigid ? wrapOf(material) : boardOf(geo, material)), [geo, material, rigid]);
  const colors = boardColors(settings, board);
  const paper = usePaperPattern(board.family, pattern);
  /** Only a box with papers inside has pictures there. */
  const rigidInside = rigid ? colors.inside : "";
  // Pieces that wait beside the box take more room than the closed box: the camera steps back for them.
  const { frame, leave } = useFollowFold(inner, rigid?.geo ?? geo, progress, (rigid !== null || only) && !layoutId);
  const layout = layouts.find((l) => l.id === layoutId)?.spec ?? null;

  // Re-render the texture shortly after the artwork or board colour changes.
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      void renderArtwork(geo, artwork, { pxPerMm: 6, background: rigid ? "transparent" : colors.outside, paintBoard: rigid ? undefined : paperUnder(paper, colors.outside, board.thickness) }).then((r) => {
        if (cancelled) return;
        if (!rigid) return setRaster({ canvas: r.canvas, rect: r.rect });
        const made = rigidPictures(rigid, r.canvas, r.rect, { outside: colors.outside, inside: rigidInside }, { outside: paperUnder(paper, colors.outside, 0), inside: paperUnder(paper, rigidInside, 0) });
        setRaster({ canvas: made.outside, inside: made.inside, rect: made.rect });
      });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [geo, rigid, artwork, colors.outside, rigidInside, paper, board.thickness]);

  /** The checkbox: what customers see, and this 3D view shows the same from now on. The pieces go together once, so it is clear what changed. */
  const setPlacementOnly = (on: boolean) => {
    const { placementOnly: _was, ...rest } = settings;
    void _was;
    onSettings(on ? { ...rest, placementOnly: true } : rest);
    if (on) range.play(placing ?? 0);
    else if (rigid === null) leave(400);
  };
  const what = only ? "Placement" : "Fold";

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <CartonView
        ref={inner}
        initialView={initialView}
        className="min-h-0 flex-1"
        geo={rigid?.geo ?? geo}
        insideArt={raster?.inside ?? null}
        texture={raster?.canvas ?? null}
        textureRect={raster?.rect ?? null}
        progress={progress}
        outsideColor={colors.outside}
        insideColor={colors.inside}
        thickness={rigid?.thickness ?? board.thickness}
        paper={paper}
        boardEdge={rigid ? { color: colors.outside, wrapped: true } : { color: board.look.edge, flute: board.look.flute }}
        watermark={watermark}
        {...(rigid ? { onReady: frame } : {})}
        layout={layout}
        followLayout={only}
        {...(onPanelHover ? { onPanelHover } : {})}
      />
      <GridToggle viewRef={inner} />
      <RotationControls viewRef={inner} />
      {projectId ? <CaptureBar projectId={projectId} viewRef={inner} layouts={layouts} layoutId={layoutId} onLayout={onLayoutId} progress={progress} onProgress={range.setProgress} {...(beforeCapture ? { beforeShot: beforeCapture } : {})} /> : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t bg-background px-3 py-2 text-xs">
        {placing !== null && hasSharedPage ? (
          <label className="flex basis-full cursor-pointer items-center gap-2 font-medium" data-tip="Customers then see the folded pieces go together on your shared page, not the folding itself">
            <input type="checkbox" className="size-3.5 cursor-pointer accent-primary" checked={only} onChange={(e) => setPlacementOnly(e.target.checked)} />
            Only show how the pieces go together
          </label>
        ) : null}
        <label className="flex min-w-[150px] flex-1 items-center gap-2.5">
          <span className="font-medium text-muted-foreground">{what}</span>
          <RangeSlider
            min={0}
            max={100}
            value={percent}
            aria-label={`${what} amount`}
            className="fold-range min-w-0 flex-1"
            style={{ "--p": `${percent}%` } as React.CSSProperties}
            onChange={(e) => range.setPercent(Number(e.target.value))}
            onPointerUp={() => onSettings({ ...settings, foldProgress: progress })}
            onKeyUp={() => onSettings({ ...settings, foldProgress: progress })}
          />
          <span className="w-9 rounded-md bg-muted px-1.5 py-0.5 text-center font-medium tabular-nums">{percent}%</span>
        </label>
        <div className="flex items-center gap-1">
          <button type="button" data-tip={only ? "Play how the pieces go together" : "Play the folding animation"} className="flex h-7 items-center gap-1.5 rounded-md bg-primary px-2.5 font-medium text-primary-foreground transition-opacity hover:opacity-85 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={() => range.play()}>
            <Play className="size-3 fill-current" /> {only ? "Place" : "Fold"}
          </button>
          <button type="button" data-tip="Reset the camera" className="flex h-7 items-center gap-1.5 rounded-md px-2 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={frame}>
            <RotateCcw className="size-3" /> View
          </button>
        </div>
        <div className="flex items-center gap-3">
          <NativeColor label="Board" ariaLabel="Board colour (outside)" value={colors.outside} onCommit={(outsideColor) => onSettings({ ...settings, outsideColor })} />
          <NativeColor label="Inside" ariaLabel="Inside colour" value={colors.inside} onCommit={(insideColor) => onSettings({ ...settings, insideColor })} />
        </div>
      </div>
    </div>
  );
}

/** Colour input that commits when the picker closes (native change), not on every drag step. */
function NativeColor({ label, ariaLabel, value, onCommit }: { label: string; ariaLabel: string; value: string; onCommit: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const commit = useEffectEvent((v: string) => v !== value && onCommit(v));
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = () => commit(el.value);
    el.addEventListener("change", h);
    return () => el.removeEventListener("change", h);
  }, [value]); // the input remounts (key) when the value changes
  return (
    <label className="flex items-center gap-1.5 font-medium text-muted-foreground">
      {label}
      <input ref={ref} type="color" aria-label={ariaLabel} defaultValue={value} key={value} className="color-chip" />
    </label>
  );
}
