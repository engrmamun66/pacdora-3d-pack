"use server";

import { z } from "zod";
import { MAX_ARTWORK_JSON_BYTES, artworkSchema, backgroundsOf, parseProjectDoc, projectDocV1, type ProjectDoc } from "@packaging/schema";
import { db } from "@/server/db";
import { LIMITS, takeToken } from "@/server/limits";
import { getActionUser } from "@/server/session";
import { SESSION_ENDED_MESSAGE } from "@/lib/session-ended";
import { toggleHiddenLayouts } from "@/lib/scene-layout";

export type SaveResult = { ok: true; savedAt: string } | { ok: false; message: string };

/** Replace the artwork of a project the user owns. Fully re-validated on the server. */
export async function saveArtwork(projectId: string, artwork: unknown): Promise<SaveResult> {
  const user = await getActionUser();
  if (!user) return { ok: false, message: SESSION_ENDED_MESSAGE };
  if (typeof projectId !== "string" || projectId.length > 40) return { ok: false, message: "Invalid project." };
  if (!(await takeToken(user.id, "saveArtwork", LIMITS.saveArtwork.max, LIMITS.saveArtwork.windowSec))) {
    return { ok: false, message: "Saving too fast. Your changes are kept; they will be saved in a moment." };
  }
  let size: number;
  try {
    size = new TextEncoder().encode(JSON.stringify(artwork)).length;
  } catch {
    return { ok: false, message: "Artwork is not valid JSON." };
  }
  if (size > MAX_ARTWORK_JSON_BYTES) return { ok: false, message: "Artwork is too large (over 1 MB of data)." };
  const parsed = artworkSchema.safeParse(artwork);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return { ok: false, message: `Invalid artwork: ${i?.path.join(".")} ${i?.message}` };
  }

  // Every referenced image must belong to this user.
  const assetIds = [
    ...new Set([...parsed.data.objects.flatMap((o) => (o.type === "image" ? [o.assetId] : [])), ...backgroundsOf(parsed.data).map((b) => b.assetId)]),
  ];
  if (assetIds.length) {
    const owned = await db.asset.count({ where: { id: { in: assetIds }, userId: user.id } });
    if (owned !== assetIds.length) return { ok: false, message: "Artwork references an image you do not own." };
  }

  const row = await db.project.findFirst({ where: { id: projectId, userId: user.id } });
  if (!row) return { ok: false, message: "Project not found." };
  let next;
  try {
    next = parseProjectDoc({ ...parseProjectDoc(row.projectData), artwork: parsed.data });
  } catch {
    return { ok: false, message: "This project file could not be read." };
  }
  // No revalidatePath: it would refresh the editor's props mid-session. Project pages read live data.
  const saved = await db.project.update({ where: { id: row.id }, data: { projectData: next }, select: { updatedAt: true } });
  return { ok: true, savedAt: saved.updatedAt.toISOString() };
}

const threeDSchema = projectDocV1.shape.threeD;

/** Save 3D preview settings (fold, board and inside colours) of a project the user owns. */
export async function saveThreeD(projectId: string, settings: unknown): Promise<SaveResult> {
  const user = await getActionUser();
  if (!user) return { ok: false, message: SESSION_ENDED_MESSAGE };
  const parsed = threeDSchema.safeParse(settings);
  if (!parsed.success || typeof projectId !== "string" || projectId.length > 40) return { ok: false, message: "Invalid 3D settings." };
  if (!(await takeToken(user.id, "saveThreeD", LIMITS.saveThreeD.max, LIMITS.saveThreeD.windowSec))) return { ok: false, message: "Saving too fast. Please wait a moment." };
  const row = await db.project.findFirst({ where: { id: projectId, userId: user.id } });
  if (!row) return { ok: false, message: "Project not found." };
  let data;
  try {
    data = parseProjectDoc({ ...parseProjectDoc(row.projectData), threeD: parsed.data });
  } catch {
    return { ok: false, message: "This project file could not be read." };
  }
  const saved = await db.project.update({ where: { id: row.id }, data: { projectData: data }, select: { updatedAt: true } });
  return { ok: true, savedAt: saved.updatedAt.toISOString() };
}

const layoutIdsSchema = z.array(z.string().min(1).max(40)).min(1).max(100);

/** Change the layout choices of a project the user owns. `known`: the ids of every layout there is. */
async function changeLayouts(projectId: string, ids: string[], change: (doc: ProjectDoc, known: string[]) => Partial<ProjectDoc>): Promise<SaveResult> {
  const user = await getActionUser();
  if (!user) return { ok: false, message: SESSION_ENDED_MESSAGE };
  if (typeof projectId !== "string" || projectId.length > 40) return { ok: false, message: "Invalid project." };
  if (!(await takeToken(user.id, "saveLayouts", LIMITS.saveLayouts.max, LIMITS.saveLayouts.windowSec))) return { ok: false, message: "Saving too fast. Please wait a moment." };
  const [row, layouts] = await Promise.all([db.project.findFirst({ where: { id: projectId, userId: user.id } }), db.templateLayout.findMany({ select: { id: true } })]);
  if (!row) return { ok: false, message: "Project not found." };
  const known = layouts.map((l) => l.id);
  if (!ids.some((id) => known.includes(id))) return { ok: false, message: "This layout is no longer available." };
  let data;
  try {
    const doc = parseProjectDoc(row.projectData);
    data = parseProjectDoc({ ...doc, ...change(doc, known) });
  } catch {
    return { ok: false, message: "This project file could not be read." };
  }
  const saved = await db.project.update({ where: { id: row.id }, data: { projectData: data }, select: { updatedAt: true } });
  return { ok: true, savedAt: saved.updatedAt.toISOString() };
}

/** Show or hide template layouts (the Sample tabs) on the shared page of a project the user owns. */
export async function setLayoutsShown(projectId: string, layoutIds: string[], shown: boolean): Promise<SaveResult> {
  const ids = layoutIdsSchema.safeParse(layoutIds);
  if (!ids.success || typeof shown !== "boolean") return { ok: false, message: "Invalid layout." };
  return changeLayouts(projectId, ids.data, (doc, known) => ({ hiddenLayouts: toggleHiddenLayouts(doc.hiddenLayouts ?? [], ids.data, shown, known) }));
}

/** Choose the layout that is selected when a customer opens the shared page. A hidden one is shown again with it. */
export async function setFirstLayout(projectId: string, layoutId: string): Promise<SaveResult> {
  const ids = layoutIdsSchema.safeParse([layoutId]);
  if (!ids.success) return { ok: false, message: "Invalid layout." };
  return changeLayouts(projectId, ids.data, (doc, known) => ({ firstLayout: layoutId, hiddenLayouts: toggleHiddenLayouts(doc.hiddenLayouts ?? [], ids.data, true, known) }));
}
