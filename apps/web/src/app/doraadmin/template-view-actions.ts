"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import type { FoldSetup, WindowSpec } from "@packaging/dieline-engine";
import { getPreset } from "@packaging/dieline-engine";
import type { FlatDielineData, SheetPiece } from "@packaging/svg-import";
import { firstSetsFirst, isBackgroundCategory } from "@/lib/artwork-meta";
import type { BoxMaterial } from "@/lib/box-material";
import { readViewSettings, viewSettingsSchema, type ViewSettings } from "@/lib/view-settings";
import { artworkFitSchema, productImages, type ArtworkFit, type ProductImage } from "@/lib/product-images";
import { readTemplateWindows } from "@/lib/template-windows";
import { db } from "@/server/db";
import { requireSuperAdmin } from "@/server/admin";
import { loadImportedSource } from "@/server/imported-templates";
import { readSiteContent } from "@/server/site-content";
import type { ActionResult } from "./template-category-actions";

const slugParam = z.string().min(2).max(80);

/** Save (or clear, with null) the camera and fold amount the 3D preview of a template starts with. */
export async function saveTemplateView(slug: string, view: unknown): Promise<ActionResult> {
  await requireSuperAdmin();
  const s = slugParam.safeParse(slug);
  if (!s.success) return { ok: false, message: "Invalid request." };
  let value: ViewSettings | null = null;
  if (view !== null) {
    const p = viewSettingsSchema.safeParse(view);
    if (!p.success) return { ok: false, message: "That view is not valid." };
    value = p.data;
  }
  const t = await db.template.findUnique({ where: { id: s.data }, select: { source: true, hasFold: true, splitPieces: true } });
  if (!t) return { ok: false, message: "Template not found." };
  if (t.source === "svg" && !t.hasFold && t.splitPieces === 0) return { ok: false, message: "Set up the 3D fold of this template first." };
  await db.template.update({ where: { id: s.data }, data: { viewSettings: value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue) } });
  revalidatePath("/templates");
  revalidatePath(`/template/dieline/${s.data}`);
  revalidatePath("/doraadmin/templates");
  return { ok: true, message: value ? "Starting 3D view saved." : "Starting 3D view cleared." };
}

/** A picture of the artwork library, as the picker of the product images lists it. */
export interface ArtworkChoice {
  id: string;
  name: string;
  category: string;
}

/** The whole artwork library, box backgrounds first: they are made to cover a box. */
export async function loadArtworkChoices(): Promise<ArtworkChoice[]> {
  await requireSuperAdmin();
  const rows = await db.artworkItem.findMany({ orderBy: [{ category: "asc" }, { createdAt: "desc" }], select: { id: true, name: true, category: true }, take: 2000 });
  const [covers, others] = [rows.filter((r) => isBackgroundCategory(r.category)), rows.filter((r) => !isBackgroundCategory(r.category))];
  return [...firstSetsFirst(covers, (r) => r.category), ...others];
}

/** Remember the artwork the product images of a template are made with (null = the plain board), and how it lies on the box. Clients' projects are not touched. */
export async function saveProductArtwork(slug: string, artworkId: string | null, fit: ArtworkFit): Promise<ActionResult> {
  await requireSuperAdmin();
  const s = slugParam.safeParse(slug);
  const a = z.string().min(1).max(60).nullable().safeParse(artworkId);
  const f = artworkFitSchema.safeParse(fit);
  if (!s.success || !a.success || !f.success) return { ok: false, message: "Invalid request." };
  if (a.data !== null && !(await db.artworkItem.findUnique({ where: { id: a.data }, select: { id: true } }))) return { ok: false, message: "That artwork is no longer in the library." };
  const r = await db.template.updateMany({ where: { id: s.data }, data: { productArtworkId: a.data, productArtworkScale: f.data.scale, productArtworkX: f.data.x, productArtworkY: f.data.y } });
  if (r.count === 0) return { ok: false, message: "Template not found." };
  return { ok: true, message: a.data === null ? "Artwork removed from the box." : "Artwork saved for the product images." };
}

/** Remember how large that artwork is on the box, and how far it is moved. */
export async function saveProductArtworkFit(slug: string, fit: ArtworkFit): Promise<ActionResult> {
  await requireSuperAdmin();
  const s = slugParam.safeParse(slug);
  const f = artworkFitSchema.safeParse(fit);
  if (!s.success || !f.success) return { ok: false, message: "Invalid request." };
  const r = await db.template.updateMany({ where: { id: s.data }, data: { productArtworkScale: f.data.scale, productArtworkX: f.data.x, productArtworkY: f.data.y } });
  return r.count === 0 ? { ok: false, message: "Template not found." } : { ok: true, message: "Artwork saved for the product images." };
}

interface ViewDataBase {
  view: ViewSettings | null;
  windows: WindowSpec[];
  /** In the order they were added. */
  productImages: ProductImage[];
  /** The colour behind them on the site (Admin > Settings > Templates page). */
  productImageBackground: string;
  /** What is on the box in the product images, null = nothing. */
  artwork: ArtworkChoice | null;
  /** How large it is, and how far it is moved. */
  artworkFit: ArtworkFit;
}
export type TemplateViewData = ViewDataBase & ({ kind: "builtin"; generatorId: string; params: Record<string, unknown> } | { kind: "imported"; templateId: string; flat: FlatDielineData; fold: FoldSetup } | { kind: "split"; /** As the dieline page gets it. */ imported: { templateId: string; flat: FlatDielineData; fold: null; pieces: SheetPiece[]; assembly: FoldSetup | null; boxMaterial: BoxMaterial | null } });

/** What the 3D view editor needs for one template (loaded when the editor opens). */
export async function loadTemplateViewData(slug: string): Promise<{ ok: true; data: TemplateViewData } | { ok: false; message: string }> {
  await requireSuperAdmin();
  const s = slugParam.safeParse(slug);
  if (!s.success) return { ok: false, message: "Invalid request." };
  const row = await db.template.findUnique({ where: { id: s.data }, select: { source: true, viewSettings: true, productImageKey: true, productImageKeys: true, productArtwork: { select: { id: true, name: true, category: true } }, productArtworkScale: true, productArtworkX: true, productArtworkY: true, defaultThickness: true, windows: true } });
  if (!row) return { ok: false, message: "Template not found." };
  const base: ViewDataBase = { view: readViewSettings(row.viewSettings), windows: readTemplateWindows(row.windows), productImages: productImages(s.data, row), productImageBackground: (await readSiteContent()).content.templatesPage.cards.imageBackground, artwork: row.productArtwork, artworkFit: { scale: row.productArtworkScale, x: row.productArtworkX, y: row.productArtworkY } };
  if (row.source === "svg") {
    const src = await loadImportedSource(s.data);
    if (!src) return { ok: false, message: "Template not found." };
    if (src.pieces?.length) return { ok: true, data: { ...base, kind: "split", imported: { templateId: src.templateId, flat: src.flat, fold: null, pieces: src.pieces, assembly: src.assembly, boxMaterial: src.boxMaterial } } };
    if (!src.fold) return { ok: false, message: "This template has no 3D fold yet. Set it up first." };
    return { ok: true, data: { ...base, kind: "imported", templateId: src.templateId, flat: src.flat, fold: src.fold } };
  }
  const preset = getPreset(s.data);
  if (!preset) return { ok: false, message: "Template not found." };
  return { ok: true, data: { ...base, kind: "builtin", generatorId: preset.generatorId, params: { ...preset.defaults, ...(row.defaultThickness ? { thickness: row.defaultThickness } : {}) } } };
}
