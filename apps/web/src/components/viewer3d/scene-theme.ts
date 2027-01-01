"use client";

import { useSyncExternalStore } from "react";
import { SCENE_THEMES, type SceneTheme } from "@/lib/scene-backdrop";
import { usePreviewPicks, useSceneToolSettings } from "./scene-tools-provider";

/**
 * Light or dark background behind the box: the visitor's own choice (the sun / moon button, scene-theme-toggle.tsx), the same in every 3D
 * view and remembered in this browser; until they choose it is the one of the admin (Settings > 3D view > Shadow & tools). The colours of the
 * two are the admin's as well (lib/scene-backdrop.ts).
 */

const KEY = "scene-theme";
const listeners = new Set<() => void>();
/** Used when the browser keeps nothing (private window, storage blocked): the choice then lasts until the page is left. */
let unsaved: SceneTheme | null = null;

function chosen(): SceneTheme | null {
  try {
    const v = localStorage.getItem(KEY);
    const known = SCENE_THEMES.find((t) => t === v);
    if (known) return known;
  } catch {
    // storage blocked
  }
  return unsaved;
}

function choose(theme: SceneTheme): void {
  unsaved = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // storage blocked: `unsaved` holds it
  }
  listeners.forEach((l) => l());
}

/** Be told when the choice changes, here or in another tab. Returns the way to stop. */
function onChoice(cb: () => void): () => void {
  const other = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) cb();
  };
  listeners.add(cb);
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", other);
  };
}

/** The theme to show, and the way to choose the other one. Without the button nobody could leave an earlier choice, so it does not count then. */
export function useSceneThemeChoice(): [SceneTheme, (theme: SceneTheme) => void] {
  const own = useSyncExternalStore(onChoice, chosen, () => null);
  const { show, on } = useSceneToolSettings().tools.theme;
  const preview = usePreviewPicks();
  const picked = preview ? preview.theme : own;
  return [(show ? picked : null) ?? (on ? "dark" : "light"), preview ? (theme) => preview.pick({ theme }) : choose];
}

export const useSceneTheme = (): SceneTheme => useSceneThemeChoice()[0];
