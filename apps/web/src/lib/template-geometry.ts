import { z } from "zod";
import { ImportedDielineError, MAX_FOLDS_PER_LINE, MAX_FOLD_PARTS, MAX_LID_OPEN, SEAT_ALIGNS, SEAT_EDGES, SEAT_LEVELS, SEAT_POSES, SEAT_SIDES, SEAT_TURNS, assertImportable, createImportedGenerator, importedDefaults, validateFoldSetup, type FlatDieline, type FoldSetup } from "@packaging/dieline-engine";
import { MAX_PIECES, PIECE_KINDS, SvgImportError, applyLineEdits, excludePaths, pieceDrawings, sheetPieces, toFlatDieline, type DielinePiece, type ImportedDieline, type LineEdit, type Role } from "@packaging/svg-import";
import { drawnBoxOf, rigidBox } from "@/lib/rigid-box";
import { readBoxMaterial, type BoxMaterial } from "@/lib/box-material";
import { placedSheet } from "@/lib/piece-drag";
import { splitSource } from "@/lib/split-sheet";
import { thumbnailSvg } from "@/lib/template-import";

/** What `template.geometry` holds for an imported (SVG) template. */
export interface StoredGeometry {
  v: 1;
  dieline: ImportedDieline;
  /** Set when some parts were excluded in the clean-up step: the dieline as imported, before that. */
  full?: ImportedDieline;
  /** Ids of the excluded paths (they refer to `full`). */
  excluded?: number[];
  roles: Record<string, Role>;
  options: { unit: string; scale: number; pxPerInch: number };
  /** 3D fold setup, or null for flat only. */
  fold: FoldSetup | null;
  /** Style keys of ignored lines offered as a reference picture. */
  referenceStyles: string[];
  /** Split template: the separate pieces of the drawing, in its order. Absent = an ordinary template. */
  pieces?: DielinePiece[];
  /** Split template: how its boards fold and go together in 3D, set up by the admin at the size of the drawing. Absent = the system works it out. */
  assembly?: FoldSetup;
  /** Split template: the paper and the board it starts with. Absent = the usual ones. */
  boxMaterial?: BoxMaterial;
}

/** The pieces of a split template as they come from the browser or an export file. */
export const piecesSchema = z
  .array(z.object({ name: z.string().trim().min(1).max(120), kind: z.enum(PIECE_KINDS), group: z.string().trim().min(1).max(60), from: z.number().int().min(0).max(1_000_000), to: z.number().int().min(1).max(1_000_001) }))
  .max(MAX_PIECES);

const dimName = z.enum(["width", "depth", "height"]);
const sizeMm = z.number().finite().min(0.1).max(10000).optional();
/** Box settings of an imported template (see engine imported-construction.ts). */
const constructionSchema = z.object({
  sizeMode: z.enum(["manufacture", "inner"]).optional(),
  thickness: z.number().finite().min(0.05).max(5).optional(),
  allowanceFactor: z.number().finite().min(0).max(5).optional(),
  cutGapFactor: z.number().finite().min(0).max(5).optional(),
  names: z.object({ baseWidth: dimName.optional(), baseHeight: dimName.optional(), boxHeight: dimName.optional() }).optional(),
  start: z.object({ baseWidth: sizeMm, baseHeight: sizeMm, boxHeight: sizeMm, tuckDepth: sizeMm, glueFlapWidth: sizeMm, dustFlapDepth: sizeMm }).optional(),
  flaps: z.array(z.enum(["tuckDepth", "glueFlapWidth", "dustFlapDepth"])).max(3).optional(),
});

/** A distance or shift of an extra part, in mm. */
const partShift = z.number().finite().min(-5000).max(5000);

/** How far a piece was moved on the sheet from where the file has it (see engine PieceMove). */
const pieceMove = z.object({ x: partShift, y: partShift });

/** The exact place of a piece in the 3D box (see engine PartSeat). */
const seatSchema = z.object({
  onId: z.string().min(1).max(40),
  level: z.enum(SEAT_LEVELS),
  pose: z.enum(SEAT_POSES).optional(),
  turn: z.literal(SEAT_TURNS).optional(),
  face: z.literal(SEAT_TURNS).optional(),
  x: z.enum(SEAT_ALIGNS).optional(),
  y: z.enum(SEAT_ALIGNS).optional(),
  shift: z.object({ x: partShift.optional(), y: partShift.optional(), z: partShift.optional() }).optional(),
  from: z.enum(SEAT_SIDES).optional(),
  away: z.number().finite().positive().max(5000).optional(),
  hop: z.number().finite().min(0).max(5000).optional(),
  hopTo: z.enum(SEAT_SIDES).optional(),
  open: z.number().finite().min(0).max(MAX_LID_OPEN).optional(),
  edge: z.enum(SEAT_EDGES).optional(),
  step: z.number().int().min(1).max(100),
});

const foldSchema = z.object({
  rootId: z.string().min(1).max(40),
  construction: constructionSchema.optional(),
  /** The panel lying flat on the ground in 3D; absent = automatic. */
  groundId: z.string().min(1).max(40).optional(),
  /** The panel facing the viewer in 3D; absent = automatic. */
  frontId: z.string().min(1).max(40).optional(),
  /** How far (mm) the box stands above the floor in 3D; absent = on the floor. */
  lift: z.number().finite().min(-1000).max(1000).optional(),
  /** false = the bottom lies still while the box folds; absent = the box may turn. */
  turnWhileFolding: z.boolean().optional(),
  parts: z
    .array(
      z.object({
        rootId: z.string().min(1).max(40),
        placement: z.object({
          mode: z.enum(["closed", "open", "beside", "inside", "auto"]),
          openDeg: z.number().finite().min(0).max(120).optional(),
          side: z.enum(["right", "left", "front", "back"]).optional(),
          gap: partShift.optional(),
          offset: z.object({ x: partShift.optional(), y: partShift.optional(), z: partShift.optional() }).optional(),
          relativeTo: z.string().min(1).max(40).optional(),
          hop: z.number().finite().min(0).max(5000).optional(),
          start: z.object({ from: z.enum(["right", "left", "front", "back"]).optional(), x: partShift.optional(), y: partShift.optional(), z: partShift.optional() }).optional(),
        }),
        name: z.string().trim().min(1).max(40).optional(),
        timing: z.enum(["together", "after"]).optional(),
        link: z.object({ mode: z.enum(["follow", "own", "fixed"]).optional(), swap: z.boolean().optional() }).optional(),
        seat: seatSchema.optional(),
        at: pieceMove.optional(),
      }),
    )
    .max(MAX_FOLD_PARTS)
    .optional(),
  mainName: z.string().trim().min(1).max(40).optional(),
  mainAt: pieceMove.optional(),
  panels: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        label: z.string().trim().min(1).max(40),
        role: z.enum(["body", "closure", "tuck", "dust-flap", "glue-flap", "bottom-flap", "lock-flap"]),
        printable: z.boolean(),
        polygon: z.array(z.number().finite().min(-100000).max(100000)).min(6).max(8000),
      }),
    )
    .min(1)
    .max(200),
  hinges: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        parentId: z.string().min(1).max(40),
        childId: z.string().min(1).max(40),
        line: z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]),
        angleDeg: z.number().finite().min(-180).max(180),
        order: z.number().int().min(1).max(100),
        /** Folds of the same line in earlier steps (bent one way, later the other); absent = it folds once. */
        earlier: z.array(z.object({ order: z.number().int().min(1).max(100), angleDeg: z.number().finite().min(-180).max(180) })).max(MAX_FOLDS_PER_LINE - 1).optional(),
      }),
    )
    .max(400),
});

/** The admin's 3D setup of a split template was made for other boards. */
export const OTHER_BOARDS = "The boards changed after the 3D was set up. Use the automatic 3D again, then set it up for these boards.";

const MAX_GEOMETRY_JSON = 6_000_000;

/** Merge the admin's choices over the heuristic suggestions; every style gets a role, and one must be Cut. */
function finalRoles(d: ImportedDieline, chosen: Record<string, Role>): Record<string, Role> | string {
  const roles: Record<string, Role> = {};
  for (const st of d.styles) roles[st.key] = chosen[st.key] ?? st.suggestedRole;
  if (!Object.values(roles).includes("cut")) return "Choose at least one line style as Cut.";
  return roles;
}

export interface GeometryInput {
  options: StoredGeometry["options"];
  /** Hand-edited fold lines: new points by the line's id. */
  lineEdits?: LineEdit[];
  /** Ids of the paths left out in the clean-up step. */
  excluded: number[];
  /** Roles by style key; styles not listed get the importer's guess. */
  roles: Record<string, Role>;
  /** 3D fold setup, unchecked. Null or absent = flat only. */
  fold?: unknown;
  referenceStyles: string[];
  /** Split template: its pieces. Null, empty or absent = an ordinary template. */
  pieces?: readonly DielinePiece[] | null | undefined;
  /** Split template: the admin's 3D setup of its boards, unchecked. Null or absent = the system works it out. */
  assembly?: unknown;
  /** Split template: the paper and the board it starts with, unchecked. Null or absent = the usual ones. */
  boxMaterial?: unknown;
}

/**
 * The stored geometry of an imported template, with every rule a template must meet. Used by the admin's Save and by the
 * import script (prisma/import-svg.ts), so both accept and store exactly the same.
 */
export function buildStoredGeometry(imported: ImportedDieline, input: GeometryInput): { ok: true; geometry: StoredGeometry; thumbnail: string } | { ok: false; message: string } {
  let base = imported;
  // Hand-edited fold lines (before the clean-up, so stored `full` and `dieline` both carry them).
  if (input.lineEdits && input.lineEdits.length > 0) {
    try {
      base = applyLineEdits(base, input.lineEdits);
    } catch (e) {
      if (e instanceof SvgImportError) return { ok: false, message: e.message };
      throw e;
    }
  }
  // Clean-up step: parts the admin left out. Done here again so the stored geometry never comes from the browser.
  const excluded = [...new Set(input.excluded)].filter((id) => base.paths.some((p) => p.id === id)).sort((a, b) => a - b);
  let dieline: ImportedDieline;
  try {
    dieline = excludePaths(base, excluded);
  } catch (e) {
    if (e instanceof SvgImportError) return { ok: false, message: e.message };
    throw e;
  }

  const roles = finalRoles(dieline, input.roles);
  if (typeof roles === "string") return { ok: false, message: roles };
  // Clients get a resizable sheet from the Cut lines, so they must form a closed outline.
  try {
    assertImportable(toFlatDieline(dieline, roles) as FlatDieline);
  } catch (e) {
    if (e instanceof ImportedDielineError) return { ok: false, message: e.message };
    throw e;
  }

  // A split template has no fold of its sheet: its boards fold on their own and are put together (`assembly`).
  const pieces = input.pieces && input.pieces.length > 0 ? [...input.pieces] : null;
  if (pieces && !sheetPieces(dieline, roles, pieces)) return { ok: false, message: "The pieces do not fit this drawing: each one needs its own closed cut outline, next to the others. Check the line roles, or turn Split template off." };

  // 3D fold: checked again here (shape, then the engine itself at the default, smallest and largest size).
  let fold: FoldSetup | null = null;
  if (!pieces && input.fold !== undefined && input.fold !== null) {
    const f = foldSchema.safeParse(input.fold);
    if (!f.success) return { ok: false, message: "The 3D fold data is not valid. Detect the panels again." };
    const problems = validateFoldSetup(f.data);
    if (problems.length) return { ok: false, message: problems[0]! };
    try {
      const flat = toFlatDieline(dieline, roles) as FlatDieline;
      const gen = createImportedGenerator("check", flat, f.data);
      const width = gen.params.find((p) => p.key === "width");
      gen.generate(importedDefaults(flat));
      if (width && width.kind === "number") {
        gen.generate({ width: width.min });
        gen.generate({ width: width.max });
      }
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : "This 3D fold does not work." };
    }
    fold = f.data;
  }

  let assembly: FoldSetup | null = null;
  if (pieces && input.assembly !== undefined && input.assembly !== null) {
    const a = foldSchema.safeParse(input.assembly);
    if (!a.success) return { ok: false, message: "The 3D setup data is not valid. Use the automatic 3D again." };
    const problems = validateFoldSetup(a.data);
    if (problems.length) return { ok: false, message: problems[0]! };
    const source = splitSource(dieline, base, roles, pieces);
    const box = drawnBoxOf(source);
    if (rigidBox(pieceDrawings(source.flat, source.pieces!), box.thickness, { setup: a.data, drawn: { box } })?.by !== "admin") return { ok: false, message: OTHER_BOARDS };
    assembly = a.data;
  }

  const boxMaterial = pieces ? readBoxMaterial(input.boxMaterial) : null;

  // Only styles that really are ignored can be kept as reference.
  const referenceStyles = [...new Set(input.referenceStyles)].filter((k) => roles[k] === "ignore");

  const geometry: StoredGeometry = { v: 1, dieline, ...(excluded.length ? { full: base, excluded } : {}), roles, options: input.options, fold, referenceStyles, ...(pieces ? { pieces } : {}), ...(assembly ? { assembly } : {}), ...(boxMaterial ? { boxMaterial } : {}) };
  if (JSON.stringify(geometry).length > MAX_GEOMETRY_JSON) return { ok: false, message: "This dieline is too detailed to store. Simplify the SVG and try again." };
  return { ok: true, geometry, thumbnail: thumbnailSvg(placedSheet(dieline, fold), roles) };
}
