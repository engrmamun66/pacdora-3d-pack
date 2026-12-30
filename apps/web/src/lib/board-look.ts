import type { DielineGeometry } from "@packaging/dieline-engine";
import { MATERIAL_TYPES, materialFor, WRAP_PAPERS } from "@/components/dielines/units";

/**
 * How each board family looks in 3D: the colour of the unprinted inside, the cut edge of the board and whether the edge shows
 * corrugation (flutes). The outside colour is the family's own `color` (units.ts). Its surface (grain, relief, shine) is a paper
 * pattern that the admin chooses: `lib/paper-patterns.ts`. Typical looks, not supplier data.
 */
export interface BoardLook {
  readonly inside: string;
  readonly edge: string;
  /** The cut edge shows a corrugated core between two liners. */
  readonly flute: boolean;
}

const LOOKS: Readonly<Record<string, BoardLook>> = {
  // White card: clay-coated white face with a silky shine, uncoated back. The cut edge is darker than the faces, or a flat white sheet is lost on a white backdrop.
  "white-paperboard": { inside: "#f3f3f3", edge: "#d6d6d6", flute: false },
  "kraft-paperboard": { inside: "#b8936a", edge: "#a98459", flute: false },
  // Coated art paper: smooth, white and glossy.
  "art-paper": { inside: "#f8f8f8", edge: "#d6d6d6", flute: false },
  corrugated: { inside: "#b8936a", edge: "#c09a6c", flute: true },
};

const DEFAULT_LOOK: BoardLook = { inside: "#c8a97e", edge: "#b8935f", flute: false };

export const boardLookOf = (typeId: string | undefined): BoardLook => (typeId ? (LOOKS[typeId] ?? DEFAULT_LOOK) : DEFAULT_LOOK);

export interface Board {
  /** The board family (an id of `MATERIAL_TYPES`): tells its paper pattern, see `usePaperPattern`. */
  readonly family: string | undefined;
  readonly thickness: number;
  /** The printed (outer) side. */
  readonly color: string;
  readonly look: BoardLook;
}

/**
 * The board of a dieline, for pages that have the dieline but no material picker: the material saved with the project, or
 * (none saved) the one its thickness tells.
 */
export function boardOf(geo: DielineGeometry, materialId?: string | null): Board {
  const t = Number((geo.params as { thickness?: unknown } | null)?.thickness);
  const thickness = Number.isFinite(t) && t > 0 ? t : 0;
  const type = MATERIAL_TYPES.find((m) => m.id === materialId) ?? MATERIAL_TYPES.find((m) => m.id === materialFor(thickness || 0.5).typeId);
  return { family: type?.id, thickness, color: type?.color ?? "#ffffff", look: boardLookOf(type?.id) };
}

/** The paper around a box of hard boards (a split template): the one saved with the project, else the usual one. The board under it is not seen, so its inside and its edges look like the paper. */
export function wrapOf(materialId?: string | null): Board {
  const paper = WRAP_PAPERS.find((m) => m.id === materialId) ?? WRAP_PAPERS[0]!;
  return { family: paper.id, thickness: 0, color: paper.color, look: { inside: paper.color, edge: paper.color, flute: false } };
}

/** The colours a project's box is shown in: the ones the customer picked, else those of the board. */
export const boardColors = (picked: { outsideColor?: string | undefined; insideColor?: string | undefined }, board: Board) => ({ outside: picked.outsideColor ?? board.color, inside: picked.insideColor ?? board.look.inside });
