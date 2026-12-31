import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { placingStart, type DielineGeometry } from "@packaging/dieline-engine";

/** How long the box takes to fold when it is played, and its pieces to go together, ms. */
const PLAY_MS = 1800;
const PLACE_MS = 2400;

/** A fold amount as the slider shows it (0 to 100) when it starts at `from` instead of at the flat sheet, and back. */
export const foldPercent = (progress: number, from: number): number => Math.round(Math.min(1, Math.max(0, (progress - from) / (1 - from))) * 100);
export const foldAtPercent = (percent: number, from: number): number => from + (percent / 100) * (1 - from);

export interface FoldRange {
  /** The fold amount the box has now, 0 (flat) to 1 (closed). */
  progress: number;
  setProgress: (progress: number) => void;
  /** The same as the slider shows it. */
  percent: number;
  setPercent: (percent: number) => void;
  /** Where the pieces start to go together. Null = a box of one piece, or one whose pieces stay where they lie. */
  placing: number | null;
  /** Only that part of the fold is shown. */
  only: boolean;
  /** Show it from its start (or from `from`) to the closed box. */
  play: (from?: number) => void;
}

/**
 * The fold amount of a 3D view and the part of it the slider goes through: all of it, or with `placementOnly` just how the folded pieces go
 * together. `start` = the fold amount it opens with.
 */
export function useFoldRange(geo: DielineGeometry | null, placementOnly: boolean, start: number): FoldRange {
  const placing = useMemo(() => (geo ? placingStart(geo.foldTree) : null), [geo]);
  const only = placementOnly && placing !== null;
  const from = only ? placing : 0;
  const [chosen, setChosen] = useState(start);
  const progress = Math.max(chosen, from);
  const anim = useRef<number | null>(null);
  const stop = useCallback(() => {
    if (anim.current) cancelAnimationFrame(anim.current);
    anim.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const play = (at = from) => {
    stop();
    const begin = performance.now();
    const ms = at > 0 ? PLACE_MS : PLAY_MS;
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - begin) / ms));
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      setChosen(at + (1 - at) * e);
      anim.current = t < 1 ? requestAnimationFrame(step) : null;
    };
    anim.current = requestAnimationFrame(step);
  };
  const setProgress = (p: number) => {
    stop(); // the person takes over from the animation
    setChosen(p);
  };
  return { progress, setProgress, percent: foldPercent(progress, from), setPercent: (p) => setProgress(foldAtPercent(p, from)), placing, only, play };
}
