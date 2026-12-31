import type { FlatDieline, FlatPath } from "./imported";
import type { FoldSetup, PieceMove } from "./imported-fold";
import { type Box2, boxOf, PIECE_GAP, pieceOf } from "./imported-resize";

/**
 * Where the pieces of a sheet (a box and its lid, a sleeve and its tray) lie next to each other. A file draws them somewhere; the admin can
 * move a whole piece. The lines of the file stay as they are: the fold setup says how far each piece was moved (`at`, `mainAt`), its panels
 * and fold lines are stored where they are now, and the lines follow when the sheet is made.
 */

const ZERO: PieceMove = { x: 0, y: 0 };
const round = (v: number) => Math.round(v * 1e6) / 1e6;

/** The base panels of the pieces, the main body first. */
const rootsOf = (fold: FoldSetup): string[] => [fold.rootId, ...(fold.parts ?? []).map((p) => p.rootId)];

/** How far a piece (0 = the main body) was moved from where the file has it, mm. */
export const pieceMoveOf = (fold: FoldSetup, piece: number): PieceMove => (piece === 0 ? fold.mainAt : fold.parts?.[piece - 1]?.at) ?? ZERO;

/** Is any piece somewhere else than in the file? */
export const hasPieceMoves = (fold: FoldSetup | null | undefined): fold is FoldSetup => Boolean(fold && (fold.mainAt || fold.parts?.some((p) => p.at)));

/** The box around each piece on the sheet, the main body first. */
export const pieceBoxes = (fold: FoldSetup): Box2[] => rootsOf(fold).map((r) => boxOf(pieceOf(fold, r).panels));

/** Do two boxes overlap or touch? Pieces must lie apart, or they cannot be resized on their own (see `planResize`). `room` = how far apart, mm. */
export const boxesOverlap = (a: Box2, b: Box2, room = PIECE_GAP): boolean => !(a.x1 + room <= b.x0 || b.x1 + room <= a.x0 || a.y1 + room <= b.y0 || b.y1 + room <= a.y0);

/** Move a piece (0 = the main body) by this many mm on the sheet. Nothing else of the setup changes. */
export function movePiece(fold: FoldSetup, piece: number, by: PieceMove): FoldSetup {
  const root = rootsOf(fold)[piece];
  if (root === undefined) return fold;
  const was = pieceMoveOf(fold, piece);
  const now = { x: Math.round((was.x + by.x) * 100) / 100, y: Math.round((was.y + by.y) * 100) / 100 };
  const d = [now.x - was.x, now.y - was.y] as const;
  if (d[0] === 0 && d[1] === 0) return fold;
  const shift = <T extends readonly number[]>(pts: T) => pts.map((v, i) => round(v + d[i % 2]!)) as unknown as T;
  const own = pieceOf(fold, root);
  const [panels, hinges] = [new Set(own.panels), new Set(own.hinges)];
  const at = now.x === 0 && now.y === 0 ? null : now;
  const { mainAt, ...rest } = fold;
  const kept = piece === 0 ? at : mainAt;
  return {
    ...rest,
    ...(kept ? { mainAt: kept } : {}),
    panels: fold.panels.map((p) => (panels.has(p) ? { ...p, polygon: shift(p.polygon) } : p)),
    hinges: fold.hinges.map((h) => (hinges.has(h) ? { ...h, line: shift(h.line) } : h)),
    ...(fold.parts
      ? {
          parts: fold.parts.map((p, i) => {
            if (i !== piece - 1) return p;
            const { at: _was, ...part } = p;
            void _was;
            return at ? { ...part, at } : part;
          }),
        }
      : {}),
  };
}

/** Every piece back where the file has it. */
export const unmovePieces = (fold: FoldSetup): FoldSetup => rootsOf(fold).reduce((f, _, i) => movePiece(f, i, { x: -pieceMoveOf(f, i).x, y: -pieceMoveOf(f, i).y }), fold);

const boxGap = (x: number, y: number, b: Box2) => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1));

/** Distance from a point to an outline; 0 inside it. */
function outlineGap(x: number, y: number, poly: readonly number[]): number {
  let inside = false;
  let best = Infinity;
  const n = poly.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const [ax, ay, bx, by] = [poly[j]!, poly[j + 1]!, poly[i]!, poly[i + 1]!];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    const [dx, dy] = [bx - ax, by - ay];
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return inside ? 0 : best;
}

/** Points of a line that say where it is. */
const SAMPLES = 12;

/** The piece each line of the file belongs to (0 = the main body), or -1 for a line around several pieces. */
function pieceFinder(fold: FoldSetup): (pts: readonly number[]) => number {
  // As the file has them, because so are the lines.
  const drawn = unmovePieces(fold);
  const pieces = rootsOf(drawn).map((r) => {
    const { panels } = pieceOf(drawn, r);
    return { box: boxOf(panels), outlines: panels.map((p) => p.polygon) };
  });
  return (pts) => {
    const own = boxOf([{ polygon: pts }]);
    if (pieces.filter(({ box: b }) => own.x0 < b.x0 && own.x1 > b.x1 && own.y0 < b.y0 && own.y1 > b.y1).length > 1) return -1;
    const step = Math.max(1, Math.floor(pts.length / 2 / SAMPLES));
    const at: [number, number][] = [];
    for (let i = 0; i + 1 < pts.length; i += 2 * step) at.push([pts[i]!, pts[i + 1]!]);
    const nearest = (gap: (x: number, y: number, piece: number) => number, among: readonly number[]) => {
      const sums = among.map((i) => at.reduce((s, [x, y]) => s + gap(x, y, i), 0));
      const least = Math.min(...sums);
      return among.filter((_, k) => sums[k]! <= least + 1e-6);
    };
    const near = nearest((x, y, i) => boxGap(x, y, pieces[i]!.box), pieces.map((_, i) => i));
    // In the boxes of two pieces that lie into each other: their panels say whose it is.
    return near.length === 1 ? near[0]! : nearest((x, y, i) => Math.min(...pieces[i]!.outlines.map((o) => outlineGap(x, y, o))), near)[0]!;
  };
}

/** Lines of the file moved with the piece they belong to. The same list when no piece was moved. */
export function placeLines<T extends FlatPath>(lines: readonly T[], fold: FoldSetup | null | undefined): readonly T[] {
  if (!hasPieceMoves(fold)) return lines;
  const find = pieceFinder(fold);
  return lines.map((l) => {
    const piece = find(l.pts);
    const at = piece < 0 ? ZERO : pieceMoveOf(fold, piece);
    return at.x === 0 && at.y === 0 ? l : { ...l, pts: l.pts.map((v, i) => round(v + (i % 2 ? at.y : at.x))) };
  });
}

/** The whole drawing with its pieces where the admin put them. The same drawing when no piece was moved. */
export function placePieces(flat: FlatDieline, fold: FoldSetup | null | undefined): FlatDieline {
  if (!hasPieceMoves(fold)) return flat;
  return {
    ...flat,
    cut: placeLines(flat.cut, fold),
    crease: placeLines(flat.crease, fold),
    bleed: placeLines(flat.bleed, fold),
    guide: placeLines(flat.guide, fold),
    ...(flat.reference ? { reference: placeLines(flat.reference, fold) } : {}),
  };
}

/** Can the pieces be moved? There must be two or more, and no two of them in one cut outline. */
export function canMovePieces(flat: FlatDieline, fold: FoldSetup | null | undefined): fold is FoldSetup {
  if (!fold?.parts?.length) return false;
  const drawn = unmovePieces(fold);
  const middles = rootsOf(drawn).map((r) => {
    const poly = drawn.panels.find((p) => p.id === r)?.polygon ?? [];
    const n = poly.length / 2;
    return [0, 1].map((k) => poly.reduce((s, v, i) => (i % 2 === k ? s + v / n : s), 0)) as [number, number];
  });
  return flat.cut.every((l) => !l.closed || middles.filter(([x, y]) => outlineGap(x, y, l.pts) === 0).length < 2);
}
