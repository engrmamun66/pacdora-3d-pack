"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ENGINE_VERSION, IMPORTED_GENERATOR_ID, MAX_WINDOWS, ParamValidationError, applyWindows, getPreset, type GeneratorDefinition, type WindowSpec } from "@packaging/dieline-engine";
import { newProjectDoc, parseProjectDoc, windowSchema, type WindowDoc } from "@packaging/schema";
import { db } from "@/server/db";
import { deleteOwnProject } from "@/server/projects";
import { claimNameAndSlug, isSlugClash, nameTaken } from "@/server/project-names";
import { getActionUser, requireUser } from "@/server/session";
import { SESSION_ENDED_MESSAGE } from "@/lib/session-ended";
import { resolveGenerator } from "@/server/imported-templates";
import { copyTemplateBackground } from "@/server/template-background";
import { storage } from "@/server/storage";
import { randomUUID } from "node:crypto";
import { readViewSettings } from "@/lib/view-settings";
import { readMaterial } from "@/components/dielines/units";
import { hasPattern } from "@/lib/paper-patterns";

export type DesignState = { ok: boolean; message: string | null; issues: { path: string; message: string }[] };

const MAX_PARAMS_JSON = 10_000;
const paramsSchema = z.record(z.string().max(60), z.union([z.number().finite(), z.string().max(100), z.boolean()]));
const nameSchema = z.string().trim().min(1, "Project name is required").max(120, "Name is too long");

function readParams(raw: FormDataEntryValue | null) {
  if (typeof raw !== "string" || raw.length > MAX_PARAMS_JSON) return null;
  try {
    const parsed = paramsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const MAX_WINDOWS_JSON = 20_000;

/** The windows sent with the form: `[]` when none, null when the field is not valid. Absent field = `undefined` (keep what the project has). */
function readWindows(formData: FormData): WindowDoc[] | null | undefined {
  if (!formData.has("windows")) return undefined;
  const raw = formData.get("windows");
  if (raw === "") return [];
  if (typeof raw !== "string" || raw.length > MAX_WINDOWS_JSON) return null;
  try {
    const parsed = z.array(windowSchema).max(MAX_WINDOWS).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The board picked on the dieline page and its paper pattern (field `pattern`, empty = not picked), as the part of the project's template
 * they are kept in; nothing when no board (or no known one) was sent.
 */
function sentMaterial(formData: FormData) {
  const material = readMaterial(String(formData.get("material") ?? ""));
  if (!material) return {};
  const pattern = String(formData.get("pattern") ?? "");
  return { material: hasPattern(material.typeId, pattern) ? { ...material, pattern } : material };
}

/** The windows must all fit on the dieline these params make (the engine decides); one that does not stops the save. */
function checkWindows(gen: GeneratorDefinition, params: Record<string, unknown>, windows: readonly WindowDoc[]): DesignState | null {
  if (windows.length === 0) return null;
  try {
    const r = applyWindows(gen.generate(params), windows as readonly WindowSpec[]);
    if (r.problems.length === 0) return null;
    return { ok: false, message: `A window does not fit: ${r.problems[0]!.message}`, issues: r.problems.map((p) => ({ path: `windows.${p.id}`, message: p.message })) };
  } catch {
    return { ok: false, message: "These parameters do not produce a valid dieline.", issues: [] };
  }
}

/** Validate params with the generator itself; returns issues instead of throwing. */
function validateWithEngine(gen: GeneratorDefinition, params: Record<string, unknown>): DesignState | null {
  try {
    gen.generate(params);
    return null;
  } catch (e) {
    if (e instanceof ParamValidationError) return { ok: false, message: "Please fix the highlighted values.", issues: [...e.issues] };
    return { ok: false, message: "These parameters do not produce a valid dieline.", issues: [] };
  }
}

/** Shared by both create actions: validate everything, insert, return the new id (or a form state). */
async function insertProject(formData: FormData): Promise<{ id: string } | DesignState> {
  const user = await getActionUser();
  if (!user) return { ok: false, message: SESSION_ENDED_MESSAGE, issues: [] };
  const presetId = String(formData.get("presetId") ?? "");
  const builtin = getPreset(presetId);
  // The template must exist and be published to start a new project from it. A built-in one that was deleted stays deleted.
  const row = await db.template.findFirst({ where: { id: presetId, source: builtin ? "builtin" : "svg", published: true }, select: { id: true } });
  if (!row) return { ok: false, message: "Unknown template.", issues: [] };
  const generator = await resolveGenerator(builtin ? builtin.generatorId : IMPORTED_GENERATOR_ID, presetId);
  if (!generator) return { ok: false, message: "This template is not available.", issues: [] };
  const name = nameSchema.safeParse(formData.get("name"));
  if (!name.success) return { ok: false, message: name.error.issues[0]!.message, issues: [] };
  const params = readParams(formData.get("params"));
  if (!params) return { ok: false, message: "Invalid parameters.", issues: [] };

  const invalid = validateWithEngine(generator, params);
  if (invalid) return invalid;
  const windows = readWindows(formData);
  if (windows === null) return { ok: false, message: "Invalid windows.", issues: [] };
  const badWindows = checkWindows(generator, params, windows ?? []);
  if (badWindows) return badWindows;

  // The name and slug the project is kept under (unique among this Client's projects). "strict" = the Client typed them in the save box.
  const slugText = formData.has("slug") ? String(formData.get("slug") ?? "").trim() : null;
  const claimed = await claimNameAndSlug(user.id, name.data, slugText, formData.get("strict") === "1");
  if ("error" in claimed) return { ok: false, message: claimed.error, issues: [] };

  const baseDoc = newProjectDoc({
    name: claimed.name,
    presetId,
    generatorId: generator.id,
    generatorSchemaVersion: generator.schemaVersion,
    engineVersion: ENGINE_VERSION,
    params,
    ...sentMaterial(formData),
  });
  // The editor's 3D view starts at the fold amount the admin saved in "Starting 3D view" (the camera comes from the template itself).
  const startView = readViewSettings((await db.template.findUnique({ where: { id: presetId }, select: { viewSettings: true } }))?.viewSettings ?? null);
  const withView = startView ? { ...baseDoc, threeD: { ...baseDoc.threeD, foldProgress: startView.progress } } : baseDoc;
  const doc = windows && windows.length > 0 ? { ...withView, windows } : withView;
  let project: { id: string };
  try {
    project = await db.project.create({
      data: { userId: user.id, name: claimed.name, slug: claimed.slug, templateId: presetId, projectData: doc },
      select: { id: true },
    });
  } catch (e) {
    if (isSlugClash(e)) return { ok: false, message: "Another save took that name a moment ago. Please try again.", issues: [] };
    throw e;
  }
  // A template's box background (set by an admin) becomes the project's starting background.
  const bg = await copyTemplateBackground(presetId, user.id, project.id);
  if (bg) {
    await db.project.update({ where: { id: project.id }, data: { projectData: parseProjectDoc({ ...doc, artwork: { objects: [], background: bg } }) } });
  }
  revalidatePath("/projects");
  return { id: project.id };
}

/** Create a project from a catalogue preset, then open it. */
export async function createProject(_prev: DesignState, formData: FormData): Promise<DesignState> {
  const r = await insertProject(formData);
  // "Design online" creates the project and goes straight to the artwork editor.
  if ("id" in r) redirect(formData.get("next") === "editor" ? `/editor/${r.id}` : `/projects/${r.id}`);
  return r;
}

/** Create a project and return its id without redirecting (the workspace saves before a download). */
export async function createProjectDraft(formData: FormData): Promise<DesignState & { id: string | null }> {
  const r = await insertProject(formData);
  return "id" in r ? { ok: true, message: "Saved.", issues: [], id: r.id } : { ...r, id: null };
}

/** Save new parameters (and name) for an existing project the user owns. */
export async function updateProject(_prev: DesignState, formData: FormData): Promise<DesignState> {
  const user = await getActionUser();
  if (!user) return { ok: false, message: SESSION_ENDED_MESSAGE, issues: [] };
  const id = String(formData.get("projectId") ?? "");
  const row = await db.project.findFirst({ where: { id, userId: user.id } });
  if (!row) return { ok: false, message: "Project not found.", issues: [] };
  const name = nameSchema.safeParse(formData.get("name"));
  if (!name.success) return { ok: false, message: name.error.issues[0]!.message, issues: [] };
  if (name.data.toLowerCase() !== row.name.toLowerCase() && (await nameTaken(user.id, name.data, row.id))) {
    return { ok: false, message: `You already have a project named "${name.data}". Choose another name.`, issues: [] };
  }
  const params = readParams(formData.get("params"));
  if (!params) return { ok: false, message: "Invalid parameters.", issues: [] };

  let doc;
  try {
    doc = parseProjectDoc(row.projectData);
  } catch {
    return { ok: false, message: "This project file could not be read.", issues: [] };
  }
  const generator = await resolveGenerator(doc.template.generatorId, doc.template.presetId);
  if (!generator) return { ok: false, message: "This project's template is no longer available.", issues: [] };
  const invalid = validateWithEngine(generator, params);
  if (invalid) return invalid;
  const sent = readWindows(formData);
  if (sent === null) return { ok: false, message: "Invalid windows.", issues: [] };
  const windows = sent ?? doc.windows ?? [];
  const badWindows = checkWindows(generator, params, windows);
  if (badWindows) return badWindows;

  const next = parseProjectDoc({
    ...doc,
    meta: { ...doc.meta, name: name.data, engineVersion: ENGINE_VERSION },
    template: { ...doc.template, params, ...sentMaterial(formData) },
    ...(sent !== undefined ? { windows } : {}),
  });
  await db.project.update({ where: { id: row.id }, data: { name: name.data, projectData: next } });
  revalidatePath("/projects");
  revalidatePath(`/projects/${row.id}`);
  return { ok: true, message: "Saved.", issues: [] };
}

/**
 * Give a project of the user another name (the menu of the online design page). Only the name column is written, never the
 * project file, so an artwork save on its way at the same moment loses nothing.
 */
export async function renameProject(projectId: unknown, name: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  const user = await getActionUser();
  if (!user) return { ok: false, message: SESSION_ENDED_MESSAGE };
  const parsed = nameSchema.safeParse(name);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  if (typeof projectId !== "string" || projectId.length > 40) return { ok: false, message: "Project not found." };
  if (await nameTaken(user.id, parsed.data, projectId)) return { ok: false, message: `You already have a project named "${parsed.data}". Choose another name.` };
  const { count } = await db.project.updateMany({ where: { id: projectId, userId: user.id }, data: { name: parsed.data } });
  // No revalidatePath: it would refresh the editor's props mid-session. Project pages read live data.
  return count > 0 ? { ok: true } : { ok: false, message: "Project not found." };
}

/**
 * The category (at most one) and tags the customer picked in "Save as". Only the customer's own are accepted;
 * anything else is ignored. Does nothing when the dialog sent no choice (`organized` missing).
 */
async function applyOrganize(projectId: string, formData: FormData): Promise<void> {
  if (formData.get("organized") !== "1") return;
  const user = await requireUser();
  const categoryId = String(formData.get("categoryId") ?? "");
  const category = categoryId ? await db.userCategory.findFirst({ where: { id: categoryId, userId: user.id }, select: { id: true } }) : null;
  const wanted = formData.getAll("tagId").map(String).slice(0, 50);
  const tags = wanted.length > 0 ? await db.userTag.findMany({ where: { id: { in: wanted }, userId: user.id }, select: { id: true } }) : [];
  await db.project.update({ where: { id: projectId }, data: { categoryId: category?.id ?? null } });
  await db.projectTag.deleteMany({ where: { projectId } });
  if (tags.length > 0) await db.projectTag.createMany({ data: tags.map((t) => ({ projectId, tagId: t.id })) });
}

/**
 * "Save as": keep the current values as a new project with its own name, and leave the original as it is.
 * With a `projectId` the new project is a copy of that project (artwork, 3D settings, uploaded images) with
 * the new values (without `params`, from the online design page, its own); without one (a template page, nothing saved yet)
 * it is a fresh project from `presetId`.
 */
export async function saveProjectAs(formData: FormData): Promise<DesignState & { id: string | null }> {
  const fail = (r: DesignState) => ({ ...r, id: null });
  const projectId = String(formData.get("projectId") ?? "");
  if (!projectId) {
    const r = await insertProject(formData);
    if (!("id" in r)) return fail(r);
    await applyOrganize(r.id, formData);
    return { ok: true, message: "Saved.", issues: [], id: r.id };
  }
  const user = await getActionUser();
  if (!user) return fail({ ok: false, message: SESSION_ENDED_MESSAGE, issues: [] });
  const row = await db.project.findFirst({ where: { id: projectId, userId: user.id } });
  if (!row) return fail({ ok: false, message: "Project not found.", issues: [] });
  const name = nameSchema.safeParse(formData.get("name"));
  if (!name.success) return fail({ ok: false, message: name.error.issues[0]!.message, issues: [] });
  let doc;
  try {
    doc = parseProjectDoc(row.projectData);
  } catch {
    return fail({ ok: false, message: "This project file could not be read.", issues: [] });
  }
  const params = formData.has("params") ? readParams(formData.get("params")) : doc.template.params;
  if (!params) return fail({ ok: false, message: "Invalid parameters.", issues: [] });
  const generator = await resolveGenerator(doc.template.generatorId, doc.template.presetId);
  if (!generator) return fail({ ok: false, message: "This project's template is no longer available.", issues: [] });
  const invalid = validateWithEngine(generator, params);
  if (invalid) return fail(invalid);
  const sent = readWindows(formData);
  if (sent === null) return fail({ ok: false, message: "Invalid windows.", issues: [] });
  const windows = sent ?? doc.windows ?? [];
  const badWindows = checkWindows(generator, params, windows);
  if (badWindows) return fail(badWindows);

  // "Save as" is asked for a name of its own, so a taken name or slug is an error, not a number added behind its back.
  const claimed = await claimNameAndSlug(user.id, name.data, formData.has("slug") ? String(formData.get("slug") ?? "").trim() : null, true);
  if ("error" in claimed) return fail({ ok: false, message: claimed.error, issues: [] });
  const next = parseProjectDoc({ ...doc, meta: { ...doc.meta, name: claimed.name, engineVersion: ENGINE_VERSION }, template: { ...doc.template, params, ...sentMaterial(formData) }, ...(sent !== undefined ? { windows } : {}) });
  let copy: { id: string };
  try {
    copy = await db.project.create({
      data: { userId: user.id, name: claimed.name, slug: claimed.slug, templateId: row.templateId, projectData: next, categoryId: row.categoryId },
      select: { id: true },
    });
  } catch (e) {
    if (isSlugClash(e)) return fail({ ok: false, message: "Another save took that name a moment ago. Please try again.", issues: [] });
    throw e;
  }
  // The copy gets its own uploaded images (best effort: if one cannot be copied the copy keeps pointing at the original).
  let json = JSON.stringify(next);
  const assets = await db.asset.findMany({ where: { projectId: row.id, userId: user.id } });
  for (const a of assets) {
    try {
      const bytes = await storage.get(a.storageKey);
      if (!bytes) continue;
      const storageKey = `${user.id}/${randomUUID()}.${a.storageKey.endsWith(".png") ? "png" : "jpg"}`;
      await storage.put(storageKey, bytes);
      const made = await db.asset.create({ data: { userId: user.id, projectId: copy.id, fileName: a.fileName, fileType: a.fileType, sizeBytes: a.sizeBytes, storageKey }, select: { id: true } });
      json = json.split(a.id).join(made.id);
    } catch {
      /* keep the original image */
    }
  }
  if (assets.length > 0) await db.project.update({ where: { id: copy.id }, data: { projectData: parseProjectDoc(JSON.parse(json)) } });
  if (formData.get("organized") === "1") await applyOrganize(copy.id, formData);
  else {
    const tags = await db.projectTag.findMany({ where: { projectId: row.id }, select: { tagId: true } });
    if (tags.length > 0) await db.projectTag.createMany({ data: tags.map((t) => ({ projectId: copy.id, tagId: t.tagId })) });
  }
  revalidatePath("/projects");
  return { ok: true, message: "Saved as a new template.", issues: [], id: copy.id };
}

/** Delete a project the user owns. */
export async function deleteProject(formData: FormData): Promise<void> {
  const user = await getActionUser();
  if (!user) return; // signed out: the page's sign-in box opens; nothing is deleted
  const id = String(formData.get("projectId") ?? "");
  await deleteOwnProject(user.id, id);
  revalidatePath("/projects");
  redirect("/my-dashboard?tab=templates");
}

export interface SavedOfTemplate {
  id: string;
  name: string;
  slug: string;
  updatedAt: string;
}

/**
 * The signed-in Client's projects made from this template (newest first), for the box that opens on Save when there are
 * some already. A visitor who is not signed in gets none.
 */
export async function listProjectsOfTemplate(templateId: unknown): Promise<SavedOfTemplate[]> {
  const { getSession } = await import("@/server/session");
  const session = await getSession();
  if (!session || typeof templateId !== "string" || templateId.length === 0 || templateId.length > 80) return [];
  const rows = await db.project.findMany({ where: { userId: session.user.id, templateId }, orderBy: { updatedAt: "desc" }, take: 50, select: { id: true, name: true, slug: true, updatedAt: true } });
  return rows.map((r) => ({ id: r.id, name: r.name, slug: r.slug, updatedAt: r.updatedAt.toISOString() }));
}
