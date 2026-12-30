import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { db } from "./db";
import { DEFAULT_SCENE_BACKDROP, parseSceneBackdrop, type SceneBackdrop } from "@/lib/scene-backdrop";

export const SCENE_BACKDROP_TAG = "scene-backdrop";
export const SCENE_BACKDROP_KEY = "scene-backdrop";

/**
 * The backdrop of the 3D views (Settings > 3D view). Part of every page, so it is cached: refreshed within a minute, or at
 * once when an admin saves. If the database cannot be read the default is used, so no page breaks.
 */
export async function getSceneBackdrop(): Promise<SceneBackdrop> {
  "use cache";
  cacheTag(SCENE_BACKDROP_TAG);
  cacheLife({ stale: 30, revalidate: 60, expire: 3600 });
  try {
    const row = await db.siteSetting.findUnique({ where: { key: SCENE_BACKDROP_KEY }, select: { value: true } });
    return row ? parseSceneBackdrop(row.value) : DEFAULT_SCENE_BACKDROP;
  } catch {
    return DEFAULT_SCENE_BACKDROP;
  }
}

/** Uncached read for the admin form (always the stored value). */
export async function readSceneBackdrop(): Promise<{ settings: SceneBackdrop; updatedAt: Date | null }> {
  const row = await db.siteSetting.findUnique({ where: { key: SCENE_BACKDROP_KEY }, select: { value: true, updatedAt: true } });
  return { settings: row ? parseSceneBackdrop(row.value) : DEFAULT_SCENE_BACKDROP, updatedAt: row?.updatedAt ?? null };
}
