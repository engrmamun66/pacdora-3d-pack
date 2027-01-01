"use client";

import { useEffect, useState, type RefObject } from "react";
import { Grid3x3, Lock, LockOpen } from "lucide-react";
import type { CartonViewHandle } from "./carton-view";
import { CameraViewTool } from "./camera-view-menu";
import { ShadowTool } from "./shadow-menu";
import { DimensionTool } from "./dimension-tool";
import { toolButton, toolIcon, toolPlace } from "./tool-look";

/**
 * Icon button in the top left corner of a 3D view: shows or hides a floor grid behind the carton. Under it: keep the view. The camera views tool sits in the bottom left corner.
 * The parent must be `relative`. On from the start; pass `defaultOn={false}` to start with the grid hidden.
 * Pass `keepViewByDefault` to start with the view kept (the lock button selected).
 */
export function GridToggle({ viewRef, defaultOn = true, keepViewByDefault = false, unit }: { viewRef: RefObject<CartonViewHandle | null>; defaultOn?: boolean; keepViewByDefault?: boolean; /** The page's unit for the sizes tool (bottom right); without it the tool has its own mm | in switch. */ unit?: "mm" | "in" }) {
  const [on, setOn] = useState(defaultOn);

  // A view that was created earlier may already have its grid on; with `defaultOn` a view without one gets it now.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const view = viewRef.current;
      const shown = view?.isGridVisible() ?? false;
      if (defaultOn && view && !shown) view.setGridVisible(true);
      setOn(shown || (defaultOn && !!view));
    });
    return () => cancelAnimationFrame(id);
  }, [viewRef, defaultOn]);

  return (
    <>
    <button
      type="button"
      aria-label={on ? "Hide the grid" : "Show the grid"}
      aria-pressed={on}
      data-tip={on ? "Hide grid" : "Show grid"}
      onClick={() => {
        const next = !on;
        setOn(next);
        viewRef.current?.setGridVisible(next);
      }}
      style={{ top: toolPlace(0), left: toolPlace(0) }}
      className={`absolute z-10 ${toolButton(on)}`}
    >
      <Grid3x3 className={toolIcon} aria-hidden />
    </button>
    <KeepViewToggle viewRef={viewRef} defaultOn={keepViewByDefault} />
    <ShadowTool viewRef={viewRef} />
    <CameraViewTool viewRef={viewRef} />
    <DimensionTool viewRef={viewRef} unit={unit} />
    </>
  );
}

/**
 * Icon button under the grid button. When on, the camera (tilt x, turn y, roll z, zoom, position) stays where
 * it is while the 3D object is rebuilt, so an edit changes only the box, not your view.
 */
function KeepViewToggle({ viewRef, defaultOn }: { viewRef: RefObject<CartonViewHandle | null>; defaultOn: boolean }) {
  const [on, setOn] = useState(false);
  const [values, setValues] = useState<{ x: number; y: number; z: number } | null>(null);

  // Pick up a setting a longer-lived view already has, and follow the camera so the tooltip shows the numbers being kept.
  useEffect(() => {
    let off = () => {};
    const id = requestAnimationFrame(() => {
      const view = viewRef.current;
      if (!view) return;
      if (defaultOn && !view.isKeepView()) view.setKeepView(true);
      setOn(view.isKeepView());
      setValues(view.getRotation());
      off = view.onRotation((r) => setValues(r));
    });
    return () => {
      cancelAnimationFrame(id);
      off();
    };
  }, [viewRef, defaultOn]);

  const numbers = values ? `x ${Math.round(values.x)}°, y ${Math.round(values.y)}°, z ${Math.round(values.z)}°` : "";
  return (
    <button
      type="button"
      aria-label={on ? "Stop keeping the view" : "Keep the view when the model changes"}
      aria-pressed={on}
      data-tip={on ? `Keeping this view (${numbers}). Click to let it reset.` : `Keep this view (${numbers}) when the model changes: only the 3D object updates`}
      onClick={() => {
        const next = !on;
        setOn(next);
        viewRef.current?.setKeepView(next);
      }}
      style={{ top: toolPlace(1), left: toolPlace(0) }}
      className={`absolute z-10 ${toolButton(on)}`}
    >
      {on ? <Lock className={toolIcon} aria-hidden /> : <LockOpen className={toolIcon} aria-hidden />}
    </button>
  );
}
