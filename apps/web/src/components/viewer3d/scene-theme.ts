"use client";

import { useSyncExternalStore } from "react";
import type { SceneTheme } from "@/lib/scene-backdrop";

/**
 * Light or dark background behind the box: the visitor's own choice (the sun / moon button above the ruler), the same in every 3D
 * view and remembered in this browser. The colours of the two are the admin's (Settings > 3D view, lib/scene-backdrop.ts).
 */

const KEY = "scene-theme";
const listeners = new Set<() => void>();
/** Used when the browser keeps nothing (private window, storage blocked): the choice then lasts until the page is left. */
let unsaved: SceneTheme = "light";

export function sceneTheme(): SceneTheme {
  try {
    const v = localStorage.getItem(KEY);
    if (v !== null) return v === "dark" ? "dark" : "light";
  } catch {
    // storage blocked
  }
  return unsaved;
}

export function setSceneTheme(theme: SceneTheme): void {
  unsaved = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // storage blocked: `unsaved` holds it
  }
  listeners.forEach((l) => l());
}

/** Be told when the choice changes, here or in another tab. Returns the way to stop. */
export function onSceneTheme(cb: () => void): () => void {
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

const onServer = (): SceneTheme => "light";

export const useSceneTheme = (): SceneTheme => useSyncExternalStore(onSceneTheme, sceneTheme, onServer);
