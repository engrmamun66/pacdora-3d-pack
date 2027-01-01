import { detectFoldSetup, type FlatDieline, type Vec2 } from "@packaging/dieline-engine";
import { stackPieces, type PieceDrawing } from "@packaging/svg-import";
import { layoutStacks, type StackCell } from "./split-view";

/**
 * The hard boards of a split template, read from its drawing: every board with its panels and folds, laid out as in the Merged view.
 * What the boards make together is worked out in rigid-plan.ts.
 */

/** Cut lines are drawn with small uncut bridges: ends this close (mm) on one line belong together. */
const BRIDGE = 9;

export type Box = { x0: number; y0: number; x1: number; y1: number; w: number; h: number; cx: number; cy: number };
export const boxOf = (pts: readonly Vec2[]): Box => {
  const [xs, ys] = [pts.map((p) => p.x), pts.map((p) => p.y)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
};
export const points = (pts: readonly number[], x = 0, y = 0): Vec2[] => Array.from({ length: pts.length / 2 }, (_, i) => ({ x: pts[2 * i]! + x, y: pts[2 * i + 1]! + y }));

type Lines = PieceDrawing["cut"];

export interface BoardPanel {
  id: string;
  /** Number of its piece in the file. */
  piece: number;
  /** The board it is part of as drawn: what has the same name moves as one. */
  raw: string;
  /** Turned on its paper by so many degrees. */
  turn: number;
  poly: Vec2[];
  holes: Vec2[][];
  /** How much further in the inside face ends, for each edge of `poly` (closeCorners). Absent = the same. */
  inset?: number[];
}
export interface BoardFold {
  id: string;
  a: string;
  b: string;
  line: readonly [number, number, number, number];
  /** Not a fold in a board: the paper folds between two boards here. */
  joint?: true;
  /** The drawing has the inside of the box here: the paper around the boards folds one board further out. Absent = it has the outside. */
  inside?: true;
}
/** One board that folds, or several that the paper around them joins. */
export interface Board {
  group: string;
  panels: BoardPanel[];
  folds: BoardFold[];
  /** The paper it was put on, and where the middle of each of its boards lies on that paper. Absent = it lies as the Merged view has it. */
  on?: { paper: number; spots: Record<string, Vec2> };
}

/** The open cut lines with their small bridges closed, so that the waste in the corners of a tray comes off its walls. */
export function closeBridges(cut: Lines): Lines {
  const out = cut.filter((l) => l.closed);
  const straight: { axis: 0 | 1; at: number; from: number; to: number }[] = [];
  for (const l of cut) {
    if (l.closed) continue;
    for (let i = 0; i + 3 < l.pts.length; i += 2) {
      const [x1, y1, x2, y2] = l.pts.slice(i, i + 4) as [number, number, number, number];
      if (Math.abs(x1 - x2) < 0.05) straight.push({ axis: 0, at: x1, from: Math.min(y1, y2), to: Math.max(y1, y2) });
      else if (Math.abs(y1 - y2) < 0.05) straight.push({ axis: 1, at: y1, from: Math.min(x1, x2), to: Math.max(x1, x2) });
      else out.push({ closed: false, pts: [x1, y1, x2, y2] });
    }
  }
  const joined: typeof straight = [];
  for (const s of straight.sort((a, b) => a.axis - b.axis || a.at - b.at || a.from - b.from)) {
    const before = joined.find((q) => q.axis === s.axis && Math.abs(q.at - s.at) < 0.1 && s.from - q.to <= BRIDGE);
    if (before) before.to = Math.max(before.to, s.to);
    else joined.push({ ...s });
  }
  for (const s of joined) out.push({ closed: false, pts: s.axis === 0 ? [s.at, s.from, s.at, s.to] : [s.from, s.at, s.to, s.at] });
  return out;
}

/** The panels and folds of one piece, from its own corner. */
export interface PieceBoards {
  panels: { id: string; polygon: readonly number[] }[];
  folds: { id: string; a: string; b: string; line: readonly number[] }[];
}

/** Read the panels of every hard board. The slow part, and the numbers of the panels come from it: it is done once, at the size of the file. */
export function readBoards(pieces: readonly PieceDrawing[]): (PieceBoards | null)[] {
  return pieces.map((piece, index) => {
    if (piece.kind !== "board") return null;
    const id = (of: string) => `${index + 1}-${of}`;
    try {
      const flat: FlatDieline = { cut: closeBridges(piece.cut), crease: piece.crease, bleed: [], guide: [] };
      let { setup } = detectFoldSetup(flat);
      // What is loose around a floor with four walls is the waste of its corners. Any other piece can hold boards that are cut apart.
      const folds = new Map<string, number>();
      for (const h of setup.hinges) for (const p of [h.parentId, h.childId]) folds.set(p, (folds.get(p) ?? 0) + 1);
      if (Math.max(0, ...folds.values()) < 4) {
        setup = detectFoldSetup(flat, { everyPanel: true }).setup;
        // A notch for a finger or a magnet is cut out of its board; it is not a board itself.
        const area = (p: { polygon: readonly number[] }) => { const b = boxOf(points(p.polygon)); return b.w * b.h; };
        const least = Math.max(...setup.panels.map(area)) * 0.04;
        const joined = new Set(setup.hinges.flatMap((h) => [h.parentId, h.childId]));
        setup = { ...setup, panels: setup.panels.filter((p) => joined.has(p.id) || area(p) > least) };
      }
      return {
        panels: setup.panels.map((p) => ({ id: id(p.id), polygon: p.polygon })),
        folds: setup.hinges.map((h) => ({ id: id(h.id), a: id(h.parentId), b: id(h.childId), line: h.line })),
      };
    } catch {
      return null; // A board that cannot be read is left out, like one that has no place.
    }
  });
}

export const foldsOf = (b: Board, id: string) => b.folds.filter((f) => f.a === id || f.b === id);
export const panelIn = (b: Board, id: string) => b.panels.find((p) => p.id === id)!;
export const boardBox = (b: Board) => boxOf(b.panels.flatMap((p) => p.poly));

/** A paper as it lies in the layout: its number in the file, and its corner. */
export interface PaperPlace {
  piece: number;
  x: number;
  y: number;
}

export interface BoardLayout {
  cells: StackCell[];
  boards: Board[];
  /** Middles of the small holes (for magnets). */
  marks: Vec2[];
}

/** Every board of the drawing with its folds, where the Merged view has it. `read` = readBoards(), with the points already moved to this size. */
export function layBoards(pieces: readonly PieceDrawing[], thickness: number, read: readonly (PieceBoards | null)[]): BoardLayout {
  const { cells } = layoutStacks(stackPieces(pieces, thickness));
  const boards: Board[] = [];
  const marks: Vec2[] = [];
  for (const c of cells) {
    const [dx, dy] = [c.x - c.box.x, c.y - c.box.y];
    const papers = c.stack.pieces.filter((q) => q.piece.kind === "outside");
    const open = papers.flatMap((q) => q.piece.cut.filter((l) => l.closed).map((l) => boxOf(points(l.pts, q.x + dx, q.y + dy))).filter((b) => b.w < q.piece.w * 0.8));
    for (const q of c.stack.pieces) {
      if (q.piece.kind !== "board") continue;
      const index = pieces.indexOf(q.piece);
      const [x, y] = [q.x + dx, q.y + dy];
      const loops = q.piece.cut.filter((l) => l.closed).map((l) => points(l.pts, x, y));
      for (const b of loops.map(boxOf)) if (b.w < q.piece.w * 0.3 && b.h < q.piece.h * 0.3) marks.push({ x: b.cx, y: b.cy });
      const own = read[index];
      if (!own) continue;
      // A hole counts when the paper over it has it too.
      const holes = loops.filter((h) => open.some((o) => { const b = boxOf(h); return Math.hypot(o.cx - b.cx, o.cy - b.cy) < 4 && Math.abs(o.w - b.w) < 8; }));
      const panels = own.panels.map((p): BoardPanel => {
        const poly = points(p.polygon, x, y);
        const b = boxOf(poly);
        return { id: p.id, piece: index, raw: p.id, turn: 0, poly, holes: holes.filter((h) => { const o = boxOf(h); return o.x0 > b.x0 + 0.5 && o.x1 < b.x1 - 0.5 && o.y0 > b.y0 + 0.5 && o.y1 < b.y1 - 0.5; }) };
      });
      const folds = own.folds.map((f): BoardFold => ({ id: f.id, a: f.a, b: f.b, line: [f.line[0]! + x, f.line[1]! + y, f.line[2]! + x, f.line[3]! + y] }));
      // A piece can hold several boards: panels that no fold joins.
      const seen = new Set<string>();
      for (const first of panels) {
        if (seen.has(first.id)) continue;
        const mine = new Set([first.id]);
        for (let n = 0; n !== mine.size; ) {
          n = mine.size;
          for (const f of folds) if (mine.has(f.a) || mine.has(f.b)) mine.add(f.a).add(f.b);
        }
        mine.forEach((p) => seen.add(p));
        boards.push({ group: q.piece.group, panels: panels.filter((p) => mine.has(p.id)).map((p) => ({ ...p, raw: first.id })), folds: folds.filter((f) => mine.has(f.a)) });
      }
    }
  }
  return { cells, boards, marks };
}

/** A board (or some of its panels) somewhere else: `to` moves every point. */
const movedBoard = (b: Board, to: (p: Vec2) => Vec2): Board => ({
  ...b,
  panels: b.panels.map((p) => ({ ...p, poly: p.poly.map(to), holes: p.holes.map((h) => h.map(to)) })),
  folds: b.folds.map((f) => {
    const [a, c] = [to({ x: f.line[0], y: f.line[1] }), to({ x: f.line[2], y: f.line[3] })];
    return { ...f, line: [a.x, a.y, c.x, c.y] as const };
  }),
});

/** A straight line along an axis: 0 = upright, at an x; 1 = level, at a y. */
interface Straight {
  axis: 0 | 1;
  at: number;
  from: number;
  to: number;
}
const straightLines = (lines: Lines, x: number, y: number): Straight[] =>
  lines.flatMap(({ pts, closed }) => {
    const p = points(pts, x, y);
    return (closed ? p : p.slice(0, -1)).flatMap((a, i): Straight[] => {
      const b = p[(i + 1) % p.length]!;
      if (Math.abs(a.x - b.x) < 0.05) return [{ axis: 0, at: a.x, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y) }];
      return Math.abs(a.y - b.y) < 0.05 ? [{ axis: 1, at: a.y, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) }] : [];
    });
  });
const overlap = (a: { from: number; to: number }, b: { from: number; to: number }) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from));

/** A paper folds up to this far (mm) from the edge of its board. */
const NEXT_TO = 1.7;

/** Where on a paper a board lies: the shift that puts most of its edges and folds on lines of the paper. `fits` = how much of them (0..1). */
function spotOn(board: Board, paper: readonly Straight[], taken: readonly Box[]): { dx: number; dy: number; fits: number } | null {
  const own = board.panels.flatMap((p): Straight[] => {
    const b = boxOf(p.poly);
    return [{ axis: 0, at: b.x0, from: b.y0, to: b.y1 }, { axis: 0, at: b.x1, from: b.y0, to: b.y1 }, { axis: 1, at: b.y0, from: b.x0, to: b.x1 }, { axis: 1, at: b.y1, from: b.x0, to: b.x1 }];
  });
  const all = boardBox(board);
  const places = (axis: 0 | 1) => [...new Set(paper.filter((s) => s.axis === axis).map((s) => Math.round(s.at * 5) / 5))];
  const shifts = (axis: 0 | 1, ...edges: number[]) => [...new Set(places(axis).flatMap((p) => edges.map((e) => Math.round((p - e) * 5) / 5)))];
  const total = own.reduce((sum, s) => sum + s.to - s.from, 0);
  const judge = (dx: number, dy: number) => {
    let met = 0;
    const off: [number[], number[]] = [[], []];
    for (const s of own) {
      const [at, along] = s.axis === 0 ? [s.at + dx, dy] : [s.at + dy, dx];
      const near = paper.filter((p) => p.axis === s.axis && Math.abs(p.at - at) <= NEXT_TO);
      const covered = Math.min(s.to - s.from, near.reduce((sum, p) => sum + overlap({ from: s.from + along, to: s.to + along }, p), 0));
      if (covered < 1) continue;
      met += covered;
      off[s.axis].push(near.reduce((a, b) => (Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a)).at - at);
    }
    return { fits: met / total, off };
  };
  let best: { dx: number; dy: number; fits: number; cost: number } | null = null;
  for (const dx of shifts(0, all.x0, all.x1)) {
    for (const dy of shifts(1, all.y0, all.y1)) {
      if (taken.some((t) => board.panels.some((p) => { const b = boxOf(p.poly); return overlap({ from: b.x0 + dx, to: b.x1 + dx }, { from: t.x0, to: t.x1 }) > 2.6 && overlap({ from: b.y0 + dy, to: b.y1 + dy }, { from: t.y0, to: t.y1 }) > 2.6; }))) continue;
      const { fits, off } = judge(dx, dy);
      const wrong = [...off[0], ...off[1]].reduce((sum, v) => sum + Math.abs(v), 0) / Math.max(1, off[0].length + off[1].length);
      const cost = -fits + wrong * 0.03 + Math.hypot(dx, dy) * 1e-6;
      if (best && cost >= best.cost) continue;
      // The middle between its lines.
      const middle = (list: number[]) => (list.length > 0 ? (Math.min(...list) + Math.max(...list)) / 2 : 0);
      best = { dx: dx + middle(off[0]), dy: dy + middle(off[1]), fits, cost };
    }
  }
  return best;
}

/** How much of the edges of a board must lie on lines of a paper to belong there. */
const ENOUGH = 0.6;

const paperLines = (pieces: readonly PieceDrawing[], paper: PaperPlace): Straight[] => {
  const p = pieces[paper.piece]!;
  return [...straightLines(p.cut, paper.x, paper.y), ...straightLines(p.crease, paper.x, paper.y)];
};

/** Put boards on a paper, the biggest first. Null when one of them fits nowhere on it. */
export function putOnPaper(boards: readonly Board[], pieces: readonly PieceDrawing[], paper: PaperPlace, taken: readonly Box[] = []): Board[] | null {
  const lines = paperLines(pieces, paper);
  const used = [...taken];
  const out = new Map<Board, Board>();
  const size = (b: Board) => b.panels.reduce((sum, p) => sum + boxOf(p.poly).w * boxOf(p.poly).h, 0);
  for (const b of [...boards].sort((a, c) => size(c) - size(a))) {
    const at = spotOn(b, lines, used);
    if (!at || at.fits < ENOUGH) return null;
    const there = movedBoard(b, (p) => ({ x: p.x + at.dx, y: p.y + at.dy }));
    used.push(...there.panels.map((p) => boxOf(p.poly)));
    out.set(b, there);
  }
  return boards.map((b) => out.get(b)!);
}

type Edge = { axis: 0 | 1; at: number; from: number; to: number };
/** The edges of two panels that lie next to each other: the right (lower) one of the first, the left (upper) one of the second. */
function facing(a: BoardPanel, b: BoardPanel): { gap: number; along: number; short: number; edges: [Edge, Edge]; panels: [BoardPanel, BoardPanel] }[] {
  const [p, q] = [boxOf(a.poly), boxOf(b.poly)];
  const pair = (axis: 0 | 1, first: BoardPanel, second: BoardPanel, f: Box, g: Box) => {
    const edges: [Edge, Edge] = axis === 0 ? [{ axis, at: f.x1, from: f.y0, to: f.y1 }, { axis, at: g.x0, from: g.y0, to: g.y1 }] : [{ axis, at: f.y1, from: f.x0, to: f.x1 }, { axis, at: g.y0, from: g.x0, to: g.x1 }];
    return { gap: edges[1].at - edges[0].at, along: overlap(edges[0], edges[1]), short: Math.min(...edges.map((e) => e.to - e.from)), edges, panels: [first, second] as [BoardPanel, BoardPanel] };
  };
  return [pair(0, a, b, p, q), pair(0, b, a, q, p), pair(1, a, b, p, q), pair(1, b, a, q, p)];
}

/** Make two panels meet in the middle of the gap between them, where the paper folds. Changes their outlines. */
function meet(a: BoardPanel, b: BoardPanel, thickness: number): BoardFold["line"] {
  const { edges, panels } = facing(a, b).filter((f) => f.along > 0.5 * f.short).reduce((p, q) => (Math.abs(q.gap) < Math.abs(p.gap) ? q : p));
  const at = (edges[0].at + edges[1].at) / 2;
  const [lo, hi] = [Math.max(edges[0].from, edges[1].from), Math.min(edges[0].to, edges[1].to)];
  const key = edges[0].axis === 0 ? "x" : "y";
  // The edge can have small fingers as deep as the board is thick.
  panels.forEach((p, i) => (p.poly = tidy(p.poly.map((v) => (Math.abs(v[key] - edges[i]!.at) <= thickness + 0.6 ? { ...v, [key]: at } : v)))));
  return key === "x" ? [at, lo, at, hi] : [lo, at, hi, at];
}

/**
 * Two boards that lie next to each other on one paper are joined by it: the paper folds in the gap between them. Both are made longer up to
 * the middle of that gap, so they meet there like two panels of one board.
 */
export function joinBoards(boards: readonly Board[], paper: PaperPlace, thickness: number): Board[] {
  const most = 2 * thickness + 3.5;
  const next = boards.map((b) => ({ ...b, panels: b.panels.map((p) => ({ ...p })) }));
  const pairs = next.flatMap((a, i) => next.slice(i + 1).flatMap((b, k) => a.panels.flatMap((p) => b.panels.flatMap((q) => facing(p, q).filter((f) => f.gap > -1 && f.gap < most && f.along > 0.6 * f.short && f.along > 10).map((f) => ({ ...f, boards: [i, i + 1 + k] as const, p, q }))))));
  const joints: BoardFold[] = [];
  const group = boards.map((_, i) => i);
  for (const { boards: [i, k], p, q } of pairs.sort((a, b) => b.along - a.along)) {
    const [to, from] = [group[i]!, group[k]!];
    if (from === to) continue;
    joints.push({ id: `${p.id}+${q.id}`, a: p.id, b: q.id, line: meet(p, q, thickness), joint: true });
    group.forEach((g, n) => g === from && (group[n] = to));
  }
  return [...new Set(group)].map((g) => {
    const mine = next.filter((_, i) => group[i] === g);
    const panels = mine.flatMap((b) => b.panels);
    const ids = new Set(panels.map((p) => p.id));
    const before = boards.filter((_, i) => group[i] === g).flatMap((b) => b.panels);
    const spots = Object.fromEntries([...new Set(before.map((p) => p.raw))].map((raw) => {
      const b = boxOf(before.filter((p) => p.raw === raw).flatMap((p) => p.poly));
      return [raw, { x: b.cx - paper.x, y: b.cy - paper.y }];
    }));
    return { group: mine[0]!.group, panels, folds: [...mine.flatMap((b) => b.folds), ...joints.filter((f) => ids.has(f.a))], on: { paper: paper.piece, spots } };
  });
}

/** An outline without double points and points in the middle of a straight edge. */
export function tidy(poly: readonly Vec2[]): Vec2[] {
  const points = poly.filter((p, i) => Math.hypot(p.x - poly[(i + poly.length - 1) % poly.length]!.x, p.y - poly[(i + poly.length - 1) % poly.length]!.y) > 0.01);
  return points.filter((p, i) => {
    const [a, b] = [points[(i + points.length - 1) % points.length]!, points[(i + 1) % points.length]!];
    return Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) > 0.01 * Math.hypot(b.x - a.x, b.y - a.y);
  });
}

/** Where a paper lies in the layout. */
export function placeOf(cells: readonly StackCell[], pieces: readonly PieceDrawing[], piece: number): PaperPlace {
  for (const c of cells) for (const q of c.stack.pieces) if (q.piece === pieces[piece]) return { piece, x: q.x + c.x - c.box.x, y: q.y + c.y - c.box.y };
  return { piece, x: 0, y: 0 };
}

/** So far (mm) next to a fold of a board its paper can fold: the thickness of the board and a little room. */
const BESIDE_FOLD = 5;

/**
 * Which of its folds have the inside of the box, which the outside (`BoardFold.inside`). The paper around the boards says it: it goes around
 * the outside, so it folds on the line when the drawing has the outside, and one board further when it has the inside. The gap between two
 * boards on one paper is the outside, and so is a fold no paper says anything about: that is how most of these files are drawn.
 */
export function markSides(board: Board, { cells }: BoardLayout, pieces: readonly PieceDrawing[], thickness: number): Board {
  const own = new Set(board.panels.map((p) => p.piece));
  const cell = cells.find((c) => c.stack.pieces.some((q) => own.has(pieces.indexOf(q.piece))));
  const papers = board.on ? [board.on.paper] : (cell?.stack.pieces ?? []).filter((q) => q.piece.kind === "outside").map((q) => pieces.indexOf(q.piece));
  const creases = papers.flatMap((i) => { const at = placeOf(cells, pieces, i); return straightLines(pieces[i]!.crease, at.x, at.y); });
  const folds = board.folds.map(({ inside: _, ...f }): BoardFold => {
    void _;
    if (f.joint) return f;
    const [x1, y1, x2, y2] = f.line;
    const axis = Math.abs(x1 - x2) < Math.abs(y1 - y2) ? 0 : 1;
    const [at, along] = axis === 0 ? [x1, { from: Math.min(y1, y2), to: Math.max(y1, y2) }] : [y1, { from: Math.min(x1, x2), to: Math.max(x1, x2) }];
    const off = creases.filter((c) => c.axis === axis && overlap(c, along) > 0.5 * (along.to - along.from)).map((c) => Math.abs(c.at - at)).filter((d) => d < BESIDE_FOLD);
    const inside = off.length > 0 && Math.min(...off) >= thickness / 2;
    return inside ? { ...f, inside: true } : f;
  });
  return { ...board, folds };
}

/**
 * The boards on their papers. Boards of one piece can lie further apart on it than on their paper, and some are drawn away from their
 * paper: those are put where the paper folds around them.
 */
export function settleBoards({ cells, boards }: BoardLayout, pieces: readonly PieceDrawing[]): { paper: PaperPlace | null; boards: Board[] }[] {
  const numbers = cells.map((c) => c.stack.pieces.map((q) => pieces.indexOf(q.piece)));
  const cellOf = (b: Board) => numbers.findIndex((list) => list.includes(b.panels[0]!.piece));
  const paperIn = (cell: number) => numbers[cell]!.find((i) => pieces[i]!.kind === "outside");
  const out: { paper: PaperPlace | null; boards: Board[] }[] = [];
  const done = new Set<Board>();
  cells.forEach((c, i) => {
    const number = paperIn(i);
    if (number === undefined) return;
    const paper = placeOf(cells, pieces, number);
    const here = boards.filter((b) => cellOf(b) === i);
    const group = pieces[number]!.group;
    const mine = here.length > 0 ? here : boards.filter((b) => b.group === group && !done.has(b) && paperIn(cellOf(b)) === undefined);
    const apart = here.length > 0 ? here.length > c.stack.pieces.filter((q) => q.piece.kind === "board").length : mine.length > 1;
    const next = apart ? putOnPaper(mine, pieces, paper) : null;
    if (here.length === 0 && !next) return;
    mine.forEach((b) => done.add(b));
    out.push({ paper, boards: next ?? mine });
  });
  const loose = boards.filter((b) => !done.has(b));
  return loose.length > 0 ? [...out, { paper: null, boards: loose }] : out;
}

const quarter = (p: Vec2, deg: number): Vec2 => (deg === 0 ? p : deg === 90 ? { x: -p.y, y: p.x } : deg === 180 ? { x: -p.x, y: -p.y } : { x: p.y, y: -p.x });

/**
 * A board of the plan (made at the size of the file) at the size of `layout`. Boards that were put on a paper go where that paper has
 * them at this size: `onPaper` gives the new place of a point of the paper.
 */
export function boardAt(board: Board, { cells, boards }: BoardLayout, pieces: readonly PieceDrawing[], thickness: number, onPaper: (paper: number, p: Vec2) => Vec2): Board {
  const drawn = new Map(boards.flatMap((b) => b.panels.map((p) => [p.id, p] as const)));
  const lines = new Map(boards.flatMap((b) => b.folds.map((f) => [f.id, f.line] as const)));
  if (!board.on) return { ...board, panels: board.panels.map((p) => ({ ...drawn.get(p.id)! })), folds: board.folds.map((f) => ({ ...f, line: lines.get(f.id)! })) };
  const { paper, spots } = board.on;
  const place = placeOf(cells, pieces, paper);
  const moves = new Map(Object.entries(spots).map(([raw, spot]) => {
    const mine = board.panels.filter((p) => p.raw === raw);
    const deg = mine[0]!.turn;
    const box = boxOf(mine.flatMap((p) => drawn.get(p.id)!.poly.map((v) => quarter(v, deg))));
    const to = onPaper(paper, spot);
    const [dx, dy] = [place.x + to.x - box.cx, place.y + to.y - box.cy];
    return [raw, (v: Vec2): Vec2 => { const q = quarter(v, deg); return { x: q.x + dx, y: q.y + dy }; }] as const;
  }));
  const panels = board.panels.map((p): BoardPanel => { const [now, move] = [drawn.get(p.id)!, moves.get(p.raw)!]; return { ...p, poly: now.poly.map(move), holes: now.holes.map((h) => h.map(move)) }; });
  const byId = new Map(panels.map((p) => [p.id, p]));
  const folds = board.folds.map((f): BoardFold => {
    if (f.joint) return { ...f, line: meet(byId.get(f.a)!, byId.get(f.b)!, thickness) };
    const [move, l] = [moves.get(byId.get(f.a)!.raw)!, lines.get(f.id)!];
    const [a, b] = [move({ x: l[0], y: l[1] }), move({ x: l[2], y: l[3] })];
    return { ...f, line: [a.x, a.y, b.x, b.y] };
  });
  return { ...board, panels, folds };
}
