import { z } from "zod";
import { createImportedGenerator, type FlatDieline, type WindowSpec } from "@packaging/dieline-engine";
import { toFlatDieline, type ImportedDieline } from "@packaging/svg-import";
import { isHttpUrl } from "@/lib/http-url";
import { importedStartParams } from "@/lib/imported-start";
import { artworkFitSchema, MAX_PRODUCT_IMAGES } from "@/lib/product-images";
import { isValidSlug } from "@/lib/slug";
import { buildStoredGeometry, piecesSchema, type StoredGeometry } from "@/lib/template-geometry";
import { TEMPLATE_STATUS_VALUES, withoutRetired } from "@/lib/template-status";
import { readTemplateWindows, templateWindowsSchema } from "@/lib/template-windows";
import { windowsProblem } from "@/lib/template-windows-check";
import { readViewSettings, viewSettingsSchema } from "@/lib/view-settings";

const num = z.number().finite().min(-1_000_000).max(1_000_000);
const styleKey = z.string().max(80);
const role = z.enum(["cut", "crease", "bleed", "guide", "ignore"]);
const unit = z.enum(["mm", "cm", "in", "pt", "px"]);

const dielineSchema = z.object({
  widthMm: num.positive(),
  heightMm: num.positive(),
  styles: z.array(z.object({ key: styleKey, stroke: z.string().regex(/^[#\w(),.% -]{1,40}$/).nullable(), dashed: z.boolean(), strokeWidthMm: num, count: z.number().int().min(0), suggestedRole: role })).max(2_000),
  paths: z.array(z.object({ style: styleKey, closed: z.boolean(), pts: z.array(num).min(2).refine((p) => p.length % 2 === 0), id: z.number().int().min(0).max(1_000_000).optional(), fill: z.literal(true).optional() })).min(1).max(200_000),
  groups: z.array(z.object({ label: z.string().max(500), from: z.number().int(), to: z.number().int(), depth: z.number().int() })).max(20_000).optional(),
  report: z.object({ unit, unitSource: z.enum(["svg-size", "option", "assumed"]), warnings: z.array(z.string()).max(1_000), ignored: z.record(z.string(), z.number()), elementCount: z.number(), pointCount: z.number() }),
});

/** A picture as text. Absent = the exporting site had lost the file, so the importing site keeps what it has; null = no picture. */
const picture = z.object({ data: z.base64() }).nullable().optional();

const itemSchema = z.object({
  id: z.string().refine(isValidSlug, "The address of this template is not valid."),
  name: z.string().trim().min(2).max(120),
  description: z.string().max(500),
  sourceUrl: z.string().max(500).refine(isHttpUrl, "The source URL is not valid.").nullable(),
  status: z.preprocess(withoutRetired, z.enum(TEMPLATE_STATUS_VALUES)),
  sortOrder: z.number().int().min(0).max(100_000),
  updatedAt: z.iso.datetime(),
  categories: z.array(z.object({ kind: z.enum(["use", "model"]), slug: z.string().refine(isValidSlug), name: z.string().trim().min(1).max(60) })).max(24),
  /** The drawing before the clean-up step and what was chosen for it: the rest is worked out again, as when an admin saves. */
  geometry: z.object({
    base: dielineSchema,
    excluded: z.array(z.number().int().min(0).max(1_000_000)).max(200_000),
    roles: z.record(styleKey, role),
    options: z.object({ unit: z.string().max(10), scale: z.number().finite(), pxPerInch: z.number().finite() }),
    fold: z.unknown(),
    referenceStyles: z.array(styleKey).max(60),
    /** The pieces of a split template. Absent = an ordinary one, or an older file. */
    pieces: piecesSchema.optional(),
    /** The admin's 3D setup of a split template. Absent = the automatic one. */
    assembly: z.unknown().optional(),
    /** The paper and the board a split template starts with. Absent = the usual ones. */
    boxMaterial: z.unknown().optional(),
  }),
  viewSettings: viewSettingsSchema.nullable(),
  windows: templateWindowsSchema,
  background: picture,
  productImage: picture,
  /** The product images after the main one. Absent (an older file, or a lost picture) = the importing site keeps what it has. */
  moreImages: z.array(z.object({ data: z.base64() })).max(MAX_PRODUCT_IMAGES - 1).optional(),
  /** Id of the library picture the product images are made with. The ready-made library has the same ids on every site; an unknown one is left out. */
  productArtworkId: z.string().min(1).max(60).nullable().optional(),
  /** How large it is on the box, and how far it is moved. Absent in older files. */
  productArtworkScale: artworkFitSchema.shape.scale.optional(),
  productArtworkX: artworkFitSchema.shape.x.optional(),
  productArtworkY: artworkFitSchema.shape.y.optional(),
});

export type TransferItem = z.input<typeof itemSchema>;
export type TransferPicture = z.infer<typeof picture>;
export interface TransferPictures {
  background: TransferPicture;
  productImage: TransferPicture;
  moreImages: { data: string }[] | undefined;
}

/** The columns of a template row that travel. */
export interface TransferRow {
  id: string;
  name: string;
  description: string;
  sourceUrl: string | null;
  status: string;
  sortOrder: number;
  updatedAt: Date;
  geometry: unknown;
  viewSettings: unknown;
  windows: unknown;
  productArtworkId: string | null;
  productArtworkScale: number;
  productArtworkX: number;
  productArtworkY: number;
  categories: { kind: string; slug: string; name: string }[];
}

/** One template as a line of the export file. */
export function transferItem(row: TransferRow, pictures: TransferPictures): TransferItem {
  const g = row.geometry as StoredGeometry;
  return {
    id: row.id,
    name: row.name,
    status: row.status as TransferItem["status"],
    updatedAt: row.updatedAt.toISOString(),
    description: row.description,
    sourceUrl: row.sourceUrl,
    sortOrder: row.sortOrder,
    categories: row.categories as TransferItem["categories"],
    geometry: { base: g.full ?? g.dieline, excluded: g.excluded ?? [], roles: g.roles, options: g.options, fold: g.fold, referenceStyles: g.referenceStyles ?? [], ...(g.pieces ? { pieces: g.pieces } : {}), ...(g.assembly ? { assembly: g.assembly } : {}), ...(g.boxMaterial ? { boxMaterial: g.boxMaterial } : {}) },
    viewSettings: readViewSettings(row.viewSettings),
    windows: readTemplateWindows(row.windows) as TransferItem["windows"],
    productArtworkId: row.productArtworkId,
    productArtworkScale: row.productArtworkScale,
    productArtworkX: row.productArtworkX,
    productArtworkY: row.productArtworkY,
    ...pictures,
  };
}

export type CheckedItem = Omit<z.output<typeof itemSchema>, "geometry" | "windows"> & { geometry: StoredGeometry; thumbnail: string; windows: WindowSpec[] };

/** Check one line of an export file with the same rules as the admin's Save. The file is never trusted, even though our own export made it. */
export function readTransferItem(raw: unknown): { ok: true; item: CheckedItem } | { ok: false; message: string } {
  const p = itemSchema.safeParse(raw);
  if (!p.success) {
    const issue = p.error.issues[0]!;
    return { ok: false, message: `Not valid (${issue.path.join(".") || "template"}): ${issue.message}` };
  }
  const { geometry: g, windows, ...rest } = p.data;
  const built = buildStoredGeometry(g.base as ImportedDieline, { options: g.options, excluded: g.excluded, roles: g.roles, fold: g.fold, referenceStyles: g.referenceStyles, pieces: g.pieces, assembly: g.assembly, boxMaterial: g.boxMaterial });
  if (!built.ok) return built;
  const { dieline, roles, fold } = built.geometry;
  const holes = fold ? (windows as WindowSpec[]) : [];
  if (fold && holes.length > 0) {
    const flat = toFlatDieline(dieline, roles);
    const bad = windowsProblem(createImportedGenerator("check", flat as FlatDieline, fold), importedStartParams(flat, fold), holes);
    if (bad) return { ok: false, message: bad };
  }
  return { ok: true, item: { ...rest, geometry: built.geometry, thumbnail: built.thumbnail, windows: holes } };
}
