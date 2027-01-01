"use client";

import { useSyncExternalStore } from "react";
import type { ProjectMaterial } from "./material-choice";

/**
 * The material of a project can be changed on the dieline page and on the online design page, and either can still be there when the
 * other saves: Next keeps a page that was left, and "Design Online" can open in a new tab. A page that went on with what it was opened
 * with would put the old material back with its next save, so each one tells the other here what it has saved.
 */
const known = new Map<string, ProjectMaterial>();
const listeners = new Set<() => void>();
const keep = (projectId: string, m: ProjectMaterial) => {
  known.set(projectId, m);
  listeners.forEach((f) => f());
};

const tabs = typeof window === "undefined" || typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("project-material");
if (tabs) tabs.onmessage = (e: MessageEvent<{ projectId: string; material: ProjectMaterial }>) => keep(e.data.projectId, e.data.material);

/** This material was saved with the project. */
export function tellProjectMaterial(projectId: string, material: ProjectMaterial) {
  keep(projectId, material);
  tabs?.postMessage({ projectId, material });
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

/** The material that was saved last since this site was opened; null = none was, so what the page was opened with holds. */
export const useSavedMaterial = (projectId: string | null): ProjectMaterial | null =>
  useSyncExternalStore(subscribe, () => (projectId ? (known.get(projectId) ?? null) : null), () => null);
