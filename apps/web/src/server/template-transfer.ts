import "server-only";
import { randomUUID } from "node:crypto";
import { imageSize, imageSizeProblem } from "@packaging/vector-scene/images";
import { Prisma } from "@/generated/prisma/client";
import { MAX_UPLOAD_BYTES, sniffImage } from "@/lib/image-sniff";
import { placedSheet } from "@/lib/piece-drag";
import { productImageFiles, shownProductImages } from "@/lib/product-images";
import { isPublicStatus } from "@/lib/template-status";
import { transferItem, type CheckedItem, type TransferPicture } from "@/lib/template-transfer-item";
import { db } from "./db";
import { storage } from "./storage";

async function exportPicture(key: string | null): Promise<TransferPicture> {
  if (!key) return null;
  const bytes = await storage.get(key).catch(() => null);
  return bytes ? { data: bytes.toString("base64") } : undefined;
}

/** One template as a line for the export file, or null when it is gone meanwhile. */
export async function exportTemplateLine(id: string): Promise<string | null> {
  const row = await db.template.findFirst({
    where: { id, source: "svg" },
    select: {
      id: true, name: true, description: true, sourceUrl: true, status: true, sortOrder: true, updatedAt: true, geometry: true, viewSettings: true, windows: true, backgroundKey: true, productImageKey: true, productImageKeys: true, productArtworkId: true, productArtworkScale: true, productArtworkX: true, productArtworkY: true,
      categories: { select: { kind: true, slug: true, name: true }, orderBy: [{ kind: "asc" }, { sortOrder: "asc" }] },
    },
  });
  if (!row?.geometry) return null;
  const more = await Promise.all(shownProductImages(row).slice(1).map(exportPicture));
  // One lost file and the others stay home too: the importing site then keeps its own pictures instead of losing one.
  const moreImages = more.some((p) => !p) ? undefined : more.filter((p) => p != null);
  return JSON.stringify(transferItem(row, { background: await exportPicture(row.backgroundKey), productImage: await exportPicture(row.productImageKey), moreImages }));
}

type Picture = { bytes: Buffer; key: string; mime: string };

/** undefined = keep the picture this site has, null = none. */
function readPicture(p: TransferPicture, what: string, pngOnly: boolean): { ok: true; picture: Picture | null | undefined } | { ok: false; message: string } {
  if (!p) return { ok: true, picture: p };
  const bytes = Buffer.from(p.data, "base64");
  const type = sniffImage(bytes);
  if (!type || bytes.length > MAX_UPLOAD_BYTES || (pngOnly && type.mime !== "image/png")) return { ok: false, message: `The ${what} is not a picture we accept.` };
  const problem = imageSizeProblem(imageSize(bytes, type.mime));
  if (problem) return { ok: false, message: `The ${what} cannot be used: ${problem}.` };
  return { ok: true, picture: { bytes, key: `templates/${randomUUID()}.${type.ext}`, mime: type.mime } };
}

/**
 * Create a template from an export file, or replace the one with the same address (`update`). Categories are found by kind and slug, because
 * every database has its own ids, and made when missing. The file's "last updated" time is kept: see transferState().
 */
export async function importTemplateItem(item: CheckedItem, update: boolean): Promise<{ ok: true; created: boolean } | { ok: false; status: number; message: string }> {
  const existing = await db.template.findUnique({ where: { id: item.id }, select: { source: true, backgroundKey: true, productImageKey: true, productImageKeys: true } });
  if (existing && existing.source !== "svg") return { ok: false, status: 409, message: "A built-in template has this address." };
  if (existing && !update) return { ok: false, status: 409, message: "A template with this address is already here." };

  const background = readPicture(item.background, "background picture", false);
  if (!background.ok) return { ...background, status: 422 };
  const product = readPicture(item.productImage, "product image", true);
  if (!product.ok) return { ...product, status: 422 };
  const more: Picture[] = [];
  for (const p of item.moreImages ?? []) {
    const r = readPicture(p, "product image", true);
    if (!r.ok) return { ...r, status: 422 };
    if (r.picture) more.push(r.picture);
  }
  // What the file does not have stays as it is here.
  const mainKey = product.picture === undefined ? (existing?.productImageKey ?? null) : (product.picture?.key ?? null);
  const others = item.moreImages ? more.map((p) => p.key) : existing ? shownProductImages(existing).slice(1) : [];
  const productImageKeys = [...(mainKey ? [mainKey] : []), ...others];
  const artwork = item.productArtworkId ? await db.artworkItem.findUnique({ where: { id: item.productArtworkId }, select: { id: true } }) : null;

  const sheet = placedSheet(item.geometry.dieline, item.geometry.fold);
  const data = {
    name: item.name,
    description: item.description,
    sourceUrl: item.sourceUrl,
    status: item.status,
    published: isPublicStatus(item.status),
    sortOrder: item.sortOrder,
    geometry: item.geometry as unknown as Prisma.InputJsonValue,
    widthMm: sheet.widthMm,
    heightMm: sheet.heightMm,
    thumbnail: item.thumbnail,
    hasFold: item.geometry.fold !== null,
    splitPieces: item.geometry.pieces?.length ?? 0,
    viewSettings: item.viewSettings ?? Prisma.DbNull,
    windows: item.windows.length > 0 ? (item.windows as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    ...(background.picture === undefined ? {} : { backgroundKey: background.picture?.key ?? null, backgroundMime: background.picture?.mime ?? null }),
    productImageKey: productImageKeys[0] ?? null,
    productImageKeys,
    ...(artwork || item.productArtworkId === null ? { productArtworkId: artwork?.id ?? null, productArtworkScale: item.productArtworkScale ?? 1, productArtworkX: item.productArtworkX ?? 0, productArtworkY: item.productArtworkY ?? 0 } : {}),
    updatedAt: new Date(item.updatedAt),
  };

  const added = [background.picture, product.picture, ...more].filter((p) => p != null);
  try {
    for (const p of added) await storage.put(p.key, p.bytes);
    await db.$transaction(async (tx) => {
      const categories: { id: string }[] = [];
      for (const c of item.categories) {
        const last = await tx.templateCategory.aggregate({ where: { kind: c.kind }, _max: { sortOrder: true } });
        categories.push(await tx.templateCategory.upsert({ where: { kind_slug: { kind: c.kind, slug: c.slug } }, update: {}, create: { ...c, sortOrder: (last._max.sortOrder ?? 0) + 10 }, select: { id: true } }));
      }
      if (existing) await tx.template.update({ where: { id: item.id }, data: { ...data, categories: { set: categories } } });
      else await tx.template.create({ data: { id: item.id, generatorId: "svg-import", category: "imported", schemaVersion: 1, defaultParameters: {}, source: "svg", ...data, categories: { connect: categories } } });
    });
  } catch (e) {
    for (const p of added) await storage.delete(p.key).catch(() => undefined);
    console.error("Template import failed", item.id, e);
    return { ok: false, status: 500, message: "Could not save this template." };
  }
  // The replaced pictures are no longer used.
  if (existing?.backgroundKey && background.picture !== undefined) await storage.delete(existing.backgroundKey).catch(() => undefined);
  const kept = new Set(productImageKeys);
  for (const key of existing ? productImageFiles(existing) : []) if (!kept.has(key)) await storage.delete(key).catch(() => undefined);
  return { ok: true, created: !existing };
}
