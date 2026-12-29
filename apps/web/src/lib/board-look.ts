import type { DielineGeometry } from "@packaging/dieline-engine";
import { MATERIAL_TYPES, materialFor } from "@/components/dielines/units";

/** How the surface of a board takes the light. */
export interface BoardSurface {
  /** Printed side: 0 = mirror, 1 = fully matt. */
  readonly roughness: number;
  /** Unprinted side. */
  readonly insideRoughness: number;
  /** Gloss of a coated paper, 0 to 1. */
  readonly gloss: number;
  /** How much the fibres (and on corrugated board the flutes) can be felt, 0 = flat. */
  readonly relief: number;
}

/**
 * How each board family looks in 3D: the colour of the unprinted inside, the cut edge of the board, how much
 * fine grain the surface has (0 = smooth), whether the edge shows corrugation (flutes) and how its surface takes the
 * light. The outside colour is the family's own `color` (units.ts). Typical looks, not supplier data.
 */
export interface BoardLook {
  readonly inside: string;
  readonly edge: string;
  /** 0 = smooth coated paper, 1 = visible fibre (kraft). */
  readonly grain: number;
  /** The cut edge shows a corrugated core between two liners. */
  readonly flute: boolean;
  readonly surface: BoardSurface;
}

const LOOKS: Readonly<Record<string, BoardLook>> = {
  // White card: clay-coated white face with a silky shine, uncoated back; the cut edge shows the white core.
  "white-paperboard": { inside: "#eceae6", edge: "#f3f1ec", grain: 0.2, flute: false, surface: { roughness: 0.58, insideRoughness: 0.85, gloss: 0, relief: 0.5 } },
  "kraft-paperboard": { inside: "#b8936a", edge: "#a98459", grain: 1, flute: false, surface: { roughness: 0.88, insideRoughness: 0.94, gloss: 0, relief: 1.6 } },
  // Coated art paper: smooth, white and glossy.
  "art-paper": { inside: "#f4f3f0", edge: "#efeeea", grain: 0, flute: false, surface: { roughness: 0.42, insideRoughness: 0.6, gloss: 0.45, relief: 0.12 } },
  corrugated: { inside: "#b8936a", edge: "#c09a6c", grain: 1, flute: true, surface: { roughness: 0.92, insideRoughness: 0.95, gloss: 0, relief: 1.8 } },
};

const DEFAULT_LOOK: BoardLook = { inside: "#c8a97e", edge: "#b8935f", grain: 0.6, flute: false, surface: { roughness: 0.75, insideRoughness: 0.9, gloss: 0, relief: 0.8 } };

export const boardLookOf = (typeId: string | undefined): BoardLook => (typeId ? (LOOKS[typeId] ?? DEFAULT_LOOK) : DEFAULT_LOOK);

export interface Board {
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
  return { thickness, color: type?.color ?? "#ffffff", look: boardLookOf(type?.id) };
}

/** The colours a project's box is shown in: the ones the customer picked, else those of the board. */
export const boardColors = (picked: { outsideColor?: string | undefined; insideColor?: string | undefined }, board: Board) => ({ outside: picked.outsideColor ?? board.color, inside: picked.insideColor ?? board.look.inside });
