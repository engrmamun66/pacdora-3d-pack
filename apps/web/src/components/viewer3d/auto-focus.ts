"use client";

import { useSyncExternalStore } from "react";
import { usePreviewPicks, useSceneToolSettings } from "./scene-tools-provider";

/**
 * Whether the camera keeps what is shown in the middle of the picture while the box folds: the auto focus button of the 3D views, one choice
 * for all of them. Until it is pressed it is as the admin set it (Settings > 3D view > Shadow & tools); it is not remembered.
 */
let chosen: boolean | null = null;
const listeners = new Set<() => void>();

function choose(next: boolean): void {
  chosen = next;
  listeners.forEach((l) => l());
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

export function useAutoFocusChoice(): [boolean, (on: boolean) => void] {
  const own = useSyncExternalStore(subscribe, () => chosen, () => null);
  const { on } = useSceneToolSettings().tools.focus;
  const preview = usePreviewPicks();
  return [(preview ? preview.focus : own) ?? on, preview ? (focus) => preview.pick({ focus }) : choose];
}

export const useAutoFocus = (): boolean => useAutoFocusChoice()[0];
