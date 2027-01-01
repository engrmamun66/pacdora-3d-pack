"use client";

import { useEffect, useState, type RefObject } from "react";
import { Grid3x3, Lock, LockOpen } from "lucide-react";
import type { CartonViewHandle } from "./carton-view";
import { toolButton, toolIcon } from "./tool-look";

interface Props {
  viewRef: RefObject<CartonViewHandle | null>;
  /** false: no button, but the view still starts as `startOn` says. */
  show: boolean;
  startOn: boolean;
}

/** Tool of a 3D view (scene-tools.tsx): shows or hides a floor grid behind the carton. */
export function GridTool({ viewRef, show, startOn }: Props) {
  const [on, setOn] = useState(startOn);

  // A view that was created earlier may already have its grid on; with `startOn` a view without one gets it now.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const view = viewRef.current;
      const shown = view?.isGridVisible() ?? false;
      if (startOn && view && !shown) view.setGridVisible(true);
      setOn(shown || (startOn && !!view));
    });
    return () => cancelAnimationFrame(id);
  }, [viewRef, startOn]);

  if (!show) return null;
  return (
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
      className={toolButton(on)}
    >
      <Grid3x3 className={toolIcon} aria-hidden />
    </button>
  );
}

/**
 * Tool of a 3D view (scene-tools.tsx). When on, the camera (tilt x, turn y, roll z, zoom, position) stays where
 * it is while the 3D object is rebuilt, so an edit changes only the box, not your view.
 */
export function KeepViewTool({ viewRef, show, startOn }: Props) {
  const [on, setOn] = useState(false);
  const [values, setValues] = useState<{ x: number; y: number; z: number } | null>(null);

  // Pick up a setting a longer-lived view already has, and follow the camera so the tooltip shows the numbers being kept.
  useEffect(() => {
    let off = () => {};
    const id = requestAnimationFrame(() => {
      const view = viewRef.current;
      if (!view) return;
      if (startOn && !view.isKeepView()) view.setKeepView(true);
      setOn(view.isKeepView());
      setValues(view.getRotation());
      off = view.onRotation((r) => setValues(r));
    });
    return () => {
      cancelAnimationFrame(id);
      off();
    };
  }, [viewRef, startOn]);

  if (!show) return null;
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
      className={toolButton(on)}
    >
      {on ? <Lock className={toolIcon} aria-hidden /> : <LockOpen className={toolIcon} aria-hidden />}
    </button>
  );
}
