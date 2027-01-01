import { applyWindows, ParamValidationError, type DielineGeometry, type GeneratorDefinition, type ParamDescriptor, type WindowSpec } from "@packaging/dieline-engine";
import { materialsFor, WRAP_PAPERS, type MaterialType } from "@/components/dielines/units";

/** The material of a saved project as the dieline page and the online design page change it. */
export interface ProjectMaterial {
  readonly typeId: string;
  readonly gradeId: string;
  /** The paper pattern picked for it; null = the one the site shows. */
  readonly pattern: string | null;
  /** The board in mm. Null for a box of hard boards: there the material is the paper around them, and the board is one of the sizes. */
  readonly thickness: number | null;
}

/** What a dieline can be made of: the papers around the hard boards (`split`), else the boards its generator takes. Empty = nothing to choose. */
export function materialsOf(gen: GeneratorDefinition, split: boolean): readonly MaterialType[] {
  if (split) return WRAP_PAPERS;
  const t = boardParam(gen);
  return t ? materialsFor(t.min, t.max) : [];
}

export const boardParam = (gen: GeneratorDefinition) => gen.params.find((p): p is ParamDescriptor & { kind: "number" } => p.key === "thickness" && p.kind === "number");

/** The parameters of a project with the board of `m`. */
export const withBoard = <T extends Record<string, unknown>>(params: T, m: Pick<ProjectMaterial, "thickness">): T => (m.thickness === null ? params : { ...params, thickness: m.thickness });

/** The dieline with its windows for these parameters, or why there is none: a board can be too thick for the box, or move a window out of its panel. */
export function tryDieline(gen: GeneratorDefinition, params: Record<string, unknown>, windows: readonly WindowSpec[]): { geo: DielineGeometry } | { problem: string } {
  try {
    const cut = applyWindows(gen.generate(params), windows);
    return cut.problems.length > 0 ? { problem: `A window does not fit any more: ${cut.problems[0]!.message}` } : { geo: cut.geo };
  } catch (e) {
    const why = e instanceof ParamValidationError ? e.issues[0]?.message : undefined;
    return { problem: `The box cannot be made with this board${why ? `: ${why}` : ""}.` };
  }
}

/** Whether two dielines look the same flat (only the board of the 3D box differs): the design page then keeps its canvas and its undo steps. */
export function sameSheet(a: DielineGeometry, b: DielineGeometry): boolean {
  const drawn = (g: DielineGeometry) => JSON.stringify([g.foldTree.panels, g.cutLoops, g.slitLines, g.creaseLines, g.glueAreas, g.bleedLoop, g.safeAreas, g.annotations]);
  return a === b || drawn(a) === drawn(b);
}
