import { z } from "zod";
import { WRAP_PAPERS } from "@/components/dielines/units";
import { BOARD_RANGE } from "./split-sheet";

/**
 * What a box of hard boards (a split template) is made of when a client opens its template: the paper around the boards (one of
 * `WRAP_PAPERS`) and how thick they are (mm). Chosen by the admin on the tab "Material & Paper" of the 3D setup and kept next to that
 * setup, not in it, so that choosing a paper does not turn the automatic 3D into one that was set up by hand. What is absent is as
 * usual: the first paper, and the board the file is drawn for. Projects that were saved before keep their own.
 */
export interface BoxMaterial {
  readonly paper?: { readonly typeId: string; readonly gradeId: string };
  readonly board?: number;
}

const schema = z.object({
  paper: z.object({ typeId: z.string().max(60), gradeId: z.string().max(60) }).optional(),
  board: z.number().finite().min(BOARD_RANGE.min).max(BOARD_RANGE.max).optional(),
});

/** The material as it may be stored, or null when nothing was chosen. A paper that does not exist (any more) and a board out of range are left out. */
export function readBoxMaterial(raw: unknown): BoxMaterial | null {
  const { paper, board } = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const p = schema.shape.paper.safeParse(paper).data;
  const b = schema.shape.board.safeParse(board).data;
  const known = p && WRAP_PAPERS.some((t) => t.id === p.typeId && t.grades.some((g) => g.id === p.gradeId));
  return known || b !== undefined ? { ...(known ? { paper: { typeId: p.typeId, gradeId: p.gradeId } } : {}), ...(b !== undefined ? { board: b } : {}) } : null;
}
