import type { Area, PieceDrawing } from "./pieces";

/** A piece in its place: `x`, `y` = its top left corner, seen from the open side of the box (millimetres). */
export interface PlacedPiece {
  piece: PieceDrawing;
  x: number;
  y: number;
}

/** Pieces that lie on each other, the lowest first: outside paper, hard boards, inside papers. One piece alone = we do not know where it goes. */
export interface PieceStack {
  name: string;
  pieces: PlacedPiece[];
}

/** How far (mm) a line of a board may be from the line of the paper it belongs to: a paper turns around the thickness of the board. */
const reachOf = (thickness: number) => 4.5 + Math.max(0, thickness - 2) * 2.75;
/** Two lines this close are one. */
const SAME = 0.3;

type Axis = 0 | 1;
const size = (p: PieceDrawing, axis: Axis) => (axis === 0 ? p.w : p.h);

interface Lines {
  /** Fold lines. */
  folds: number[];
  /** The fold lines, both ends, and the long cut lines. */
  all: number[];
}

const distinct = (at: number[]) => at.sort((a, b) => a - b).filter((v, i, list) => i === 0 || v - list[i - 1]! > SAME);

/** Positions of the straight lines of a piece across an axis. */
function linesOf(p: PieceDrawing, axis: Axis): Lines {
  const across = size(p, axis === 0 ? 1 : 0);
  let at: number[] = [];
  const add = (lines: PieceDrawing["cut"], min: number) => {
    for (const { pts, closed } of lines) {
      const n = pts.length / 2;
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const j = (i + 1) % n;
        const a = pts[2 * i + axis]!;
        if (Math.abs(a - pts[2 * j + axis]!) < 0.05 && Math.abs(pts[2 * i + 1 - axis]! - pts[2 * j + 1 - axis]!) >= min) at.push(a);
      }
    }
  };
  add(p.crease, across * 0.1);
  const folds = distinct(at);
  at = [0, size(p, axis), ...folds];
  // The sides of a window say nothing: how long they are beside the piece differs between a board and its paper.
  const window = ({ pts, closed }: PieceDrawing["cut"][number]) => closed && [0, 1].every((k) => pts.every((v, i) => i % 2 !== k || (v > SAME && v < size(p, k as Axis) - SAME)));
  add(p.cut.filter((l) => !window(l)), across * 0.5);
  return { folds, all: distinct(at) };
}

interface Shift {
  at: number;
  /** How many of the lines that had to meet one did. */
  met: number;
  /** The farthest of them from its line, mm. */
  worst: number;
}

const nearest = (lines: readonly number[], at: number) => lines.reduce((q, a) => (Math.abs(a - at) < Math.abs(q) ? a - at : q), Infinity);

/**
 * Where a board can lie on a paper along one axis, from the best place down: every fold line of the board (its ends, when it has no folds) meets
 * a line of the paper, and so do most of its other lines. `room` = how much longer the paper is.
 */
function shifts(board: Lines, paper: Lines, length: number, room: number, plain: boolean, reach: number): Shift[] {
  const out: Shift[] = [];
  const must = plain ? [0, length] : board.folds;
  // A paper that does not reach all around (a wall without paper) may leave a part of a folded board bare.
  const bare = board.folds.length > 1 ? length * 0.3 : reach;
  for (const start of [room / 2, ...board.all.flatMap((b) => paper.all.map((a) => a - b))]) {
    const off = board.all.map((b) => nearest(paper.all, b + start)).filter((v) => Math.abs(v) <= reach);
    if (off.length < 2 || off.length < board.all.length * 0.6 || must.some((b) => Math.abs(nearest(paper.all, b + start)) > reach)) continue;
    const mid = (Math.min(...off) + Math.max(...off)) / 2;
    const at = start + mid;
    if (at < Math.min(0, room) - bare || at > Math.max(0, room) + bare) continue;
    const worst = Math.max(...off.map((v) => Math.abs(v - mid)));
    if (!out.some((s) => Math.abs(s.at - at) < SAME)) out.push({ at, met: off.length, worst });
  }
  return out.sort((a, b) => b.met - a.met || a.worst - b.worst || Math.abs(a.at - room / 2) - Math.abs(b.at - room / 2));
}

const overlap = (a: Area, b: Area) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

function holds(paper: PieceDrawing, x: number, y: number): boolean {
  let inside = false;
  for (const { pts, closed } of paper.cut) {
    if (!closed) continue;
    for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
      const [ax, ay, bx, by] = [pts[i]!, pts[i + 1]!, pts[j]!, pts[j + 1]!];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
  }
  return inside;
}

/** The place of a board on the paper that wraps it, or null. `taken` = the boards that lie on this paper already. */
function onPaper(board: PieceDrawing, paper: PieceDrawing, taken: readonly Area[], reach: number): { x: number; y: number; worst: number } | null {
  const plain = board.crease.length === 0;
  const along = (axis: Axis) => shifts(linesOf(board, axis), linesOf(paper, axis), size(board, axis), size(paper, axis) - size(board, axis), plain, reach);
  const xs = along(0);
  const ys = xs.length > 0 ? along(1) : [];
  let best: { x: number; y: number; met: number; worst: number } | null = null;
  for (const x of xs) {
    for (const y of ys) {
      const spot = { x: x.at, y: y.at, w: board.w, h: board.h };
      if (taken.some((t) => overlap(t, spot) > 0.05 * Math.min(t.w * t.h, spot.w * spot.h))) continue;
      // A plain board must have paper under all of its corners; a box folded from one board has its corners cut out.
      if (plain && ![[0.08, 0.08], [0.92, 0.08], [0.08, 0.92], [0.92, 0.92]].every(([fx, fy]) => holds(paper, spot.x + board.w * fx!, spot.y + board.h * fy!))) continue;
      const met = x.met + y.met;
      const worst = Math.max(x.worst, y.worst);
      if (!best || met > best.met || (met === best.met && worst < best.worst - 0.01)) best = { x: x.at, y: y.at, met, worst };
    }
  }
  return best;
}

/** Shift of an inside paper on a board along one axis: by its fold lines; without any, the middle of the board's widest panel. */
function insideShift(paper: PieceDrawing, board: PieceDrawing, axis: Axis, reach: number): Shift | null {
  const [p, b] = [size(paper, axis), size(board, axis)];
  if (p > b + reach) return null;
  const { folds } = linesOf(paper, axis);
  const lines = linesOf(board, axis).all;
  if (folds.length > 0) {
    let best: Shift | null = null;
    for (const f of folds) {
      for (const l of lines) {
        const off = folds.map((v) => nearest(lines, v + l - f));
        if (off.some((v) => Math.abs(v) > reach)) continue;
        const at = l - f + (Math.min(...off) + Math.max(...off)) / 2;
        if (at < -reach || at + p > b + reach) continue;
        const worst = (Math.max(...off) - Math.min(...off)) / 2;
        if (!best || worst < best.worst) best = { at, met: folds.length, worst };
      }
    }
    return best;
  }
  let k = 0;
  for (let i = 0; i + 1 < lines.length; i++) if (lines[i + 1]! - lines[i]! > lines[k + 1]! - lines[k]! + SAME) k = i;
  const panel = lines[k + 1]! - lines[k]!;
  // Wider than the widest panel: it covers more than one of them, so it goes in the middle of the board.
  return { at: p <= panel + reach ? (lines[k]! + lines[k + 1]! - p) / 2 : (b - p) / 2, met: 0, worst: 0 };
}

/**
 * Lay the pieces of a split template on each other. The lines decide, not the number of pieces: a board goes on the paper whose fold lines run
 * along its own, with the papers of its own group first (a few drawings name the wrong part). What fits nowhere stays alone.
 * `thickness` = of the boards, mm.
 */
export function stackPieces(pieces: readonly PieceDrawing[], thickness = 2): PieceStack[] {
  const reach = reachOf(thickness);
  const byArea = (a: PieceDrawing, b: PieceDrawing) => b.w * b.h - a.w * a.h;
  const boards = pieces.filter((p) => p.kind === "board").sort(byArea);
  const papers = pieces.filter((p) => p.kind === "outside");
  const on = new Map<PieceDrawing, PlacedPiece[]>();
  const free = new Set(boards);
  const lay = (own: boolean) => {
    for (const board of boards) {
      if (!free.has(board)) continue;
      let best: { paper: PieceDrawing; x: number; y: number; worst: number } | null = null;
      for (const paper of papers) {
        const there = on.get(paper) ?? [];
        if (own ? paper.group !== board.group : there.length > 0) continue;
        const spot = onPaper(board, paper, there.map((q) => ({ x: q.x, y: q.y, w: q.piece.w, h: q.piece.h })), reach);
        if (spot && (!best || spot.worst < best.worst)) best = { paper, ...spot };
      }
      if (!best) continue;
      on.set(best.paper, [...(on.get(best.paper) ?? []), { piece: board, x: best.x, y: best.y }]);
      free.delete(board);
    }
  };
  lay(true);
  lay(false);

  const stacks: PieceStack[] = [];
  const stackOf = new Map<PieceDrawing, { stack: PieceStack; place: PlacedPiece }>();
  const add = (list: PlacedPiece[], name: string) => {
    const stack = { name, pieces: list };
    stacks.push(stack);
    for (const place of list) stackOf.set(place.piece, { stack, place });
  };
  for (const [paper, list] of on) add([{ piece: paper, x: 0, y: 0 }, ...list], list[0]!.piece.group);
  for (const board of free) add([{ piece: board, x: 0, y: 0 }], board.group);

  for (const paper of pieces.filter((p) => p.kind === "inside")) {
    let best: { board: PieceDrawing; x: number; y: number; worst: number } | null = null;
    for (const board of boards) {
      if (board.group !== paper.group) continue;
      const x = insideShift(paper, board, 0, reach);
      const y = insideShift(paper, board, 1, reach);
      const worst = x && y ? Math.max(x.worst, y.worst) : Infinity;
      if (x && y && (!best || worst < best.worst)) best = { board, x: x.at, y: y.at, worst };
    }
    const under = best && stackOf.get(best.board);
    if (best && under) under.stack.pieces.push({ piece: paper, x: under.place.x + best.x, y: under.place.y + best.y });
    else add([{ piece: paper, x: 0, y: 0 }], paper.group);
  }
  const placed = new Set(stacks.flatMap((s) => s.pieces.map((q) => q.piece)));
  for (const p of pieces) if (!placed.has(p)) add([{ piece: p, x: 0, y: 0 }], p.group);

  // Stacks first, then the pieces that stand alone; both in the order of the drawing. One piece alone is called by its own name.
  const first = (s: PieceStack) => Math.min(...s.pieces.map((q) => pieces.indexOf(q.piece)));
  return stacks
    .map((s) => (s.pieces.length === 1 ? { ...s, name: s.pieces[0]!.piece.name } : s))
    .sort((a, b) => Number(a.pieces.length === 1) - Number(b.pieces.length === 1) || first(a) - first(b));
}
