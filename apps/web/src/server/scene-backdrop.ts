import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { db } from "./db";
import { DEFAULT_SCENE_BACKDROPS, parseSceneBackdrops, type SceneBackdrops } from "@/lib/scene-backdrop";

export const SCENE_BACKDROP_TAG = "scene-backdrop";
export const SCENE_BACKDROP_KEY = "scene-backdrop";

/**
 * The light and the dark background of the 3D views (Settings > 3D view). Part of every page, so it is cached: refreshed within a minute, or at
 * once when an admin saves. If the database cannot be read the default is used, so no page breaks.
 */
export async function getSceneBackdrops(): Promise<SceneBackdrops> {
  "use cache";
  cacheTag(SCENE_BACKDROP_TAG);
  cacheLife({ stale: 30, revalidate: 60, expire: 3600 });
  try {
    const row = await db.siteSetting.findUnique({ where: { key: SCENE_BACKDROP_KEY }, select: { value: true } });
    return row ? parseSceneBackdrops(row.value) : DEFAULT_SCENE_BACKDROPS;
  } catch {
    return DEFAULT_SCENE_BACKDROPS;
  }
}

/** Uncached read for the admin form (always the stored value). */
export async function readSceneBackdrops(): Promise<{ settings: SceneBackdrops; updatedAt: Date | null }> {
  const row = await db.siteSetting.findUnique({ where: { key: SCENE_BACKDROP_KEY }, select: { value: true, updatedAt: true } });
  return { settings: row ? parseSceneBackdrops(row.value) : DEFAULT_SCENE_BACKDROPS, updatedAt: row?.updatedAt ?? null };
}
