import "server-only";
import { type FoldSetup, type GeneratorDefinition, IMPORTED_GENERATOR_ID, getGenerator } from "@packaging/dieline-engine";
import { type DielinePiece, type FlatDielineData, type ImportedDieline, type Role, type SheetPiece, toFlatDieline } from "@packaging/svg-import";
import { readBoxMaterial, type BoxMaterial } from "@/lib/box-material";
import { importedGenerator, splitSource } from "@/lib/split-sheet";
import { db } from "./db";

/** The shape the browser needs to rebuild an imported template's generator (plain JSON). */
export interface ImportedSource {
  templateId: string;
  name: string;
  flat: FlatDielineData;
  /** How it folds in 3D, or null for a flat-only dieline. */
  fold: FoldSetup | null;
  /** The separate pieces of a split template, or null for an ordinary one. */
  pieces: SheetPiece[] | null;
  /** How the boards of a split template go together in 3D, when the admin set it up; null = worked out by the system. */
  assembly: FoldSetup | null;
  /** The paper and the board a split template starts with, when the admin chose them. */
  boxMaterial: BoxMaterial | null;
  /** Camera the 3D preview starts with (admin-set), or null. */
  viewSettings: unknown;
}

const cache = new Map<string, { stamp: number; source: ImportedSource }>();

/**
 * An imported (SVG) template ready for use, or null if it does not exist or is
 * not an imported template. Works for hidden templates too: projects keep working
 * after a template is unpublished. Cached until the template is edited.
 */
export async function loadImportedSource(templateId: string): Promise<ImportedSource | null> {
  if (typeof templateId !== "string" || templateId.length > 80) return null;
  const head = await db.template.findUnique({ where: { id: templateId }, select: { source: true, updatedAt: true } });
  if (!head || head.source !== "svg") return null;
  const stamp = head.updatedAt.getTime();
  const hit = cache.get(templateId);
  if (hit && hit.stamp === stamp) return hit.source;

  const row = await db.template.findUnique({ where: { id: templateId }, select: { name: true, geometry: true, viewSettings: true } });
  const g = row?.geometry as unknown as { dieline?: ImportedDieline; /** Before the clean-up: with the size arrows. */ full?: ImportedDieline; roles?: Record<string, Role>; fold?: FoldSetup | null; referenceStyles?: string[]; pieces?: DielinePiece[]; assembly?: FoldSetup; boxMaterial?: unknown } | null | undefined;
  if (!row || !g?.dieline || !g.roles) return null;
  const { flat, pieces } = g.pieces ? splitSource(g.dieline, g.full ?? g.dieline, g.roles, g.pieces, g.referenceStyles) : { flat: toFlatDieline(g.dieline, g.roles, g.referenceStyles ?? []), pieces: null };
  const source: ImportedSource = { templateId, name: row.name, flat, fold: g.fold ?? null, pieces, assembly: g.assembly ?? null, boxMaterial: pieces ? readBoxMaterial(g.boxMaterial) : null, viewSettings: row.viewSettings };
  if (cache.size >= 24) cache.delete(cache.keys().next().value!);
  cache.set(templateId, { stamp, source });
  return source;
}

/** Generator definition for a project's template: built-in generators by id, imported ones from the database. */
export async function resolveGenerator(generatorId: string, presetId: string): Promise<GeneratorDefinition | null> {
  if (generatorId !== IMPORTED_GENERATOR_ID) {
    try {
      return getGenerator(generatorId);
    } catch {
      return null;
    }
  }
  const src = await loadImportedSource(presetId);
  if (!src) return null;
  try {
    return importedGenerator(src);
  } catch {
    return null;
  }
}

export { importedStartParams } from "@/lib/imported-start";
