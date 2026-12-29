import "server-only";
import { db } from "./db";
import { storage } from "./storage";
import { parseProjectDoc, type ProjectDoc } from "@packaging/schema";

/** Projects of one user, newest first. Always scoped by userId. */
export async function listProjects(userId: string) {
  const rows = await db.project.findMany({
    where: { userId, layoutDesign: null }, // a layout design (made by the admin for the icons) is not one of their projects
    orderBy: { updatedAt: "desc" },
    select: { id: true, name: true, templateId: true, projectData: true, updatedAt: true, template: { select: { name: true, source: true, thumbnail: true } } },
    take: 200,
  });
  return rows.map((r) => ({ ...r, doc: safeDoc(r.projectData) }));
}

/** One project if it belongs to the user, otherwise null (never leaks other users' data). */
export async function getProject(userId: string, id: string) {
  const row = await db.project.findFirst({ where: { id, userId }, include: { template: { select: { viewSettings: true } } } });
  if (!row) return null;
  return { ...row, doc: safeDoc(row.projectData) };
}

/**
 * Delete a project of this user for good: its design, 3D pictures (the files too), share links and tags. Order lines keep
 * their text, and the user's uploads stay in their library. False when it is not theirs or already gone.
 */
export async function deleteOwnProject(userId: string, id: string): Promise<boolean> {
  const pictures = await db.projectCapture.findMany({ where: { projectId: id, project: { userId } }, select: { storageKey: true } });
  const { count } = await db.project.deleteMany({ where: { id, userId } });
  if (count === 0) return false;
  for (const p of pictures) await storage.delete(p.storageKey).catch(() => undefined);
  return true;
}

/** What "Save as" offers: the customer's own categories and tags, and (for a saved project) the ones it has now. */
export interface SaveAsOptions {
  categories: { id: string; name: string }[];
  tags: { id: string; name: string }[];
  /** Preselected: the open project's category / tags (empty for a template page). */
  categoryId: string | null;
  tagIds: string[];
}

export async function getSaveAsOptions(userId: string, projectId?: string): Promise<SaveAsOptions> {
  const [categories, tags, project] = await Promise.all([
    db.userCategory.findMany({ where: { userId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.userTag.findMany({ where: { userId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    projectId ? db.project.findFirst({ where: { id: projectId, userId }, select: { categoryId: true, tags: { select: { tagId: true } } } }) : null,
  ]);
  return { categories, tags, categoryId: project?.categoryId ?? null, tagIds: project?.tags.map((t) => t.tagId) ?? [] };
}

function safeDoc(data: unknown): ProjectDoc | null {
  try {
    return parseProjectDoc(data);
  } catch {
    return null;
  }
}
