"use client";

import { useEffect, useState, type RefObject } from "react";
import { Ruler } from "lucide-react";
import type { CartonViewHandle } from "./carton-view";
import type { SceneCorner } from "@/lib/scene-tools";
import { atRight } from "./strip";
import { toolButton, toolIcon } from "./tool-look";

type Unit = "mm" | "in";

/**
 * Tool of a 3D view (scene-tools.tsx): shows the sizes as arrows with the value in the
 * middle: of every part of the box (outside, and inside when the board has a thickness) and, with "Panels", of every panel. Pass `unit` to follow the page's unit; without it a small
 * mm | in switch appears beside the button while the sizes are shown.
 */
export function DimensionTool({ viewRef, unit, corner, show, startOn }: { viewRef: RefObject<CartonViewHandle | null>; unit?: Unit | undefined; corner: SceneCorner; /** false: no button, but the view still starts as `startOn` says. */ show: boolean; startOn: boolean }) {
  const [on, setOn] = useState(startOn);
  const [own, setOwn] = useState<Unit>("mm");
  const [showBox, setShowBox] = useState(true);
  const [panels, setPanels] = useState(false);
  const shownUnit = unit ?? own;

  // Keep the 3D view in step with the switch and the unit; the box may be built a moment after this mounts, so try again once.
  useEffect(() => {
    // `?.()`: a view that was built before this tool existed (a hot-reloaded page) has no such method until it is rebuilt.
    const apply = () => viewRef.current?.setDimensions?.(on ? { unit: shownUnit, box: showBox, panels } : null);
    apply();
    const id = requestAnimationFrame(apply);
    return () => cancelAnimationFrame(id);
  }, [viewRef, on, shownUnit, showBox, panels]);

  if (!show) return null;
  const seg = (u: Unit) => `h-[calc(var(--tool)-0.5rem)] rounded-md px-2 text-[11px] leading-none font-medium transition-colors ${own === u ? "bg-black text-white" : "text-muted-foreground hover:text-foreground"}`;
  return (
    // Over a strip that is open in the same row.
    <div className={`relative flex items-center gap-1.5 ${on ? "z-30" : ""} ${atRight(corner) ? "" : "flex-row-reverse"}`}>
      {on ? (
        <div role="group" aria-label="What sizes to show" className="flex max-h-(--tool) items-center gap-2.5 rounded-(--tool-round) border bg-background/90 px-2.5 py-1 shadow-xs backdrop-blur">
          <label data-tip="Sizes of each part of the box" className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium">
            <input type="checkbox" className="size-3.5 cursor-pointer accent-foreground" checked={showBox} onChange={() => setShowBox((v) => !v)} /> Box
          </label>
          <label data-tip="Width and height of every panel" className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium">
            <input type="checkbox" className="size-3.5 cursor-pointer accent-foreground" checked={panels} onChange={() => setPanels((v) => !v)} /> Panels
          </label>
        </div>
      ) : null}
      {on && unit === undefined ? (
        <div role="group" aria-label="Unit of the sizes" className="flex max-h-(--tool) items-center gap-0.5 rounded-(--tool-round) border bg-background/90 p-0.5 shadow-xs backdrop-blur">
          <button type="button" aria-pressed={own === "mm"} className={seg("mm")} onClick={() => setOwn("mm")}>mm</button>
          <button type="button" aria-pressed={own === "in"} className={seg("in")} onClick={() => setOwn("in")}>in</button>
        </div>
      ) : null}
      <button
        type="button"
        aria-label={on ? "Hide the sizes" : "Show the sizes"}
        aria-pressed={on}
        data-tip={on ? "Hide sizes" : `Show the size of each part (${shownUnit})`}
        onClick={() => setOn((v) => !v)}
        className={toolButton(on)}
      >
        <Ruler className={toolIcon} aria-hidden />
      </button>
    </div>
  );
}
