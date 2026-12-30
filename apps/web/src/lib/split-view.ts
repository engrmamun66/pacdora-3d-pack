import { scaleImportedPaths, type FlatDieline, type FlatPath } from "@packaging/dieline-engine";
import { pieceDrawings, type Area, type FlatDielineData, type PieceDrawing, type PieceKind, type PieceStack, type SheetPiece } from "@packaging/svg-import";
import { pathData } from "./template-import";

/** How each kind of piece is called and coloured, on every page. */
export const PIECE_LOOK: Record<PieceKind, { label: string; color: string }> = {
  outside: { label: "Outside paper", color: "#1f7a6d" },
  board: { label: "Hard board", color: "#8d8a83" },
  inside: { label: "Inside paper", color: "#d18a1f" },
  other: { label: "Other piece", color: "#7c5cc4" },
};

/** From the lowest layer up. */
export const LAYER_ORDER: readonly PieceKind[] = ["outside", "board", "inside", "other"];

/** The pieces of a split template as they lie on a sheet of overall `width` mm (the frame of the generated dieline). */
export function sheetDrawings(flat: FlatDielineData, pieces: readonly SheetPiece[], width: number): PieceDrawing[] {
  const move = (lines: readonly FlatPath[]) => scaleImportedPaths(flat as FlatDieline, width, lines);
  const corners = move(pieces.map(({ area: a }) => ({ closed: false, pts: [a.x, a.y, a.x + a.w, a.y + a.h] })));
  const moved = pieces.map((p, i) => {
    const [x0, y0, x1, y1] = corners[i]!.pts as [number, number, number, number];
    return { ...p, area: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
  });
  return pieceDrawings({ cut: move(flat.cut), crease: move(flat.crease), bleed: move(flat.bleed) }, moved);
}

export const linesPath = (lines: PieceDrawing["cut"]) => lines.map((l) => pathData(l.pts, l.closed)).join("");

const boxOf = (pts: readonly number[]) => {
  const xs = pts.filter((_, i) => i % 2 === 0);
  const ys = pts.filter((_, i) => i % 2 === 1);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};

/** The surface of a piece (use the even-odd rule: closed shapes inside are holes). A few outlines are drawn as loose lines: then the whole rectangle. */
export function surfacePath(p: PieceDrawing): string {
  const closed = p.cut.filter((l) => l.closed);
  const biggest = Math.max(0, ...closed.map((l) => boxOf(l.pts)).map((b) => b.w * b.h));
  return biggest >= p.w * p.h * 0.45 ? linesPath(closed) : `M0 0H${p.w}V${p.h}H0Z`;
}

/** Is the point (from the corner of the piece) on its surface? */
export function pieceHolds(p: PieceDrawing, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x > p.w || y > p.h) return false;
  const closed = p.cut.filter((l) => l.closed);
  if (Math.max(0, ...closed.map((l) => boxOf(l.pts)).map((b) => b.w * b.h)) < p.w * p.h * 0.45) return true;
  let inside = false;
  for (const { pts } of closed) {
    for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
      const [ax, ay, bx, by] = [pts[i]!, pts[i + 1]!, pts[j]!, pts[j + 1]!];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
  }
  return inside;
}

/** A stack in the Merged view: where it is on the picture, and how far its layers move when they are pulled apart. */
export interface StackCell {
  stack: PieceStack;
  /** What the stack takes, in its own frame, at both ends of the slider. */
  box: Area;
  /** Top left corner of that box on the picture. */
  x: number;
  y: number;
  /** Shift per layer when apart. */
  step: { x: number; y: number };
}

/** Layers from the lowest: the shift of a piece when apart is this times the step. */
export const layerOf = (kind: PieceKind) => (kind === "outside" ? -1 : kind === "board" ? 0 : 1);

/** Put the stacks next to each other in rows, about as wide as a screen. */
export function layoutStacks(stacks: readonly PieceStack[]): { cells: StackCell[]; width: number; height: number; gap: number } {
  const cells = stacks.map((stack): StackCell => {
    const w = Math.max(...stack.pieces.map((q) => q.x + q.piece.w)) - Math.min(...stack.pieces.map((q) => q.x));
    const h = Math.max(...stack.pieces.map((q) => q.y + q.piece.h)) - Math.min(...stack.pieces.map((q) => q.y));
    const alone = stack.pieces.length === 1;
    const step = alone ? { x: 0, y: 0 } : { x: Math.max(w, h) * 0.16, y: Math.max(w, h) * 0.09 };
    const x0 = Math.min(...stack.pieces.flatMap((q) => [q.x, q.x + step.x * layerOf(q.piece.kind)]));
    const y0 = Math.min(...stack.pieces.flatMap((q) => [q.y, q.y + step.y * layerOf(q.piece.kind)]));
    const x1 = Math.max(...stack.pieces.flatMap((q) => [q.x + q.piece.w, q.x + q.piece.w + step.x * layerOf(q.piece.kind)]));
    const y1 = Math.max(...stack.pieces.flatMap((q) => [q.y + q.piece.h, q.y + q.piece.h + step.y * layerOf(q.piece.kind)]));
    return { stack, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, x: 0, y: 0, step };
  });
  const total = cells.reduce((sum, c) => sum + c.box.w * c.box.h, 0);
  const widest = Math.max(1, ...cells.map((c) => c.box.w));
  // Room for the names above, and for the bleed of the papers around.
  const gap = Math.max(16, Math.sqrt(total) * 0.05);
  const limit = Math.max(widest, Math.sqrt(total * 2.1)) + 2 * gap;
  let [x, y, row, width] = [gap, gap * 1.6, 0, 0];
  for (const c of cells) {
    if (x > gap && x + c.box.w + gap > limit) {
      x = gap;
      y += row + gap * 1.8;
      row = 0;
    }
    c.x = x;
    c.y = y;
    x += c.box.w + gap;
    row = Math.max(row, c.box.h);
    width = Math.max(width, x);
  }
  return { cells, width, height: y + row + gap, gap };
}
