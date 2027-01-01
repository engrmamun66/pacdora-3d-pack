"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath, updateTag } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { createImportedGenerator, getGenerator, getPreset, type FlatDieline, type WindowSpec } from "@packaging/dieline-engine";
import { SvgImportError, importSvg, toFlatDieline, type ImportedDieline } from "@packaging/svg-import";
import { buildStoredGeometry, piecesSchema, type StoredGeometry } from "@/lib/template-geometry";
import { MAX_SVG_CHARS } from "@/lib/template-import";
import { viewAfterTurnChange } from "@/lib/front-view";
import { isHttpUrl } from "@/lib/http-url";
import { placedSheet } from "@/lib/piece-drag";
import { productImageFiles } from "@/lib/product-images";
import { isValidSlug } from "@/lib/slug";
import { templateWindowsSchema } from "@/lib/template-windows";
import { windowsProblem } from "@/lib/template-windows-check";
import { importedStartParams } from "@/server/imported-templates";
import { TEMPLATE_STATUS_VALUES, isPublicStatus, isTemplateStatus, templateStatusLabel } from "@/lib/template-status";
import { db } from "@/server/db";
import { readViewSettings } from "@/lib/view-settings";
import { requireSuperAdmin } from "@/server/admin";
import { storage } from "@/server/storage";
import { TEMPLATES_TAG } from "@/server/templates-public";
import type { ActionResult } from "./template-category-actions";

function refresh(...slugs: string[]) {
  revalidatePath("/doraadmin/templates");
  revalidatePath("/doraadmin/template-categories");
  revalidatePath("/templates");
  updateTag(TEMPLATES_TAG);
  for (const slug of slugs) revalidatePath(`/template/dieline/${slug}`);
}

const slugParam = z.string().min(2).max(80);

/** What this site already has of the templates in an export file: last updated time and how many client projects use each. */
export async function lookupTemplates(ids: string[]): Promise<{ id: string; updatedAt: string; projects: number }[]> {
  await requireSuperAdmin();
  const p = z.array(slugParam).max(20_000).safeParse(ids);
  if (!p.success) throw new Error("Invalid request.");
  const rows = await db.template.findMany({ where: { id: { in: p.data } }, select: { id: true, updatedAt: true, _count: { select: { projects: true } } } });
  return rows.map((r) => ({ id: r.id, updatedAt: r.updatedAt.toISOString(), projects: r._count.projects }));
}

/** Move a template to another status. Every status but Draft and Hide shows it on the public site (`published` follows). */
export async function setTemplateStatus(slug: string, status: string): Promise<ActionResult> {
  await requireSuperAdmin();
  const s = slugParam.safeParse(slug);
  if (!s.success || !isTemplateStatus(status)) return { ok: false, message: "Invalid request." };
  const r = await db.template.updateMany({ where: { id: s.data }, data: { status, published: isPublicStatus(status) } });
  if (r.count === 0) return { ok: false, message: "Template not found." };
  refresh(s.data);
  return { ok: true, message: `Status set to ${templateStatusLabel(status)}. Clients ${isPublicStatus(status) ? "see it on the site" : "do not see it"}.` };
}

/** The same for several templates at once. Those that already have the status are left alone, so their "updated" time stays. */
export async function setTemplateStatuses(slugs: string[], status: string): Promise<ActionResult> {
  await requireSuperAdmin();
  const s = z.array(slugParam).min(1).max(200).safeParse(slugs);
  if (!s.success || !isTemplateStatus(status)) return { ok: false, message: "Invalid request." };
  const published = isPublicStatus(status);
  const found = await db.template.findMany({ where: { id: { in: s.data } }, select: { id: true, status: true, published: true } });
  if (found.length === 0) return { ok: false, message: "These templates are no longer there. Reload the page." };
  const change = found.filter((t) => t.status !== status || t.published !== published).map((t) => t.id);
  const label = templateStatusLabel(status);
  if (change.length === 0) return { ok: true, message: `Already ${label}. Nothing was changed.` };
  const { count } = await db.template.updateMany({ where: { id: { in: change } }, data: { status, published } });
  refresh(...change);
  const same = found.length - change.length;
  return { ok: true, message: `${count} ${count === 1 ? "template" : "templates"} set to ${label}${same > 0 ? ` (${same} already ${same === 1 ? "was" : "were"})` : ""}. Clients ${published ? "see" : "do not see"} ${count === 1 ? "it" : "them"} on the site.` };
}

/**
 * Delete an imported (SVG) template. Built-in templates come from code and would
 * return on the next seed, so they can only be hidden. Templates that already
 * have client projects are kept (hide them instead), unless `force` is set (the "Delete from everywhere" button
 * of the developer view): then the client projects that use it go too, with their 3D pictures and share links.
 * Orders keep their lines (the link to the project is just cleared).
 */
export async function deleteTemplate(slug: string, force = false): Promise<ActionResult & { inUse?: number }> {
  await requireSuperAdmin();
  const s = slugParam.safeParse(slug);
  if (!s.success) return { ok: false, message: "Invalid request." };
  const t = await db.template.findUnique({ where: { id: s.data }, select: { source: true, backgroundKey: true, productImageKey: true, productImageKeys: true, _count: { select: { projects: true } } } });
  if (!t) return { ok: false, message: "Template not found." };
  if (t.source !== "svg") return { ok: false, message: "Built-in templates cannot be deleted. Hide it instead." };
  const inUse = t._count.projects;
  if (inUse > 0 && force !== true) return { ok: false, message: `${inUse} client project(s) use this template. Hide it instead of deleting.`, inUse };
  const pictures = inUse > 0 ? await db.projectCapture.findMany({ where: { project: { templateId: s.data } }, select: { storageKey: true } }) : [];
  await db.$transaction([db.project.deleteMany({ where: { templateId: s.data } }), db.template.delete({ where: { id: s.data } })]);
  for (const key of [t.backgroundKey, ...productImageFiles(t), ...pictures.map((c) => c.storageKey)]) {
    if (key) await storage.delete(key).catch(() => undefined); // the pictures go with the template
  }
  refresh(s.data);
  return { ok: true, message: inUse > 0 ? `Template and ${inUse} client project(s) deleted.` : "Template deleted." };
}

/** A copy of a stored picture under a new key (the copy owns its file, so deleting one template never breaks the other). */
async function copyPicture(key: string | null): Promise<string | null> {
  if (!key) return null;
  try {
    const bytes = await storage.get(key);
    if (!bytes) return null;
    const next = `templates/${randomUUID()}.${key.endsWith(".jpg") ? "jpg" : "png"}`;
    await storage.put(next, bytes);
    return next;
  } catch {
    return null;
  }
}

/**
 * Copy an imported (SVG) template: same drawing, roles, 3D fold, window holes, starting 3D view, categories and pictures.
 * The copy gets a free address ("<slug>-copy", "-copy-2", ...) and starts as a Draft, so clients do not see it until
 * an admin publishes it. Client projects are not copied. Built-in templates come from code and cannot be copied.
 */
export async function cloneTemplate(slug: string): Promise<SaveTemplateResult> {
  await requireSuperAdmin();
  const s = slugParam.safeParse(slug);
  if (!s.success) return { ok: false, message: "Invalid request." };
  const t = await db.template.findUnique({ where: { id: s.data }, include: { categories: { select: { id: true } } } });
  if (!t) return { ok: false, message: "Template not found." };
  if (t.source !== "svg") return { ok: false, message: "Built-in templates come from code and cannot be copied." };

  // First free address: <slug>-copy, <slug>-copy-2, ... (kept within 80 characters).
  const base = t.id.replace(/-copy(-\d+)?$/, "").slice(0, 68).replace(/-+$/, "");
  const taken = new Set((await db.template.findMany({ where: { id: { startsWith: base } }, select: { id: true } })).map((r) => r.id));
  let id = `${base}-copy`;
  for (let n = 2; taken.has(id) && n < 1000; n++) id = `${base}-copy-${n}`;
  if (taken.has(id)) return { ok: false, message: "Could not find a free address for the copy." };

  const name = `${t.name.replace(/ \(copy( \d+)?\)$/, "").slice(0, 105)} (copy${id.endsWith("-copy") ? "" : ` ${id.slice(id.lastIndexOf("-") + 1)}`})`;
  const backgroundKey = await copyPicture(t.backgroundKey);
  const copies = await Promise.all(productImageFiles(t).map(async (key) => ({ key, copy: await copyPicture(key) })));
  const imageKeys = copies.flatMap((c) => c.copy ?? []);
  try {
    await db.template.create({
      data: {
        id,
        generatorId: t.generatorId,
        name,
        category: t.category,
        description: t.description,
        sourceUrl: t.sourceUrl,
        schemaVersion: t.schemaVersion,
        defaultParameters: t.defaultParameters as Prisma.InputJsonValue,
        status: "draft",
        published: false,
        source: t.source,
        geometry: t.geometry === null ? Prisma.DbNull : (t.geometry as Prisma.InputJsonValue),
        widthMm: t.widthMm,
        heightMm: t.heightMm,
        thumbnail: t.thumbnail,
        backgroundKey,
        backgroundMime: backgroundKey ? t.backgroundMime : null,
        productImageKey: copies.find((c) => c.key === t.productImageKey)?.copy ?? imageKeys[0] ?? null,
        productImageKeys: imageKeys,
        productArtworkId: t.productArtworkId,
        productArtworkScale: t.productArtworkScale,
        productArtworkX: t.productArtworkX,
        productArtworkY: t.productArtworkY,
        defaultThickness: t.defaultThickness,
        viewSettings: t.viewSettings === null ? Prisma.DbNull : (t.viewSettings as Prisma.InputJsonValue),
        windows: t.windows === null ? Prisma.DbNull : (t.windows as Prisma.InputJsonValue),
        hasFold: t.hasFold,
        splitPieces: t.splitPieces,
        sortOrder: t.sortOrder,
        categories: { connect: t.categories },
      },
    });
  } catch (e) {
    for (const key of [backgroundKey, ...imageKeys]) if (key) await storage.delete(key).catch(() => undefined);
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { ok: false, message: "A template with that address already exists. Try again." };
    throw e;
  }
  refresh(id);
  return { ok: true, message: `Copied as "${name}" (Draft).`, slug: id };
}

// ---------------------------------------------------------------- create / edit

const roleSchema = z.enum(["cut", "crease", "bleed", "guide", "ignore"]);

const saveSchema = z.object({
  mode: z.enum(["create", "edit"]),
  slug: z.string().trim().max(80),
  /** Edit only: the address the template has now (differs from `slug` when it is renamed). */
  originalSlug: z.string().trim().max(80).optional(),
  /** Position in lists, lowest first. */
  sortOrder: z.number().int().min(0).max(100000).default(0),
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(120, "Name is too long (120 characters max)."),
  description: z.string().trim().max(500, "Description is too long (500 characters max).").default(""),
  /** Page the drawing came from, for admins only; "" = none. Absent = keep what the template has. */
  sourceUrl: z.string().trim().max(500, "Source URL is too long (500 characters max).").refine((u) => u === "" || isHttpUrl(u), "Source URL must start with https:// or http://.").optional(),
  status: z.enum(TEMPLATE_STATUS_VALUES),
  categoryIds: z.array(z.string().min(1).max(60)).min(1, "Choose at least one category.").max(24),
  /** SVG text. Required when creating; when editing, send it only to replace the geometry. */
  svg: z.string().max(MAX_SVG_CHARS, "That SVG is too large (3 MB max).").optional(),
  unit: z.enum(["auto", "mm", "cm", "in", "pt", "px"]).default("auto"),
  scale: z.number().finite().min(0.001).max(1000).default(1),
  pxPerInch: z.number().finite().min(1).max(2400).default(96),
  roles: z.record(z.string().max(80), roleSchema).default({}),
  /** Clean-up step: ids of the paths left out of the dieline (see ImportedPath.id). */
  excluded: z.array(z.number().int().min(0).max(1_000_000)).max(200_000).default([]),
  /** Hand-edited fold lines (the "Edit fold lines" tool): new points for open lines, by the line's id. Checked again here. */
  lineEdits: z.array(z.object({ id: z.number().int().min(0).max(1_000_000), pts: z.array(z.number().finite()).min(4).max(20_000) })).max(5_000).default([]),
  /** How it folds in 3D (imported templates); null = flat only. Validated again here. */
  fold: z.unknown().optional(),
  /** Ignored line styles kept as an optional faint "Reference" picture on the dieline page. */
  referenceStyles: z.array(z.string().max(80)).max(60).default([]),
  /** Split template: its separate pieces. null = an ordinary template. Checked against the drawing here. */
  pieces: piecesSchema.nullable().default(null),
  /** Split template: how its boards go together in 3D, set up by the admin; null = worked out by the system. Checked there too. */
  assembly: z.unknown().optional(),
  /** Split template: the paper and the board it starts with; null = the usual ones. */
  boxMaterial: z.unknown().optional(),
  /** Built-in templates: board thickness (mm) new projects start with. null = the template's own default. */
  defaultThickness: z.number().finite().positive().max(100).nullable().optional(),
  /** Window holes new projects start with. Absent = keep what the template has; [] = none. */
  windows: templateWindowsSchema.optional(),
});

const windowsData = (w: readonly WindowSpec[] | undefined) => (w === undefined ? {} : { windows: w.length === 0 ? Prisma.DbNull : (w as unknown as Prisma.InputJsonValue) });

const sourceUrlData = (u: string | undefined) => (u === undefined ? {} : { sourceUrl: u || null });

export type SaveTemplateResult = ActionResult & { slug?: string };

/**
 * Create or update a template. Everything the client sent is validated again;
 * the SVG is parsed here, on the server, so stored geometry never comes from the browser.
 */
export async function saveTemplate(input: unknown): Promise<SaveTemplateResult> {
  await requireSuperAdmin();
  const p = saveSchema.safeParse(input);
  if (!p.success) return { ok: false, message: p.error.issues[0]!.message };
  const v = p.data;
  if (!isValidSlug(v.slug)) return { ok: false, message: "Slug may use lowercase letters, digits and single dashes (2 to 80 characters)." };

  const found = await db.templateCategory.findMany({ where: { id: { in: v.categoryIds } }, select: { id: true } });
  if (found.length !== new Set(v.categoryIds).size) return { ok: false, message: "One of the chosen categories no longer exists. Reload and try again." };
  const categories = found.map((c) => ({ id: c.id }));

  // The row being edited is found by its current address; a new address is only used when renaming.
  const current = v.mode === "edit" ? (v.originalSlug ?? v.slug) : v.slug;
  const existing = await db.template.findUnique({ where: { id: current }, select: { source: true, generatorId: true, geometry: true, viewSettings: true, defaultThickness: true, _count: { select: { projects: true } } } });

  // ---- Edit a built-in template: details, order, categories and visibility (its geometry and address come from code).
  if (v.mode === "edit" && existing?.source === "builtin") {
    if (v.slug !== current) return { ok: false, message: "A built-in template keeps its address." };
    // The default board must be one this template's generator accepts.
    if (v.defaultThickness !== undefined && v.defaultThickness !== null) {
      const t = getGenerator(existing.generatorId).params.find((q) => q.key === "thickness");
      if (!t || t.kind !== "number") return { ok: false, message: "This template has no board thickness to set." };
      if (v.defaultThickness < t.min || v.defaultThickness > t.max) return { ok: false, message: `Default thickness must be between ${t.min} and ${t.max} mm for this template.` };
    }
    if (v.windows !== undefined) {
      const preset = getPreset(current);
      if (!preset) return { ok: false, message: "Template not found." };
      const thickness = v.defaultThickness !== undefined ? v.defaultThickness : existing.defaultThickness;
      const bad = windowsProblem(getGenerator(preset.generatorId), { ...preset.defaults, ...(thickness ? { thickness } : {}) }, v.windows as WindowSpec[]);
      if (bad) return { ok: false, message: bad };
    }
    await db.template.update({
      where: { id: current },
      data: {
        name: v.name, description: v.description, ...sourceUrlData(v.sourceUrl), status: v.status, published: isPublicStatus(v.status), sortOrder: v.sortOrder, categories: { set: categories },
        ...(v.defaultThickness !== undefined ? { defaultThickness: v.defaultThickness } : {}),
        ...windowsData(v.windows as WindowSpec[] | undefined),
      },
    });
    refresh(current);
    return { ok: true, message: "Template saved.", slug: current };
  }

  if (v.mode === "create" && existing) return { ok: false, message: "A template with that slug already exists. Choose another slug." };
  if (v.mode === "edit" && !existing) return { ok: false, message: "Template not found." };
  const renamed = v.mode === "edit" && v.slug !== current;
  if (renamed) {
    if (existing!._count.projects > 0) return { ok: false, message: "Client projects use this template, so its address cannot change." };
    if (await db.template.findUnique({ where: { id: v.slug }, select: { id: true } })) return { ok: false, message: "A template with the new slug already exists. Choose another slug." };
  }

  // ---- Geometry: parse a new SVG, or keep what is stored.
  let base: ImportedDieline;
  let options: StoredGeometry["options"] = { unit: v.unit, scale: v.scale, pxPerInch: v.pxPerInch };
  if (v.svg) {
    try {
      base = importSvg(v.svg, { unit: v.unit, scale: v.scale, pxPerInch: v.pxPerInch });
    } catch (e) {
      if (e instanceof SvgImportError) return { ok: false, message: e.message };
      throw e;
    }
  } else if (v.mode === "edit" && existing?.geometry) {
    const g = existing.geometry as unknown as StoredGeometry;
    base = g.full ?? g.dieline;
    options = g.options;
  } else {
    return { ok: false, message: "Upload an SVG file first." };
  }
  const built = buildStoredGeometry(base, { options, lineEdits: v.lineEdits, excluded: v.excluded, roles: v.roles, fold: v.fold, referenceStyles: v.referenceStyles, pieces: v.pieces, assembly: v.assembly, boxMaterial: v.boxMaterial });
  if (!built.ok) return built;
  const { geometry, thumbnail } = built;
  const { dieline, roles, fold } = geometry;
  const sheet = placedSheet(dieline, fold);

  // Window holes: they need the 3D fold (the panels) and must fit the dieline at its starting size.
  let windows = v.windows as WindowSpec[] | undefined;
  if (fold === null) windows = windows === undefined && v.mode === "create" ? undefined : [];
  else if (windows !== undefined && windows.length > 0) {
    const flatData = toFlatDieline(dieline, roles);
    const bad = windowsProblem(createImportedGenerator("check", flatData as FlatDieline, fold), importedStartParams(flatData, fold), windows);
    if (bad) return { ok: false, message: bad };
  }

  // Another front, or "Turn while folding" switched, turns the box: the saved starting view turns with it. A new drawing is a new box, so its view is left alone.
  const view = v.mode === "edit" && !v.svg && existing?.geometry ? viewAfterTurnChange(readViewSettings(existing.viewSettings), existing.geometry as unknown as StoredGeometry, geometry) : null;

  const data = {
    name: v.name,
    description: v.description,
    ...sourceUrlData(v.sourceUrl),
    ...(view ? { viewSettings: view as Prisma.InputJsonValue } : {}),
    status: v.status,
    published: isPublicStatus(v.status),
    sortOrder: v.sortOrder,
    hasFold: fold !== null,
    splitPieces: geometry.pieces?.length ?? 0,
    ...windowsData(windows),
    geometry: geometry as unknown as Prisma.InputJsonValue,
    widthMm: sheet.widthMm,
    heightMm: sheet.heightMm,
    thumbnail,
  };

  try {
    if (v.mode === "create") {
      await db.template.create({
        data: { id: v.slug, generatorId: "svg-import", category: "imported", schemaVersion: 1, defaultParameters: {}, source: "svg", ...data, categories: { connect: categories } },
      });
    } else {
      await db.template.update({ where: { id: current }, data: { ...data, ...(renamed ? { id: v.slug } : {}), categories: { set: categories } } });
    }
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { ok: false, message: "A template with that slug already exists." };
    throw e;
  }
  if (renamed) revalidatePath(`/template/dieline/${current}`);
  refresh(v.slug);
  return { ok: true, message: v.mode === "create" ? "Template created." : "Template saved.", slug: v.slug };
}
