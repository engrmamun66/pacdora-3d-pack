import { boxesOverlap, hasPieceMoves, placeLines, type Box2, type DielineGeometry, type FoldSetup, type PieceMove, type WindowSpec } from "@packaging/dieline-engine";
import type { ImportedDieline } from "@packaging/svg-import";

/** Moving a whole piece of a dieline (a lid, a tray) to another place on the sheet: what the Move tool of the 3D fold editor needs. */

/** Pieces stay at least this far apart, mm. */
export const PIECE_ROOM = 1;
/** The same for the boards of a split template: the paper on each one goes around its edges, which are up to 4 mm thick. */
export const BOARD_ROOM = 10;

export interface DragStep {
  /** How far the piece goes, mm. */
  by: PieceMove;
  /** Lines (x1, y1, x2, y2) through the edges or middles that are in line with those of another piece. */
  inLine: readonly (readonly [number, number, number, number])[];
}

const tenth = (v: number) => Math.round(v * 10) / 10;
const moved = (b: Box2, by: PieceMove): Box2 => ({ x0: b.x0 + by.x, x1: b.x1 + by.x, y0: b.y0 + by.y, y1: b.y1 + by.y });

/**
 * Where a piece goes when it is dragged `by` that much from `boxes[piece]`: it snaps in line with the other pieces (closer than `snap` mm),
 * and it never lies on one, or closer to it than `room`. Where another piece is in its way, it lies against the side of that piece that is
 * nearest to the pointer.
 */
export function dragStep(boxes: readonly Box2[], piece: number, by: PieceMove, snap: number, room = PIECE_ROOM): DragStep {
  const own = boxes[piece]!;
  const others = boxes.filter((_, i) => i !== piece);
  const near = (lo: "x0" | "y0", hi: "x1" | "y1", want: number): number => {
    let best = tenth(want);
    let off = snap;
    for (const o of others) {
      for (const at of [o[lo] - own[lo], o[hi] - own[hi], (o[lo] + o[hi] - own[lo] - own[hi]) / 2]) {
        if (Math.abs(at - want) < off) [best, off] = [at, Math.abs(at - want)];
      }
    }
    return best;
  };
  const want = { x: near("x0", "x1", by.x), y: near("y0", "y1", by.y) };
  const free = (at: PieceMove) => others.every((o) => !boxesOverlap(moved(own, at), o, room - 1e-3));
  /** Where it lies against the others, in whole tenths of a millimetre away from them. */
  const against = (lo: "x0" | "y0", hi: "x1" | "y1") => others.flatMap((o) => [Math.floor((o[lo] - room - own[hi]) * 10 + 1e-3) / 10, Math.ceil((o[hi] + room - own[lo]) * 10 - 1e-3) / 10]);
  const far = (at: PieceMove) => Math.hypot(at.x - by.x, at.y - by.y);
  const beside = () => [want.x, ...against("x0", "x1")].flatMap((x) => [want.y, ...against("y0", "y1")].map((y) => ({ x, y }))).filter(free).sort((p, q) => far(p) - far(q))[0];
  const to = free(want) ? want : (beside() ?? { x: 0, y: 0 });
  const now = moved(own, to);
  const inLine: [number, number, number, number][] = [];
  if (snap > 0) {
    for (const o of others) {
      const [x0, x1, y0, y1] = [Math.min(now.x0, o.x0), Math.max(now.x1, o.x1), Math.min(now.y0, o.y0), Math.max(now.y1, o.y1)];
      for (const [a, b] of [[now.x0, o.x0], [now.x1, o.x1], [(now.x0 + now.x1) / 2, (o.x0 + o.x1) / 2]] as const) if (Math.abs(a - b) < 1e-6) inLine.push([b, y0, b, y1]);
      for (const [a, b] of [[now.y0, o.y0], [now.y1, o.y1], [(now.y0 + now.y1) / 2, (o.y0 + o.y1) / 2]] as const) if (Math.abs(a - b) < 1e-6) inLine.push([x0, b, x1, b]);
    }
  }
  return { by: to, inLine };
}

export interface PieceGap {
  /** The line that is measured, across (y1 = y2) or down (x1 = x2). */
  line: readonly [number, number, number, number];
  mm: number;
}

/** The room between a piece and the nearest other one: across, down, or both when they lie cornerwise. */
export function pieceGaps(boxes: readonly Box2[], piece: number): PieceGap[] {
  const a = boxes[piece]!;
  const between = (o: Box2) => ({ dx: Math.max(o.x0 - a.x1, a.x0 - o.x1, 0), dy: Math.max(o.y0 - a.y1, a.y0 - o.y1, 0) });
  const o = boxes.filter((_, i) => i !== piece).sort((p, q) => Math.hypot(between(p).dx, between(p).dy) - Math.hypot(between(q).dx, between(q).dy))[0];
  if (!o) return [];
  const { dx, dy } = between(o);
  /** The middle of what two stretches share, or of the room between them. */
  const mid = (a0: number, a1: number, b0: number, b1: number) => (Math.max(a0, b0) + Math.min(a1, b1)) / 2;
  const out: PieceGap[] = [];
  if (dx > 0) {
    const y = mid(a.y0, a.y1, o.y0, o.y1);
    out.push({ line: [Math.min(a.x1, o.x1), y, Math.max(a.x0, o.x0), y], mm: dx });
  }
  if (dy > 0) {
    const x = mid(a.x0, a.x1, o.x0, o.x1);
    out.push({ line: [x, Math.min(a.y1, o.y1), x, Math.max(a.y0, o.y0)], mm: dy });
  }
  return out;
}

/**
 * Pieces that were laid out by hand (`placed`), now that each has another size: where the top left corner of each one goes. What lies right
 * of a piece, or below it, stays as far from it as it was, so two pieces never end up on each other.
 */
export function spreadPieces(placed: readonly Box2[], sizes: readonly { w: number; h: number }[]): PieceMove[] {
  const along = (lo: "x0" | "y0", hi: "x1" | "y1", side: "w" | "h"): number[] => {
    const at: number[] = [];
    for (const i of placed.map((_, k) => k).sort((a, b) => placed[a]![lo] - placed[b]![lo])) {
      const own = placed[i]!;
      const before = placed.flatMap((o, k) => (k !== i && o[hi] <= own[lo] && at[k] !== undefined ? [at[k] + sizes[k]![side] + own[lo] - o[hi]] : []));
      at[i] = before.length > 0 ? Math.max(...before) : own[lo];
    }
    return at;
  };
  const [xs, ys] = [along("x0", "x1", "w"), along("y0", "y1", "h")];
  return placed.map((_, i) => ({ x: xs[i]!, y: ys[i]! }));
}

/**
 * The setup with every part starting, in the open 3D box, where it lies on the sheet: a side or a shift chosen for its start (Piece placement)
 * would hide where it was dragged to. A lift stays. The same setup when no part has such a start.
 */
export function startOnSheet(fold: FoldSetup): FoldSetup {
  const set = fold.parts?.some(({ placement: { start } }) => start && (start.from || start.x || start.y));
  if (!set) return fold;
  return {
    ...fold,
    parts: fold.parts!.map((p) => {
      const { start, ...placement } = p.placement;
      return start ? { ...p, placement: start.z ? { ...placement, start: { z: start.z } } : placement } : p;
    }),
  };
}

/** The drawing with its pieces where the admin put them, again from the corner at 0, 0. The same drawing when no piece was moved. */
export function placedSheet(d: ImportedDieline, fold: FoldSetup | null | undefined): ImportedDieline {
  if (!hasPieceMoves(fold)) return d;
  const paths = placeLines(d.paths, fold);
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { pts } of paths) {
    for (let i = 0; i + 1 < pts.length; i += 2) {
      [x0, x1] = [Math.min(x0, pts[i]!), Math.max(x1, pts[i]!)];
      [y0, y1] = [Math.min(y0, pts[i + 1]!), Math.max(y1, pts[i + 1]!)];
    }
  }
  return { ...d, widthMm: x1 - x0, heightMm: y1 - y0, paths: paths.map((p) => ({ ...p, pts: p.pts.map((v, i) => v - (i % 2 ? y0 : x0)) })) };
}

type Sheet = Pick<DielineGeometry, "foldTree">;

/** Window holes after pieces were moved: each one goes with the panel it is cut in. */
export function carryWindows<T extends WindowSpec>(windows: readonly T[], before: Sheet, after: Sheet): T[] {
  const inside = ({ cx, cy }: WindowSpec, poly: readonly { x: number; y: number }[]) => poly.reduce((is, a, i) => { const b = poly.at(i - 1)!; return a.y > cy !== b.y > cy && cx < ((b.x - a.x) * (cy - a.y)) / (b.y - a.y) + a.x ? !is : is; }, false);
  return windows.map((w) => {
    const was = before.foldTree.panels.find((p) => inside(w, p.polygon));
    const now = was && after.foldTree.panels.find((p) => p.id === was.id);
    if (!was || !now) return w;
    const [dx, dy] = [now.polygon[0]!.x - was.polygon[0]!.x, now.polygon[0]!.y - was.polygon[0]!.y];
    return dx === 0 && dy === 0 ? w : { ...w, cx: w.cx + dx, cy: w.cy + dy };
  });
}
