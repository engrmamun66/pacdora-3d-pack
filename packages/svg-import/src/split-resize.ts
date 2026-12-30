import type { FlatDielineData } from "./output";
import { type Area, type PieceDrawing, type SheetPiece, pieceDrawings } from "./pieces";
import { stackPieces } from "./stacks";
import type { ImportedDieline } from "./types";

/**
 * Other sizes of a split template. Its file holds one size only, but every stretch of a board or paper between two fold lines is one of the
 * three sizes of the box plus a few millimetres: a cover is the length + 6, its spine the height + 5.5, a paper the board + 0.7. Here each
 * stretch is matched with its size once. A new size then makes the stretch longer; corners, glue flaps, holes and turn-ins keep their form.
 */

/** Length, width and height from fold to fold, as drawn in the file, and the thickness of the board. Millimetres. */
export interface BoxSize {
  length: number;
  width: number;
  height: number;
  thickness: number;
}

type Lines = PieceDrawing["cut"];
type Axis = 0 | 1;

/** How many millimetres a stretch grows when a size grows by one. */
interface Growth {
  length: number;
  width: number;
  height: number;
  thickness: number;
}
type Size = "length" | "width" | "height";

interface Span {
  from: number;
  to: number;
  grow: Growth;
  /** The one size it is, or null for a fixed stretch or the thickness. */
  of: Size | null;
}

/** One closed outline of a piece with everything drawn on it, from its own top left corner. A piece can hold two (a pair of frames). */
interface Part {
  x: number;
  y: number;
  w: number;
  h: number;
  /** The outline with its bleed, in the same frame. */
  area: Area;
  cut: Lines;
  crease: Lines;
  bleed: Lines;
  spans: [Span[], Span[]];
  /** Places between the fold lines where something is drawn. */
  breaks: [number[], number[]];
}

export interface SplitPlan {
  /** As drawn. */
  size: BoxSize;
  /** Do the walls stand on the fold lines (the box is as big outside as from fold to fold), or outside them (as big inside)? */
  walls: "on" | "outside";
  /** The smallest length, width and height: every stretch must stay, and a shallow lid keeps its own height. */
  least: { length: number; width: number; height: number };
  /** Number of the tray whose floor is the length by the width, or null. */
  tray: number | null;
  pieces: { piece: SheetPiece; parts: Part[] }[];
}

const FIXED: Growth = { length: 0, width: 0, height: 0, thickness: 0 };
const NEAR = 0.05;
/** Colour of the size arrows in the files. */
const ARROWS = "#731eff";

const axisOf = (pts: readonly number[], axis: Axis) => pts.filter((_, i) => i % 2 === axis);
const areaOf = (lines: Lines): Area => {
  const xs = lines.flatMap((l) => axisOf(l.pts, 0));
  const ys = lines.flatMap((l) => axisOf(l.pts, 1));
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

/** Length, width and height as the size arrows of the file show them (in that order: length, height, width), or null when it has none. */
export function arrowSizes(d: ImportedDieline): Omit<BoxSize, "thickness"> | null {
  const colours = new Set(d.styles.filter((s) => s.stroke?.toLowerCase() === ARROWS).map((s) => s.key));
  // An arrow starts and ends with a short line across it.
  const ticks = d.paths.flatMap(({ style, closed, pts }) => {
    if (!colours.has(style) || closed || pts.length !== 4) return [];
    const [x1, y1, x2, y2] = pts as [number, number, number, number];
    if (Math.abs(x1 - x2) < NEAR) return [{ axis: 0, at: x1, from: Math.min(y1, y2), to: Math.max(y1, y2) }];
    return Math.abs(y1 - y2) < NEAR ? [{ axis: 1, at: y1, from: Math.min(x1, x2), to: Math.max(x1, x2) }] : [];
  });
  const found: number[] = [];
  for (let i = 0; i + 1 < ticks.length; i++) {
    const [a, b] = [ticks[i]!, ticks.slice(i + 1).find((t) => t.axis === ticks[i]!.axis && Math.abs(t.from - ticks[i]!.from) < NEAR && Math.abs(t.to - ticks[i]!.to) < NEAR && Math.abs(t.at - ticks[i]!.at) > 1)];
    if (!b) continue;
    found.push(Math.round(Math.abs(a.at - b.at) * 100) / 100);
    i = ticks.indexOf(b);
  }
  if (found.length !== 3) return null;
  const [length, height, width] = found as [number, number, number];
  return width <= 10 ? { length, width: height, height: width } : { length, width, height };
}

/** Places along an axis with straight lines across it that are together at least `share` of the part long. */
function linesAcross(lines: Lines, axis: Axis, across: number, share: number): number[] {
  const at: { v: number; length: number }[] = [];
  for (const { pts, closed } of lines) {
    const n = pts.length / 2;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const j = (i + 1) % n;
      const v = pts[2 * i + axis]!;
      if (Math.abs(v - pts[2 * j + axis]!) > NEAR) continue;
      const length = Math.abs(pts[2 * i + 1 - axis]! - pts[2 * j + 1 - axis]!);
      const same = at.find((q) => Math.abs(q.v - v) < NEAR);
      if (same) same.length += length;
      else at.push({ v, length });
    }
  }
  return at.filter((q) => q.length >= across * share).map((q) => q.v);
}

const distinct = (at: number[], near = NEAR) => at.sort((a, b) => a - b).filter((v, i, list) => i === 0 || v - list[i - 1]! > near);

/** The places where a part folds or is cut right through, with both its ends. */
const foldPlaces = (p: Pick<Part, "cut" | "crease" | "w" | "h">, axis: Axis): number[] => {
  const [size, across] = axis === 0 ? [p.w, p.h] : [p.h, p.w];
  return distinct([0, size, ...linesAcross(p.crease, axis, across, 0.05), ...linesAcross(p.cut.filter((l) => !l.closed), axis, across, 0.95)].map((v) => (v < NEAR ? 0 : v > size - NEAR ? size : v)));
};

/** Sort a piece into its closed outlines. */
function partsOf(piece: PieceDrawing): Omit<Part, "spans" | "breaks">[] {
  const loops = piece.cut.filter((l) => l.closed).map((l) => areaOf([l])).sort((a, b) => b.w * b.h - a.w * a.h);
  const inside = (a: Area, b: Area) => a.x >= b.x - NEAR && a.y >= b.y - NEAR && a.x + a.w <= b.x + b.w + NEAR && a.y + a.h <= b.y + b.h + NEAR;
  const outer = loops.filter((a, i) => !loops.some((b, j) => j < i && inside(a, b)));
  const far = (l: Lines[number], o: Area) => {
    const a = areaOf([l]);
    return Math.hypot(Math.max(0, o.x - a.x - a.w / 2, a.x + a.w / 2 - o.x - o.w), Math.max(0, o.y - a.y - a.h / 2, a.y + a.h / 2 - o.y - o.h));
  };
  return (outer.length > 0 ? outer : [{ x: 0, y: 0, w: piece.w, h: piece.h }]).map((o, i, all) => {
    const mine = (lines: Lines) => lines.filter((l) => all.reduce((best, b, k) => (far(l, b) < far(l, all[best]!) - NEAR ? k : best), 0) === i).map((l) => ({ closed: l.closed, pts: l.pts.map((v, k) => v - (k % 2 ? o.y : o.x)) }));
    const [cut, crease, bleed] = [mine(piece.cut), mine(piece.crease), mine(piece.bleed)];
    return { x: o.x, y: o.y, w: o.w, h: o.h, cut, crease, bleed, area: areaOf([...cut, ...crease, ...bleed]) };
  });
}

/** What a stretch can be: so many times a size, a sum of heights, the thickness, or fixed. Cheaper = more likely. */
interface Guess {
  grow: Growth;
  of: Size | null;
  cost: number;
}
const only = (key: keyof Growth, times = 1): Growth => ({ ...FIXED, [key]: times });
const SIZES: readonly Size[] = ["length", "width", "height"];

interface Place {
  axis: Axis;
  board: boolean;
  /** At the outer edge of the part. */
  end: boolean;
  /** At the outer edge, next to the narrow stretch a paper has where it turns around the edge of a board. */
  turnIn: boolean;
  /** How many stretches the axis has. */
  count: number;
}

/** Some papers have a narrow stretch across the edge of a board where it is cut at 45 degrees: how many times the thickness it is, or 0. */
const slantOf = (v: number, t: number) => [Math.SQRT2, Math.SQRT1_2].find((q) => Math.abs(v - t * q) < 0.02) ?? 0;

function guesses(v: number, size: BoxSize, at: Place, sums: readonly { value: number; grow: Growth }[]): Guess[] {
  const t = size.thickness;
  if (at.turnIn && v <= 33) return [{ grow: FIXED, of: null, cost: 0 }];
  const out: Guess[] = [{ grow: FIXED, of: null, cost: v <= 5 ? 0.3 : at.board ? 18 : v > 33 ? 15 : at.end ? 5 : 12 }];
  if (!at.board && slantOf(v, t) > 0) out.push({ grow: only("thickness", slantOf(v, t)), of: null, cost: 0 });
  else if (at.board ? Math.abs(v - t) < NEAR : v > t - 0.35 && v < t + 1.5) out.push({ grow: only("thickness"), of: null, cost: Math.abs(v - t) / 2 });
  SIZES.forEach((key, k) => {
    const off = v - size[key];
    // Equal sizes: the length runs across the sheet and the width down, the back of a sleeve lies on its side, as in all the files.
    const usual = 0.05 * (at.axis === 1 ? [2, 0, 1] : at.count === 1 ? [0, 2, 1] : [0, 1, 2])[k]!;
    // The last panel of the paper around a sleeve, over the edge of its back.
    const back = !at.board && at.end && key === "height" && off > 5 && off < 7;
    if (off > -17 && off < 15 && v > 5) out.push({ grow: only(key), of: key, cost: (back ? 2.5 : Math.abs(off)) + usual });
    else if (key === "height" && Math.abs(off) < 1.5) out.push({ grow: only(key), of: key, cost: Math.abs(off) });
    // Without folds along the other sizes: a neck that is higher than the box, a sleeve that is open at the front.
    if (at.board && at.count === 1 && off > -40 && off < 60) out.push({ grow: only(key), of: key, cost: 5 + Math.abs(off) / 10 + usual });
    if ((at.board || v > 35) && v - size[key] / 2 > (at.board ? -4.5 : -2.5) && v - size[key] / 2 < 4.5) out.push({ grow: only(key, 0.5), of: key, cost: 3 + Math.abs(v - size[key] / 2) + (key === "height" ? 0 : usual + 0.05) });
    // A paper that runs over the hinge from one tray to the next.
    if (!at.board && at.end && key === "height" && Math.abs(v - size[key] * 2) < 5) out.push({ grow: only(key, 2), of: key, cost: 6 + Math.abs(v - size[key] * 2) });
    if (at.count > 4 && at.end) for (const q of [0.25, 0.75]) if (Math.abs(v - size[key] * q) < 2.5) out.push({ grow: only(key, q), of: key, cost: 5 + Math.abs(v - size[key] * q) });
  });
  for (const s of sums) if (v - s.value > -3 && v - s.value < 12) out.push({ grow: s.grow, of: "height", cost: 3 + Math.abs(v - s.value) / 2 });
  return out;
}

type Reading = { cost: number; list: Guess[] };

/** The cheapest ways to read all the stretches of an axis, by the sizes they use (a bit for each). Two panels next to each other are never the same size. */
function readAxis(at: readonly number[], options: readonly Guess[][], cuts: readonly number[], size: BoxSize): Map<number, Reading> {
  let paths: (Reading & { last: Size | null; used: number })[] = [{ last: null, used: 0, cost: 0, list: [] }];
  for (let i = 0; i + 1 < at.length; i++) {
    const next: typeof paths = [];
    for (const p of paths) {
      for (const g of options[i]!) {
        // The paper turns around the edge of a board there: the same wall follows, from its other side. The same goes for two boards.
        const turn = (g.grow.thickness > 0 && g.of === null) || cuts.some((c) => Math.abs(c - at[i + 1]!) < NEAR);
        const thin = at[i + 1]! - at[i]! <= 5 && g.of === null;
        const q = { last: turn ? null : thin ? p.last : g.of, used: g.of && size[g.of] > 10 ? p.used | (1 << SIZES.indexOf(g.of)) : p.used, cost: p.cost + g.cost + (g.of !== null && g.of === p.last ? 10 : 0), list: [...p.list, g] };
        const same = next.findIndex((n) => n.last === q.last && n.used === q.used);
        if (same < 0) next.push(q);
        else if (q.cost < next[same]!.cost) next[same] = q;
      }
    }
    paths = next;
  }
  const best = new Map<number, Reading>();
  for (const p of paths) if (!best.has(p.used) || p.cost < best.get(p.used)!.cost) best.set(p.used, p);
  return best;
}

/** Both axes of a part together: a panel is never as long as it is wide, so what runs across does not run down too. */
function readPart(part: Omit<Part, "spans" | "breaks">, size: BoxSize, board: boolean, sums: readonly { value: number; grow: Growth }[], known: readonly [Known[], Known[]]): [Span[], Span[]] {
  const axes = ([0, 1] as const).map((axis) => {
    const at = foldPlaces(part, axis);
    const n = at.length - 1;
    const strip = (i: number) => i >= 0 && i < n && at[i + 1]! - at[i]! <= 3.6;
    const options = Array.from({ length: n }, (_, i): Guess[] => {
      const same = known[axis].find((k) => Math.abs(k.from - at[i]!) < NEAR && Math.abs(k.to - at[i + 1]!) < NEAR);
      if (same) return [{ grow: same.grow, of: same.of, cost: 0 }];
      const end = i === 0 || i === n - 1;
      return guesses(at[i + 1]! - at[i]!, size, { axis, board, end, turnIn: !board && ((i === 0 && strip(1)) || (i === n - 1 && strip(n - 2))), count: n }, sums);
    });
    return { at, read: readAxis(at, options, linesAcross(part.cut.filter((l) => !l.closed), axis, axis === 0 ? part.h : part.w, 0.95), size) };
  });
  let best: { cost: number; lists: [Guess[], Guess[]] } | null = null;
  for (const [a, x] of axes[0]!.read) {
    for (const [b, y] of axes[1]!.read) {
      const flat = x.list.length === 1 && y.list.length === 1;
      const cost = x.cost + y.cost + [10, 10, flat ? 10 : 2].reduce((sum, c, k) => sum + (a & b & (1 << k) ? c : 0), 0);
      if (!best || cost < best.cost) best = { cost, lists: [x.list, y.list] };
    }
  }
  return ([0, 1] as const).map((axis) => best!.lists[axis].map((g, i): Span => ({ from: axes[axis]!.at[i]!, to: axes[axis]!.at[i + 1]!, grow: g.grow, of: g.of }))) as [Span[], Span[]];
}

interface Known {
  from: number;
  to: number;
  grow: Growth;
  of: Size | null;
}

/** Of a gap between two boards (or a board and its paper), how many times the thickness is in it. */
const thicknesses = (gap: number, t: number, most = 2) =>
  Math.abs(gap) > 2 * t + 3.05 ? 0 : Math.sign(gap) * Math.min(most, Math.floor(Math.abs(gap) / t + 0.01));

/** A thicker board makes a lid, a cover or a sleeve bigger. The amounts were measured on boxes drawn for 1.5, 2 and 4 mm board. */
function growWithBoard(spans: [Span[], Span[]], size: BoxSize, cover: boolean) {
  const t = size.thickness;
  const offset = (s: Span) => s.to - s.from - SIZES.reduce((sum, k) => sum + size[k] * s.grow[k], 0);
  const panels = spans.map((list) => list.filter((s) => s.of !== null));
  const row = panels[0]!.length === 1 && panels[1]!.length >= 3 ? 1 : panels[1]!.length === 1 && panels[0]!.length >= 3 ? 0 : null;
  const own = row === null ? [] : panels[row]!;
  // A cover is open on one side. Four panels of two sizes close around the box: a sleeve, a strip around the walls.
  const lengths = own.map((s) => s.to - s.from);
  const loop = !cover && own.length === 4 && Math.abs(lengths[0]! - lengths[2]!) < 0.5 && Math.abs(lengths[1]! - lengths[3]!) < 0.5;
  for (const axis of [0, 1] as const) {
    for (const s of spans[axis]) {
      if (s.of === null) continue;
      const off = offset(s);
      if (s.grow.height > 1) continue; // as high as two trays
      if (row === null || loop) s.grow = { ...s.grow, thickness: thicknesses(off, t) };
      else if (axis !== row) s.grow = { ...s.grow, thickness: off > t ? 1 : 0 };
      else s.grow = { ...s.grow, thickness: s.of === "height" || s.grow[s.of] !== 1 || off < 1 ? 0 : off < 4.5 ? 0.5 : 1 };
    }
  }
}

const isHole = (l: Lines[number], p: Pick<Part, "w" | "h">) => {
  const a = areaOf([l]);
  return l.closed && a.w < Math.max(30, p.w * 0.35) && a.h < Math.max(30, p.h * 0.35) && a.x > NEAR && a.y > NEAR && a.x + a.w < p.w - NEAR && a.y + a.h < p.h - NEAR;
};

/** Work out how a split template can be made in other sizes. Null when its sizes cannot be told. */
export function planSplit(flat: FlatDielineData, sheet: readonly SheetPiece[]): SplitPlan | null {
  const drawings = pieceDrawings(flat, sheet);
  const pieces = drawings.map((d) => ({ drawing: d, parts: partsOf(d) }));
  /** The tray: a board with a floor and a wall on every side. */
  const trays = pieces.filter((p) => p.drawing.kind === "board" && p.parts.length === 1).flatMap((p) => {
    const [x, y] = [foldPlaces(p.parts[0]!, 0), foldPlaces(p.parts[0]!, 1)];
    return x.length === 4 && y.length === 4 && linesAcross(p.parts[0]!.crease, 0, p.parts[0]!.h, 0.05).length === 2 ? [{ p, x, y }] : [];
  });
  const drawn = flat.sizes ?? (trays[0] && { length: trays[0].x[2]! - trays[0].x[1]!, width: trays[0].y[2]! - trays[0].y[1]!, height: trays[0].y[1]! });
  if (!drawn) return null;
  // The narrow stretch of a paper around the edge of a board is a little wider than the board is thick.
  const turns = pieces.filter((p) => p.drawing.kind === "outside").flatMap((p) => p.parts.flatMap((q) => ([0, 1] as const).flatMap((axis) => {
    const at = foldPlaces(q, axis);
    return at.slice(1).map((v, i) => v - at[i]!).filter((v) => v > 1.4 && v < 3.6);
  })));
  const thickness = turns.length > 0 && Math.min(...turns.filter((v) => turns.filter((q) => Math.abs(q - v) < NEAR).length > 1), 9) < 1.9 ? 1.5 : 2;
  const size: BoxSize = { ...drawn, thickness };

  const base = trays.find((q) => Math.abs(q.x[2]! - q.x[1]! - size.length) < 0.1 && Math.abs(q.y[2]! - q.y[1]! - size.width) < 0.1);
  const readings = new Map<PieceDrawing, [Span[], Span[]][]>();
  // Trays first: a wall as high as the box follows its height, a lower one (a shallow lid) keeps its own.
  let minHeight = 5;
  const lids: number[] = [];
  const sums: { value: number; grow: Growth }[] = [];
  for (const { p, x, y } of trays) {
    const low = Math.max(x[1]!, y[1]!);
    const deep = low >= size.height - 3;
    const [fx, fy] = [x[2]! - x[1]!, y[2]! - y[1]!];
    const turned = Math.abs(fx - size.width) + Math.abs(fy - size.length) < Math.abs(fx - size.length) + Math.abs(fy - size.width) - 1;
    const spans = ([[x, turned ? "width" : "length"], [y, turned ? "length" : "width"]] as const).map(([at, floor]) =>
      at.slice(1).map((to, i): Span => ({ from: at[i]!, to, of: i === 1 ? floor : deep ? "height" : null, grow: i === 1 ? only(floor) : deep ? only("height") : FIXED }))) as [Span[], Span[]];
    readings.set(p.drawing, [spans]);
    if (!deep) {
      minHeight = Math.max(minHeight, low);
      lids.push(low);
    }
    if (base && p !== base.p && /top|lid/i.test(p.drawing.group)) sums.push({ value: size.height + low, grow: only("height", deep ? 2 : 1) });
  }
  for (const p of pieces) if (p.drawing.kind === "board" && !readings.has(p.drawing)) readings.set(p.drawing, p.parts.map((q) => readPart(q, size, true, sums, [[], []])));
  for (const [d, list] of readings) list.forEach((s) => growWithBoard(s, size, /cover/i.test(d.group)));

  // A paper lies on its board: what is under it says what each of its stretches is.
  const under = new Map<PieceDrawing, { board: PieceDrawing; x: number; y: number }[]>();
  for (const s of stackPieces(drawings)) for (const q of s.pieces) if (q.piece.kind !== "board") under.set(q.piece, s.pieces.filter((b) => b.piece.kind === "board").map((b) => ({ board: b.piece, x: q.x - b.x, y: q.y - b.y })));
  for (const p of pieces) {
    if (p.drawing.kind === "board") continue;
    readings.set(p.drawing, p.parts.map((part) => {
      const known: [Known[], Known[]] = [[], []];
      for (const { board, x, y } of under.get(p.drawing) ?? []) {
        const [reading, ...more] = readings.get(board)!;
        if (!reading || more.length > 0) continue;
        for (const axis of [0, 1] as const) {
          const at = foldPlaces(part, axis);
          const lines = [0, ...reading[axis].map((s) => s.to)];
          const shift = axis === 0 ? x + part.x : y + part.y;
          const on = at.map((v) => lines.reduce((k, l, i) => (Math.abs(l - v - shift) < Math.abs(lines[k]! - v - shift) ? i : k), 0)).map((k, i) => {
            const past = shift + at[i]! < 0 ? -shift - at[i]! : shift + at[i]! - lines.at(-1)!;
            // An outside paper sticks out: its outer stretch covers the board up to its edge, and a turn-in.
            return Math.abs(lines[k]! - at[i]! - shift) <= 8.5 || (p.drawing.kind === "outside" && past > 0 && past < 35) ? k : -1;
          });
          for (let i = 0; i + 1 < at.length; i++) {
            if (on[i]! < 0 || on[i + 1]! <= on[i]!) continue;
            const covered = reading[axis].slice(on[i]!, on[i + 1]!);
            // Between the end of the stretch and the fold of the board the paper can cross a slanted edge.
            const slants = [
              ...at.slice(1, i + 1).map((v, k) => (on[k] === on[i] && v > lines[on[i]!]! - shift + NEAR ? slantOf(v - at[k]!, thickness) : 0)),
              ...at.slice(i + 2).map((v, k) => (on[i + 2 + k] === on[i + 1] && at[i + 1 + k]! < lines[on[i + 1]!]! - shift - NEAR ? slantOf(v - at[i + 1 + k]!, thickness) : 0)),
            ].reduce((sum, v) => sum + v, 0);
            const gap = at[i + 1]! - at[i]! - (lines[on[i + 1]!]! - lines[on[i]!]!) + slants * thickness;
            if (known[axis].some((k) => Math.abs(k.from - at[i]!) < NEAR)) continue;
            const grow = covered.reduce((g, s) => ({ length: g.length + s.grow.length, width: g.width + s.grow.width, height: g.height + s.grow.height, thickness: g.thickness + s.grow.thickness }), FIXED);
            const outer = i === 0 || i + 2 === at.length;
            known[axis].push({ from: at[i]!, to: at[i + 1]!, of: covered.find((s) => s.of !== null)?.of ?? null, grow: { ...grow, thickness: grow.thickness - slants + (Math.abs(gap) > 10 ? 0 : thicknesses(gap, thickness, p.drawing.kind === "inside" && outer && at.length > 2 ? 1 : 2)) } });
          }
        }
      }
      // A paper that ends alike on both sides, but lies on the board at one of them only.
      for (const axis of [0, 1] as const) {
        const at = foldPlaces(part, axis);
        const ends = [[at[0]!, at[1]!], [at.at(-2)!, at.at(-1)!]] as const;
        const [first, last] = ends.map(([from]) => known[axis].find((k) => Math.abs(k.from - from) < NEAR));
        if (at.length > 3 && Boolean(first) !== Boolean(last) && Math.abs(ends[0][1] - ends[0][0] - ends[1][1] + ends[1][0]) < 0.02) known[axis].push(first ? { ...first, from: ends[1][0], to: ends[1][1] } : { ...last!, from: ends[0][0], to: ends[0][1] });
      }
      const spans = readPart(part, size, false, sums, known);
      const free = spans.map((list, axis) => list.filter((s) => !known[axis as Axis].some((k) => Math.abs(k.from - s.from) < NEAR && Math.abs(k.to - s.to) < NEAR))) as [Span[], Span[]];
      for (const list of free) for (const s of list) {
        if (s.of === null || s.grow.height > 1) continue;
        const gap = s.to - s.from - SIZES.reduce((sum, k) => sum + size[k] * s.grow[k], 0);
        const n = thicknesses(gap > 0.5 ? gap - 0.5 : gap, thickness);
        s.grow = { ...s.grow, thickness: n === -1 ? 0 : n };
      }
      return spans;
    }));
  }

  // A long stretch that is none of the sizes: this box is built in a way that is not understood, so it stays as it is.
  // The wall of a shallow lid, and the paper on it, keep their own height on purpose.
  const lidWall = (v: number) => lids.some((low) => v > low - 1 && v < low + thickness + 1);
  if ([...readings.values()].flat(2).some((list) => list.some((s) => s.of === null && s.grow.thickness === 0 && s.to - s.from > 45 && !lidWall(s.to - s.from)))) return null;

  // The floor of the paper around the tray: as long as the floor of the tray, or two boards longer.
  const wrap = base && [...under].find(([paper, on]) => paper.kind === "outside" && on.some((b) => b.board === base.p.drawing))?.[0];
  const least = { length: 30, width: 30, height: minHeight };
  for (const s of [...readings.values()].flat(3)) for (const k of SIZES) if (s.of === k) least[k] = Math.max(least[k], size[k] - (s.to - s.from - (k === "height" ? 2 : 8)) / s.grow[k]);
  const floor = wrap ? Math.min(...readings.get(wrap)![0]![0].filter((s) => s.of === "length").map((s) => s.to - s.from)) - size.length : 0;
  return {
    size,
    walls: floor > 1.7 * thickness ? "outside" : "on",
    // A height drawn smaller than that (a letter of 3 mm) is allowed, of course.
    least: { length: Math.min(size.length, Math.ceil(least.length)), width: Math.min(size.width, Math.ceil(least.width)), height: Math.min(size.height, Math.ceil(least.height)) },
    tray: base ? pieces.indexOf(base.p) : null,
    pieces: pieces.map(({ drawing, parts }, i) => ({
      piece: sheet[i]!,
      parts: parts.map((part, k) => {
        const lines = [...part.cut.filter((l) => !isHole(l, part)), ...part.crease, ...part.bleed];
        const breaks = ([0, 1] as const).map((axis) => distinct(lines.flatMap((l) => axisOf(l.pts, axis)), 0.01)) as [number[], number[]];
        return { ...part, spans: readings.get(drawing)![k]!, breaks };
      }),
    })),
  };
}

/** Where every place along an axis goes. In a stretch that grows only the widest empty gap does, so what is drawn near its ends stays as it is. */
function placesOf(part: Part, axis: Axis, by: Growth, board: boolean, drawnThickness: number): { move: (v: number) => number; size: number } {
  const from: number[] = [];
  const to: number[] = [];
  let at = 0;
  for (const s of part.spans[axis]) {
    const length = s.to - s.from;
    const next = Math.max(Math.min(1, length), length + by.length * s.grow.length + by.width * s.grow.width + by.height * s.grow.height + by.thickness * s.grow.thickness);
    const inner = [s.from, ...part.breaks[axis].filter((v) => v > s.from + 0.02 && v < s.to - 0.02), s.to];
    const gaps = inner.slice(1).map((v, i) => v - inner[i]!);
    // A paper keeps its glue flaps (15 or 20 mm); a board is drawn with its own thickness along some edges.
    const flap = (g: number) => !board && (Math.abs(g - 15) < 0.01 || Math.abs(g - 20) < 0.01);
    const free = gaps.filter((g) => !flap(g));
    const most = free.length > 0 && Math.max(...free) >= 4 ? Math.max(...free) : Math.max(...gaps);
    const wide = gaps.map((g) => Math.abs(g - most) < 0.02 * most);
    const edge = gaps.map((g, i) => board && (i === 0 || i === gaps.length - 1) && !wide[i] && Math.abs(g - drawnThickness) < NEAR);
    const kept = gaps.map((g, i) => (wide[i] ? 0 : edge[i] ? Math.max(0.1, g + by.thickness) : g));
    const rest = kept.reduce((a, b) => a + b, 0);
    const total = gaps.reduce((a, g, i) => a + (wide[i] ? g : 0), 0);
    // Too short for everything drawn in it: all of it shrinks.
    const stretch = Math.max(next - rest, Math.min(1, next / length) * total * 0.25);
    const shrink = rest > 0 ? (next - stretch) / rest : 1;
    from.push(s.from);
    to.push(at);
    let p = at;
    gaps.forEach((g, i) => {
      p += wide[i] ? (g / total) * stretch : kept[i]! * shrink;
      if (i + 1 < gaps.length) {
        from.push(inner[i + 1]!);
        to.push(p);
      }
    });
    at += next;
  }
  const end = part.spans[axis].at(-1)!.to;
  from.push(end);
  to.push(at);
  const move = (v: number) => {
    if (v <= 0) return v;
    if (v >= end) return at + v - end;
    let [lo, hi] = [0, from.length - 1];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (from[mid]! <= v) lo = mid;
      else hi = mid;
    }
    return to[lo]! + ((v - from[lo]!) / (from[hi]! - from[lo]!)) * (to[hi]! - to[lo]!);
  };
  return { move, size: at };
}

/** Give boxes of new sizes places that keep the spaces between them and the rows they stand in. Unchanged sizes keep their places. */
function arrange(old: readonly Area[], next: readonly { w: number; h: number }[]): { x: number; y: number }[] {
  const out = old.map(({ x, y }) => ({ x, y }));
  const above = (a: Area, b: Area) => a.y + a.h <= b.y + 0.01;
  const order = (key: "x" | "y") => old.map((_, i) => i).sort((a, b) => old[a]![key] - old[b]![key]);
  for (const [key, side, before] of [["y", "h", above], ["x", "w", (a: Area, b: Area) => !above(a, b) && !above(b, a) && a.x + a.w <= b.x + 0.01]] as const) {
    for (const i of order(key)) {
      const from = old.flatMap((o, j) => (before(o, old[i]!) ? [out[j]![key] + next[j]![side] + old[i]![key] - o[key] - o[side]] : []));
      if (from.length > 0) out[i]![key] = Math.max(...from);
    }
  }
  return out;
}

/** From one point to another: x1, y1, x2, y2. */
type Arrow = [number, number, number, number];

export interface ResizedSplit {
  /** The lines, sorted by piece. */
  cut: Lines;
  crease: Lines;
  bleed: Lines;
  pieces: SheetPiece[];
  /** For every piece: where points of the drawing go (x, y, x, y..., from the corner of the piece before and after). Points of one shape belong together. */
  moves: ((pts: readonly number[]) => number[])[];
  /** Where the three sizes can be read on the tray. */
  arrows: { length: Arrow; width: Arrow; height: Arrow } | null;
}

/** The drawing in another size. */
export function resizeSplit(plan: SplitPlan, size: BoxSize): ResizedSplit {
  const by: Growth = { length: size.length - plan.size.length, width: size.width - plan.size.width, height: size.height - plan.size.height, thickness: size.thickness - plan.size.thickness };
  const made = plan.pieces.map(({ piece, parts }) => {
    const parted = parts.map((part) => {
      const [x, y] = ([0, 1] as const).map((axis) => placesOf(part, axis, by, piece.kind === "board", plan.size.thickness)) as [ReturnType<typeof placesOf>, ReturnType<typeof placesOf>];
      const move = (lines: Lines): Lines => lines.map((l) => {
        if (isHole(l, part)) {
          const a = areaOf([l]);
          const [cx, cy] = [a.x + a.w / 2, a.y + a.h / 2];
          const [dx, dy] = [x.move(cx) - cx, y.move(cy) - cy];
          return { closed: true, pts: l.pts.map((v, i) => v + (i % 2 ? dy : dx)) };
        }
        return { closed: l.closed, pts: l.pts.map((v, i) => (i % 2 ? y : x).move(v)) };
      });
      const [cut, crease, bleed] = [move(part.cut), move(part.crease), move(part.bleed)];
      return { to: [x.move, y.move] as const, cut, crease, bleed, area: areaOf([...cut, ...crease, ...bleed]), folds: [x, y].map(({ move: to }, axis) => part.spans[axis]!.map((q) => to(q.to))) };
    });
    const places = arrange(parts.map((p) => ({ x: p.x + p.area.x, y: p.y + p.area.y, w: p.area.w, h: p.area.h })), parted.map((p) => p.area));
    const put = (key: "cut" | "crease" | "bleed") => parted.flatMap((p, i) => p[key].map((l) => ({ closed: l.closed, pts: l.pts.map((v, k) => v + (k % 2 ? places[i]!.y - p.area.y : places[i]!.x - p.area.x)) })));
    const [cut, crease, bleed] = [put("cut"), put("crease"), put("bleed")];
    const area = areaOf([...cut, ...crease, ...bleed]);
    const move = (pts: readonly number[]): number[] => {
      const o = areaOf([{ closed: false, pts: [...pts] }]);
      const far = (p: Part) => Math.hypot(Math.max(0, p.x - o.x - o.w / 2, o.x + o.w / 2 - p.x - p.w), Math.max(0, p.y - o.y - o.h / 2, o.y + o.h / 2 - p.y - p.h));
      const i = parts.reduce((best, p, k) => (far(p) < far(parts[best]!) ? k : best), 0);
      const [part, next, place] = [parts[i]!, parted[i]!, places[i]!];
      return pts.map((v, k) => (k % 2 ? next.to[1](v - part.y) + place.y - next.area.y - area.y : next.to[0](v - part.x) + place.x - next.area.x - area.x));
    };
    return { cut, crease, bleed, area, move, folds: parted[0]!.folds };
  });
  const places = arrange(plan.pieces.map((p) => p.piece.area), made.map((m) => m.area));
  const put = (key: "cut" | "crease" | "bleed") => made.flatMap((m, i) => m[key].map((l) => ({ closed: l.closed, pts: l.pts.map((v, k) => v + (k % 2 ? places[i]!.y - m.area.y : places[i]!.x - m.area.x)) })));
  let arrows: ResizedSplit["arrows"] = null;
  if (plan.tray !== null) {
    const [{ x, y }, [fx, fy]] = [places[plan.tray]!, made[plan.tray]!.folds as [number[], number[]]];
    const [x1, x2, y1, y2] = [x + fx[0]!, x + fx[1]!, y + fy[0]!, y + fy[1]!];
    // At three heights, so their labels do not meet when the sheet is small.
    const [low, high] = [y1 + (y2 - y1) * 0.82, y1 + (y2 - y1) * 0.18];
    const down = x1 + (x2 - x1) * 0.3;
    arrows = { length: [x1, low, x2, low], width: [down, y1, down, y2], height: [x, high, x1, high] };
  }
  return { cut: put("cut"), crease: put("crease"), bleed: put("bleed"), pieces: plan.pieces.map((p, i) => ({ ...p.piece, area: { ...places[i]!, w: made[i]!.area.w, h: made[i]!.area.h } })), moves: made.map((m) => m.move), arrows };
}
