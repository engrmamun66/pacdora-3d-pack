import { ParamValidationError, createImportedGenerator, importedCutSize, importedDefaults, type DielineGeometry, type FlatDieline, type FoldSetup, type GeneratorDefinition, type ParamDescriptor } from "@packaging/dieline-engine";
import { arrowSizes, planSplit, resizeSplit, sheetPieces, toFlatDieline, type BoxSize, type DielinePiece, type FlatDielineData, type ImportedDieline, type ResizedSplit, type Role, type SheetPiece, type SplitPlan } from "@packaging/svg-import";

/**
 * A split template (a rigid box in separate pieces) in the size the customer asks for. The generator of an imported dieline scales or folds
 * one sheet; here every piece gets its own new size (packages/svg-import/src/split-resize.ts). Pages use `importedGenerator` for every
 * imported template, and `splitSheet` to get the pieces that belong to a generated sheet.
 */

/** What a page knows of an imported template. */
export interface ImportedLike {
  templateId?: string;
  flat: unknown;
  fold?: FoldSetup | null;
  /** How the boards of a split template fold and go together in 3D, when the admin set it up. */
  assembly?: FoldSetup | null;
  pieces?: readonly SheetPiece[] | null;
}

/** The lines of a stored split template and its pieces on the sheet. `full` = the drawing with its size arrows. `pieces` is null when they do not fit the drawing. */
export function splitSource(dieline: ImportedDieline, full: ImportedDieline, roles: Record<string, Role>, pieces: readonly DielinePiece[], reference: readonly string[] = []): { flat: FlatDielineData; pieces: SheetPiece[] | null } {
  const sizes = arrowSizes(full);
  return { flat: { ...toFlatDieline(dieline, roles, [...reference]), ...(sizes ? { sizes } : {}) }, pieces: sheetPieces(dieline, roles, pieces) };
}

/** Hard board of rigid boxes, mm. */
export const BOARD_RANGE = { min: 0.5, max: 4, step: 0.5 } as const;
const MOST = 1000;
/** Sizes this close (mm) are the same. */
const SAME = 0.005;

const MODES = ["manufacture", "inner", "outer"] as const;
type SplitSizeMode = (typeof MODES)[number];
const SIDES = [["boxLength", "length", "Length"], ["boxWidth", "width", "Width"], ["boxHeight", "height", "Height"]] as const;

const plans = new WeakMap<readonly SheetPiece[], SplitPlan | null>();
/** How the template can be resized, or null (an ordinary template, or a box that is built in a way that is not understood). */
export function splitPlanOf(src: ImportedLike): SplitPlan | null {
  if (!src.pieces?.length) return null;
  let plan = plans.get(src.pieces);
  if (plan === undefined) {
    try {
      plan = planSplit(src.flat as FlatDielineData, src.pieces);
    } catch {
      plan = null;
    }
    plans.set(src.pieces, plan);
  }
  return plan;
}

/** How much longer the size from fold to fold is than the size in a mode. The walls stand on the fold lines, or outside them. */
function past(plan: SplitPlan, mode: SplitSizeMode, side: keyof Omit<BoxSize, "thickness">, thickness: number): number {
  const boards = side === "height" ? 1 : 2;
  if (plan.walls === "on") return mode === "inner" ? boards * thickness : 0;
  return mode === "outer" ? -boards * thickness : 0;
}

const numberOr = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const modeOf = (v: unknown): SplitSizeMode => MODES.find((m) => m === v) ?? "manufacture";

/** An empty size is the one of the template: measured as the mode says, on the board it was drawn for. */
const shownSize = (plan: SplitPlan, params: Record<string, unknown>, mode: SplitSizeMode, key: string, side: keyof Omit<BoxSize, "thickness">) =>
  numberOr(params[key], plan.size[side] - past(plan, mode, side, plan.size.thickness));

/** The size from fold to fold. */
function sizeOf(plan: SplitPlan, params: Record<string, unknown>): BoxSize {
  const thickness = numberOr(params.board, plan.size.thickness);
  const mode = modeOf(params.sizeMode);
  const side = (key: string, name: keyof Omit<BoxSize, "thickness">) => {
    const v = shownSize(plan, params, mode, key, name) + past(plan, mode, name, thickness);
    return Math.abs(v - plan.size[name]) < SAME ? plan.size[name] : v;
  };
  return { length: side("boxLength", "length"), width: side("boxWidth", "width"), height: side("boxHeight", "height"), thickness };
}

interface Made extends Pick<ResizedSplit, "arrows"> {
  flat: FlatDielineData;
  pieces: readonly SheetPiece[];
  /** Where the points of each piece went, from its own corner. Null = the sheet is as the file has it (or scaled as a whole). */
  moves: ResizedSplit["moves"] | null;
}
const made = new WeakMap<SplitPlan, Map<string, Made>>();

function makeSheet(src: ImportedLike, plan: SplitPlan, size: BoxSize): Made {
  const key = [size.length, size.width, size.height, size.thickness].join("/");
  const known = made.get(plan) ?? new Map<string, Made>();
  made.set(plan, known);
  let sheet = known.get(key);
  if (!sheet) {
    const flat = src.flat as FlatDielineData;
    const drawn = size.length === plan.size.length && size.width === plan.size.width && size.height === plan.size.height && size.thickness === plan.size.thickness;
    const next = resizeSplit(plan, size);
    // The size of the file is the file itself. Its other lines (reference, safe area) belong to no piece, so they do not move with one.
    sheet = drawn ? { flat, pieces: src.pieces!, arrows: next.arrows, moves: null } : { flat: { cut: next.cut, crease: next.crease, bleed: next.bleed, guide: [] }, pieces: next.pieces, arrows: next.arrows, moves: next.moves };
    if (known.size >= 6) known.delete(known.keys().next().value!);
    known.set(key, sheet);
  }
  return sheet;
}

/** The lines and pieces of a split template at the size a sheet was generated with (`params` of that sheet), and the thickness of its boards. */
export function splitSheet(src: ImportedLike, params: Record<string, unknown>): Made & { thickness: number } {
  const plan = splitPlanOf(src);
  if (!plan) return { flat: src.flat as FlatDielineData, pieces: src.pieces ?? [], arrows: null, moves: null, thickness: 2 };
  const size = sizeOf(plan, params);
  return { ...makeSheet(src, plan, size), thickness: size.thickness };
}

/** The box of a split template measured in the three ways, length x width x height. Null when it has one size only. */
export function splitSizes(src: ImportedLike, params: Record<string, unknown>): Record<SplitSizeMode, [number, number, number]> | null {
  const plan = splitPlanOf(src);
  if (!plan) return null;
  const size = sizeOf(plan, params);
  const as = (mode: SplitSizeMode) => SIDES.map(([, side]) => size[side] - past(plan, mode, side, size.thickness)) as [number, number, number];
  return { manufacture: as("manufacture"), inner: as("inner"), outer: as("outer") };
}

const round = (v: number, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;

function splitGenerator(src: ImportedLike, plan: SplitPlan): GeneratorDefinition {
  const id = src.templateId ?? "split";
  const own = createImportedGenerator(id, src.flat as FlatDieline, null);
  const bleed = own.params.find((p) => p.key === "bleed")!;
  const usualBleed = importedDefaults(src.flat as FlatDieline).bleed;

  const generate = (input: unknown): DielineGeometry => {
    const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const issues: { path: string; message: string }[] = [];
    const read = (key: string, min: number, max: number) => {
      const v = raw[key];
      if (v === undefined || v === "") return undefined;
      if (typeof v !== "number" || !Number.isFinite(v)) issues.push({ path: key, message: "must be a number" });
      else if (v < min - SAME || v > max + SAME) issues.push({ path: key, message: `must be between ${min} and ${max} mm` });
      return v;
    };
    if (raw.sizeMode !== undefined && raw.sizeMode !== "" && !MODES.some((m) => m === raw.sizeMode)) issues.push({ path: "sizeMode", message: `must be ${MODES.join(", ")}` });
    const mode = modeOf(raw.sizeMode);
    // Kept in its range, so that a wrong board does not move the limits of the sizes.
    const thickness = Math.min(BOARD_RANGE.max, Math.max(BOARD_RANGE.min, numberOr(read("board", BOARD_RANGE.min, BOARD_RANGE.max), plan.size.thickness)));
    for (const [key, side] of SIDES) {
      const off = past(plan, mode, side, thickness);
      read(key, round(Math.max(1, plan.least[side] - off)), MOST);
    }
    if (issues.length > 0) throw new ParamValidationError(issues);

    const size = sizeOf(plan, raw);
    const sheet = makeSheet(src, plan, size);
    let geo: DielineGeometry;
    if (sheet.flat === src.flat) geo = own.generate(raw.bleed === undefined ? {} : { bleed: raw.bleed });
    else {
      const flat = sheet.flat as FlatDieline;
      try {
        geo = createImportedGenerator(id, flat, null).generate({ width: importedCutSize(flat).width, bleed: raw.bleed ?? usualBleed });
      } catch (e) {
        // The pieces lie next to each other, so the sheet is several times as wide as the box.
        if (e instanceof ParamValidationError && e.issues.some((i) => i.path === "width")) throw new ParamValidationError([{ path: "boxLength", message: "too large: the pieces together would be wider than 5 m" }]);
        throw e;
      }
    }
    const shown = Object.fromEntries(SIDES.map(([key, side]) => [key, round(shownSize(plan, raw, mode, key, side), 4)]));
    return { ...geo, params: { ...(geo.params as Record<string, unknown>), ...shown, board: thickness, sizeMode: mode } };
  };

  const measured = "Measured as Size mode says.";
  const help: Record<string, string> = {
    boxLength: `The long side of the box itself, seen from above. ${measured}`,
    boxWidth: `The short side of the box itself, seen from above. ${measured}`,
    boxHeight: `How high the walls of the box stand. A lid that is lower than the box keeps its height. ${measured}`,
  };
  const params: ParamDescriptor[] = [
    ...SIDES.map(([key, side, label]): ParamDescriptor => ({ key, kind: "number", label, unit: "mm", group: "Dimensions", min: Math.floor(plan.least[side]), max: MOST, step: 1, optional: true, help: help[key]! })),
    {
      key: "sizeMode",
      kind: "enum",
      label: "Size mode",
      group: "Structure",
      options: [
        { value: "manufacture", label: "Manufacture (fold-to-fold)" },
        { value: "inner", label: "Inner (inside of the box)" },
        { value: "outer", label: "Outer (outside of the box)" },
      ],
      help: "Which size you type. Inner is the room inside the box, outer is the box with its boards, without the cover or the lid around it.",
    },
    { key: "board", kind: "number", label: "Board thickness", unit: "mm", group: "Material", min: BOARD_RANGE.min, max: BOARD_RANGE.max, step: BOARD_RANGE.step, optional: true, help: "The hard board the box is made of." },
    bleed,
  ];
  return { ...own, schemaKeys: params.map((p) => p.key), params, generate };
}

const generators = new WeakMap<readonly SheetPiece[], GeneratorDefinition>();
/** The generator of an imported template, ordinary or split. Throws ImportedDielineError like `createImportedGenerator`. */
export function importedGenerator(src: ImportedLike): GeneratorDefinition {
  const plan = splitPlanOf(src);
  if (!plan || !src.pieces) return createImportedGenerator(src.templateId ?? "imported", src.flat as FlatDieline, src.fold ?? null);
  let gen = generators.get(src.pieces);
  if (!gen) generators.set(src.pieces, (gen = splitGenerator(src, plan)));
  return gen;
}
