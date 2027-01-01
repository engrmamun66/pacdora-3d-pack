import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { db } from "./db";
import { parseSceneTools, USUAL_SCENE_TOOLS, type SceneAudience, type SceneToolsByAudience } from "@/lib/scene-tools";
import { getSuperAdmin } from "./admin";
import { getSession } from "./session";

export const SCENE_TOOLS_TAG = "scene-tools";
export const SCENE_TOOLS_KEY = "scene-tools";

/**
 * The tools and the shadow of the 3D views (Settings > 3D view > Shadow & tools). Part of every page, so it is cached: refreshed within a
 * minute, or at once when an admin saves. If the database cannot be read the usual ones are used, so no page breaks.
 */
export async function getSceneTools(): Promise<SceneToolsByAudience> {
  "use cache";
  cacheTag(SCENE_TOOLS_TAG);
  cacheLife({ stale: 30, revalidate: 60, expire: 3600 });
  try {
    const row = await db.siteSetting.findUnique({ where: { key: SCENE_TOOLS_KEY }, select: { value: true } });
    return row ? parseSceneTools(row.value) : USUAL_SCENE_TOOLS;
  } catch {
    return USUAL_SCENE_TOOLS;
  }
}

/** Uncached read for the admin form (always the stored value). */
export async function readSceneTools(): Promise<{ settings: SceneToolsByAudience; updatedAt: Date | null }> {
  const row = await db.siteSetting.findUnique({ where: { key: SCENE_TOOLS_KEY }, select: { value: true, updatedAt: true } });
  return { settings: row ? parseSceneTools(row.value) : USUAL_SCENE_TOOLS, updatedAt: row?.updatedAt ?? null };
}

/** Whose 3D tools the person at this page gets, on the pages that super admins, Clients and visitors share. */
export async function sceneAudience(): Promise<SceneAudience> {
  if (!(await getSession())) return "user";
  return (await getSuperAdmin()) ? "admin" : "client";
}
