import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { placingStart, type DielineGeometry } from "@packaging/dieline-engine";
import { MIN_PLAY_MS, playMs, playPace } from "./play-time";

/** One step (percent) of every slider that folds a box: small enough to stop a panel exactly where it is wanted. */
export const FOLD_STEP = 0.25;
/** A fold amount as the slider shows it (0 to 100, in its steps) when it starts at `from` instead of at the flat sheet, and back. */
export const foldPercent = (progress: number, from = 0): number => Math.round((Math.min(1, Math.max(0, (progress - from) / (1 - from))) * 100) / FOLD_STEP) * FOLD_STEP;
export const foldAtPercent = (percent: number, from: number): number => from + (percent / 100) * (1 - from);

/** Whether the box is at this stop, as near as the slider can come to it. */
export const isAtFold = (progress: number, stop: number): boolean => Math.abs(progress - stop) <= FOLD_STEP / 200 + 1e-9;

export interface FoldRange {
  /** The fold amount the box has now, 0 (flat) to 1 (closed). */
  progress: number;
  setProgress: (progress: number) => void;
  /** The same as the slider shows it. */
  percent: number;
  /** That number to read: whole while the fold plays, or it would flicker. */
  label: string;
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
  const [playing, setPlaying] = useState(false);
  const stop = useCallback(() => {
    if (anim.current) cancelAnimationFrame(anim.current);
    anim.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const play = (at = from) => {
    stop();
    const begin = performance.now();
    const ms = geo ? playMs(geo.foldTree, at) : MIN_PLAY_MS;
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - begin) / ms));
      setChosen(at + (1 - at) * playPace(t));
      anim.current = t < 1 ? requestAnimationFrame(step) : null;
      if (t >= 1) setPlaying(false);
    };
    setPlaying(true);
    anim.current = requestAnimationFrame(step);
  };
  const setProgress = (p: number) => {
    stop(); // the person takes over from the animation
    setPlaying(false);
    setChosen(p);
  };
  const percent = foldPercent(progress, from);
  return { progress, setProgress, percent, label: `${playing ? Math.round(percent) : percent}%`, setPercent: (p) => setProgress(foldAtPercent(p, from)), placing, only, play };
}
