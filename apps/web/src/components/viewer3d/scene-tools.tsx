"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { SCENE_CORNERS, SCENE_TOOLS, toolsIn, type SceneCorner, type SceneTool } from "@/lib/scene-tools";
import { AutoFocusToggle } from "./auto-focus-toggle";
import { CameraViewTool } from "./camera-view-menu";
import type { CartonViewHandle } from "./carton-view";
import { DimensionTool } from "./dimension-tool";
import { GridTool, KeepViewTool } from "./grid-toggle";
import { RotationControls } from "./rotation-controls";
import { SceneThemeToggle } from "./scene-theme-toggle";
import { useSceneToolSettings } from "./scene-tools-provider";
import { ShadowTool } from "./shadow-menu";
import { useCanvasBottom } from "./strip";

/** The bottom corners stack upwards, so the first tool is always the one in the corner. */
const CORNER: Record<SceneCorner, string> = {
  "top-left": "top-(--tool-gap) left-(--tool-gap) flex-col items-start",
  "top-right": "top-(--tool-gap) right-(--tool-gap) flex-col items-end",
  "bottom-left": "bottom-(--tool-gap) left-(--tool-gap) flex-col-reverse items-start",
  "bottom-right": "right-(--tool-gap) bottom-(--tool-gap) flex-col-reverse items-end",
};

interface Props {
  viewRef: RefObject<CartonViewHandle | null>;
  /** Tools this view does not have, whatever the settings say. */
  without?: readonly SceneTool[];
  /** The page's unit for the sizes; without it the sizes tool has its own mm | in switch. */
  unit?: "mm" | "in";
  /** Start with the view kept (the lock pressed), whatever the settings say. */
  keepViewByDefault?: boolean;
  /** The settings page: a changed setting is shown at once, not only when a view opens. */
  follow?: boolean;
}

/**
 * All tools over a 3D view. Which ones, in which corner and how they start is the admin's choice (lib/scene-tools.ts).
 * Put it after the `CartonView`, in the same `relative` parent: it lies over the 3D picture and not over a control bar under it.
 */
export function SceneTools({ viewRef, without = [], unit, keepViewByDefault = false, follow = false }: Props) {
  const settings = useSceneToolSettings();
  const { shadow, tools } = settings;
  const gridOn = tools.grid.on;
  const keepOn = tools.keep.on;
  const box = useRef<HTMLDivElement>(null);
  const bottom = useCanvasBottom(box);
  const frame = () => box.current?.parentElement ?? null;

  useEffect(() => {
    if (!follow) return;
    viewRef.current?.setShadow(shadow);
    viewRef.current?.setGridVisible(gridOn);
    viewRef.current?.setKeepView(keepOn);
  }, [follow, shadow, gridOn, keepOn, viewRef]);

  const draw = (tool: SceneTool, place: { corner: SceneCorner; row: number } | null): ReactNode => {
    const corner = place?.corner ?? "top-left";
    const show = place !== null;
    const { on } = tools[tool];
    const key = `${tool}-${on}`; // another start: a new one (only the settings page changes it)
    switch (tool) {
      // Some do something without their button too: the grid, the kept view, the keys of the camera views, the sizes.
      case "grid":
        return <GridTool key={key} viewRef={viewRef} show={show} startOn={on} />;
      case "keep":
        return <KeepViewTool key={key} viewRef={viewRef} show={show} startOn={on || keepViewByDefault} />;
      case "camera":
        return <CameraViewTool key={key} viewRef={viewRef} show={show} corner={corner} frame={frame} startOpen={on} />;
      case "rotate":
        return show ? <RotationControls key={key} viewRef={viewRef} startOpen={on} /> : null;
      case "focus":
        return show ? <AutoFocusToggle key={tool} /> : null;
      case "shadow":
        return place ? <ShadowTool key={key} viewRef={viewRef} corner={corner} row={place.row} startOpen={on} start={shadow} follow={follow} /> : null;
      case "sizes":
        return <DimensionTool key={key} viewRef={viewRef} unit={unit} show={show} corner={corner} startOn={on} />;
      case "theme":
        return show ? <SceneThemeToggle key={tool} /> : null;
    }
  };

  return (
    // A container, so that a strip knows how wide the picture is.
    <div ref={box} className="pointer-events-none absolute inset-x-0 top-0 z-10 [container-type:size]" style={{ bottom }}>
      {SCENE_CORNERS.map((corner) => (
        <div key={corner} className={`absolute flex gap-(--tool-gap) *:pointer-events-auto ${CORNER[corner]}`}>
          {toolsIn(settings, corner, without).map((tool, row) => draw(tool, { corner, row }))}
        </div>
      ))}
      {SCENE_TOOLS.filter((t) => !tools[t].show && !without.includes(t)).map((t) => draw(t, null))}
    </div>
  );
}
