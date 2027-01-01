import type { FoldHingeSpec, FoldPartSpec, FoldSetup, PartSeat, Vec2 } from "@packaging/dieline-engine";
import type { PieceDrawing } from "@packaging/svg-import";
import { boardBox, boxOf, foldsOf, joinBoards, markSides, panelIn, placeOf, putOnPaper, settleBoards, type Board, type BoardLayout, type Box } from "./rigid-boards";

/**
 * What the hard boards of a split template make together, as a fold setup: which panel folds to which angle in which step, and which board
 * goes where in which step. The admin gets it as a start and can change all of it. Boxes are told apart by the forms of their boards: a
 * tray and its lid, a tray in a cover, a drawer in its sleeve, and so on. Boards of a box that is not known fold where they lie.
 */

export interface RigidPlan {
  setup: FoldSetup;
  /** The boards as this plan has them (some of them moved next to each other). */
  boards: Board[];
  /** False = the box is not known: the boards only fold. */
  known: boolean;
}

/** Space between two boards that lie on each other: the papers between them, and so the surfaces do not flicker. */
export const PAPERS = 0.4;

type Turn = NonNullable<PartSeat["turn"]>;
const TURNS: readonly Turn[] = [0, 90, 180, 270];

interface Wall {
  id: string;
  /** Which way it lies from the floor on the sheet. */
  side: Vec2;
  height: number;
  /** It has holes for magnets. */
  marked: boolean;
}
interface Tray {
  board: Board;
  /** The bottom, with a wall on every side. */
  floor: string;
  box: Box;
  walls: Wall[];
  height: number;
}

const sideOf = (from: Box, to: Box): Vec2 => {
  const [dx, dy] = [to.cx - from.cx, to.cy - from.cy];
  return Math.abs(dx) / from.w > Math.abs(dy) / from.h ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) };
};
const same = (a: Vec2, b: Vec2) => a.x === b.x && a.y === b.y;

/** A board with a floor and walls around it. */
function trayOf(board: Board, marks: readonly Vec2[]): Tray | null {
  const hub = board.panels.find((p) => foldsOf(board, p.id).length >= 4);
  if (!hub || board.panels.length !== foldsOf(board, hub.id).length + 1) return null;
  const box = boxOf(hub.poly);
  const walls = board.panels.filter((p) => p !== hub).map((p): Wall => {
    const b = boxOf(p.poly);
    const side = sideOf(box, b);
    return { id: p.id, side, height: side.x !== 0 ? b.w : b.h, marked: marks.some((m) => m.x > b.x0 && m.x < b.x1 && m.y > b.y0 && m.y < b.y1) };
  });
  return { board, floor: hub.id, box, walls, height: Math.max(...walls.map((w) => w.height)) };
}

interface RowPanel {
  id: string;
  box: Box;
  size: number;
}
const upright = (line: readonly number[]) => Math.abs(line[0]! - line[2]!) < 0.1;

/** A board of panels in a row, joined by parallel folds, in order. */
export function rowOf(board: Board): RowPanel[] | null {
  if (board.panels.length < 2 || board.panels.some((p) => foldsOf(board, p.id).length > 2)) return null;
  const down = board.folds.every((f) => Math.abs(f.line[1] - f.line[3]) < 0.1);
  if (!down && !board.folds.every((f) => upright(f.line))) return null;
  return board.panels.map((p) => ({ id: p.id, box: boxOf(p.poly) })).sort((a, b) => (down ? a.box.cy - b.box.cy : a.box.cx - b.box.cx)).map((p) => ({ ...p, size: down ? p.box.h : p.box.w }));
}

interface Tube {
  board: Board;
  /** The four panels around, in order. */
  row: RowPanel[];
  /** The panel the others fold up from: the one with the end on it, or a big one in the middle. */
  root: RowPanel;
  /** The panel that closes one end, and the side of `root` it is on. */
  end: { id: string; side: Vec2 } | null;
  /** The panels lie next to each other, not below each other. */
  across: boolean;
  /** From one open end to the other. */
  length: number;
}

/** Four panels that close to a tube (a sleeve), with or without a panel over one end. */
function tubeOf(board: Board): Tube | null {
  for (const across of [true, false]) {
    const folds = board.folds.filter((f) => upright(f.line) === across);
    const ids = new Set(folds.flatMap((f) => [f.a, f.b]));
    if (folds.length !== 3 || ids.size !== 4) continue;
    const row = rowOf({ group: board.group, panels: board.panels.filter((p) => ids.has(p.id)), folds });
    if (!row || Math.abs(row[0]!.size - row[2]!.size) > 4 || Math.abs(row[1]!.size - row[3]!.size) > 4) continue;
    const ends = board.panels.filter((p) => !ids.has(p.id));
    if (ends.length > 1) continue;
    const fold = ends[0] && foldsOf(board, ends[0].id)[0];
    const holds = fold && row.find((p) => p.id === fold.a || p.id === fold.b);
    if (ends[0] && !holds) continue;
    const root = holds ?? (row[1]!.size > row[2]!.size + 0.5 ? row[1]! : row[2]!);
    const length = across ? root.box.h : root.box.w;
    if (row.some((p) => Math.abs((across ? p.box.h : p.box.w) - length) > 4)) continue;
    return { board, row, root, end: ends[0] ? { id: ends[0].id, side: across ? { x: 0, y: Math.sign(boxOf(ends[0].poly).cy - root.box.cy) } : { x: Math.sign(boxOf(ends[0].poly).cx - root.box.cx), y: 0 } } : null, across, length };
  }
  return null;
}

/** The hinges of a board, turned so that everything hangs off `root`. `step` gives the fold step of a panel from how many folds it is away. */
function hingesFrom(board: Board, root: string, step: (depth: number, id: string) => number): FoldHingeSpec[] {
  const out: FoldHingeSpec[] = [];
  const done = new Map([[root, 0]]);
  for (const parentId of done.keys()) {
    for (const f of foldsOf(board, parentId)) {
      const childId = f.a === parentId ? f.b : f.a;
      if (done.has(childId)) continue;
      const depth = done.get(parentId)! + 1;
      done.set(childId, depth);
      out.push({ id: f.id, parentId, childId, line: f.line, angleDeg: 90, order: step(depth, childId) });
    }
  }
  return out;
}

const turned = (d: Vec2, deg: number): Vec2 => {
  const [c, s] = [Math.round(Math.cos((deg * Math.PI) / 180)), Math.round(Math.sin((deg * Math.PI) / 180))];
  return { x: d.x * c - d.y * s || 0, y: d.x * s + d.y * c || 0 };
};
type Size = { w: number; h: number };
/** How badly a floor of size a fits on b when it is turned. */
const misfit = (a: Size, b: Size, deg: number) => (deg % 180 === 0 ? Math.abs(a.w - b.w) + Math.abs(a.h - b.h) : Math.abs(a.w - b.h) + Math.abs(a.h - b.w));
const least = <T,>(list: readonly T[], cost: (v: T) => number): T => list.reduce((a, b) => (cost(b) < cost(a) ? b : a));

/** One way to put boards together. */
interface Assembly {
  root: string;
  hinges: FoldHingeSpec[];
  parts: { root: string; seat: PartSeat }[];
  front?: string;
  names?: Record<string, string>;
  used: Board[];
}

const wallNames = (tray: Tray, floor: string): Record<string, string> => ({
  [tray.floor]: floor,
  ...Object.fromEntries(tray.walls.map((w) => [w.id, w.side.x < 0 ? "Left wall" : w.side.x > 0 ? "Right wall" : w.side.y < 0 ? "Back wall" : "Front wall"])),
});

/** Two boards of two walls each that make a ring in the box. It is higher than the box, and the lid goes over it. */
interface Frame extends Pick<Assembly, "hinges" | "parts" | "used"> {
  names: Record<string, string>;
  height: number;
}
function frameIn(box: Tray, boards: readonly Board[], t: number): Frame | null {
  const near = (size: number, room: number) => size <= room + 0.5 && size > room - 4 * t;
  const halves = boards.flatMap((board) => {
    const row = rowOf(board);
    if (row?.length !== 2) return [];
    const across = upright(board.folds[0]!.line);
    const [a, b] = row as [RowPanel, RowPanel];
    // The first wall stands along the box or across it, the other one goes around the corner.
    const along = near(a.size, box.box.w) && near(b.size, box.box.h);
    if (!along && !(near(a.size, box.box.h) && near(b.size, box.box.w))) return [];
    return [{ board, wall: a, side: b, across, along, height: across ? Math.max(a.box.h, b.box.h) : Math.max(a.box.w, b.box.w) }];
  });
  const [one, two] = halves;
  if (halves.length !== 2 || !one || !two || Math.abs(one.height - two.height) > 1) return null;
  return {
    hinges: halves.flatMap((q) => hingesFrom(q.board, q.wall.id, () => 1)),
    // Across from each other: the end of one half meets the start of the other.
    parts: halves.map((q, i) => ({ root: q.wall.id, seat: { onId: box.floor, level: "floor" as const, pose: "stand" as const, turn: q.across ? (0 as const) : (90 as const), face: TURNS[(q.along ? 0 : 1) + 2 * i]!, step: 2 } })),
    names: Object.fromEntries(halves.flatMap((q, i) => [[q.wall.id, `Frame wall ${2 * i + 1}`], [q.side.id, `Frame wall ${2 * i + 2}`]])),
    used: halves.map((q) => q.board),
    height: Math.max(one.height, two.height),
  };
}

/**
 * Two trays: the bottom, and the lid that goes over it (or on its rim, when both are as wide). Between them there can be a neck that sticks
 * out of the bottom: a third tray, or a frame of two boards.
 */
function lidOnBox(trays: readonly Tray[], boards: readonly Board[], t: number): Assembly | null {
  const lids = trays.filter((q) => /top|lid/i.test(q.board.group));
  const boxes = trays.filter((q) => /bottom|base/i.test(q.board.group));
  const [box, lid] = boxes.length === 1 && lids.length === 1 ? [boxes[0]!, lids[0]!] : [];
  if (!box || !lid || trays.length > 3) return null;
  const neck = trays.find((q) => q !== box && q !== lid);
  const flat = (a: Size, b: Size): Turn => (misfit(a, b, 90) < misfit(a, b, 0) ? 90 : 0);
  const deg = flat(lid.box, box.box);
  const [lw, lh] = deg === 0 ? [lid.box.w, lid.box.h] : [lid.box.h, lid.box.w];
  if (lw < box.box.w - 4 * t || lh < box.box.h - 4 * t) return null;
  const over = lw - box.box.w > t && lh - box.box.h > t;
  if (neck && Math.max(neck.box.w, neck.box.h) > Math.max(box.box.w, box.box.h)) return null;
  const frame = neck ? null : frameIn(box, boards, t);
  // A frame that is higher than the box and its lid carries the lid: a gap stays between them, in which the frame shows. Some are drawn so
  // high that they end in the board of the lid, which hides that; no gap is made for it.
  const gap = frame ? frame.height + t + PAPERS - (over ? Math.max(box.height, lid.height) : box.height + lid.height) : 0;
  return {
    root: box.floor,
    hinges: [...[box, lid, ...(neck ? [neck] : [])].flatMap((q) => hingesFrom(q.board, q.floor, () => 1)), ...(frame?.hinges ?? [])],
    parts: [
      ...(neck ? [{ root: neck.floor, seat: { onId: box.floor, level: "floor", turn: flat(neck.box, box.box), step: 2 } as const }] : []),
      ...(frame?.parts ?? []),
      { root: lid.floor, seat: { onId: box.floor, level: over ? "over" : "rim", pose: "down", turn: deg, ...(gap > 0.05 ? { shift: { z: Math.round(gap * 10) / 10 } } : {}), step: neck || frame ? 3 : 2 } },
    ],
    names: { ...wallNames(box, "Bottom"), ...wallNames(lid, "Top"), ...(neck ? wallNames(neck, "Floor") : {}), ...frame?.names },
    used: [box.board, lid.board, ...(neck ? [neck.board] : []), ...(frame?.used ?? [])],
  };
}

interface Cover {
  row: RowPanel[];
  floor: RowPanel;
  /** Which way the box opens, seen from the floor. */
  free: Vec2;
  hinges: FoldHingeSpec[];
  names: Record<string, string>;
}

/** A cover that closes around something of this height: spine, top and (often) a flap in front. */
function coverAround(cover: Board, height: number, t: number): Cover | null {
  const row = rowOf(cover);
  if (!row || row.length < 3 || row.length > 5) return null;
  // The spine stands behind the box, so it is as high as the box with its boards; in a cube every panel is, then it is the middle one.
  const middle = (row.length - 1) / 2;
  const off = (i: number) => Math.abs(row[i]!.size - (height + 2.5 * t)) + Math.abs(i - middle) / 10;
  const spine = least(row.slice(1, -1).map((_, i) => i + 1), off);
  if (row[spine]!.size < height || row[spine]!.size > height + 4 * t + 8) return null;
  // The panels next to it are the bottom and the top. The bottom is the one at the end, or the one with the shorter flap.
  const flap = (i: number) => (row[i]?.size ?? 0);
  const bottom = flap(spine + 2) <= flap(spine - 2) ? spine + 1 : spine - 1;
  const by = bottom - spine;
  const floor = row[bottom]!;
  const back = row[spine]!;
  const free: Vec2 = { x: Math.sign(Math.round(floor.box.cx - back.box.cx)), y: Math.sign(Math.round(floor.box.cy - back.box.cy)) };
  const spineSide = new Set(row.slice(bottom < spine ? spine : 0, bottom < spine ? undefined : spine + 1).map((p) => p.id));
  const names = Object.fromEntries([[bottom, "Bottom"], [spine, "Spine"], [spine - by, "Top"], [spine - 2 * by, "Flap"], [bottom + by, "Lip"]].flatMap(([i, name]) => (row[i as number] ? [[row[i as number]!.id, name as string]] : [])));
  // The cover closes: spine, top, flap. A flap on the bottom itself goes first.
  return { row, floor, free, names, hinges: hingesFrom(cover, floor.id, (depth, id) => (spineSide.has(id) ? 2 + depth : 3)) };
}

/** A tray glued on the back board of a cover that closes around it. */
function bookBox(tray: Tray, cover: Board, t: number): Assembly | null {
  const c = coverAround(cover, tray.height, t);
  if (!c) return null;
  const { floor, free } = c;
  // The wall with holes (magnets) looks away from the spine: the flap closes on it.
  const deg = least(TURNS, (q) => misfit(tray.box, floor.box, q) * 10 + (tray.walls.some((w) => w.marked && same(turned(w.side, q), free)) ? 0 : 1) + q / 1000);
  const [w, h] = deg % 180 === 0 ? [tray.box.w, tray.box.h] : [tray.box.h, tray.box.w];
  if (w > floor.box.w + t || h > floor.box.h + t) return null;
  const front = tray.walls.find((q) => same(turned(q.side, deg), free));
  return {
    root: floor.id,
    // The tray stands up, goes on the floor of the open cover, and the cover closes.
    hinges: [...hingesFrom(tray.board, tray.floor, () => 1), ...c.hinges],
    parts: [{ root: tray.floor, seat: { onId: floor.id, level: "floor", turn: deg, step: 2 } }],
    ...(front ? { front: front.id } : {}),
    names: { ...wallNames(tray, "Floor"), ...c.names },
    used: [tray.board, cover],
  };
}

const tubeHinges = (q: Tube) => hingesFrom(q.board, q.root.id, (_, id) => (id === q.end?.id ? 2 : 1));
const tubeNames = (q: Tube): Record<string, string> => {
  const at = q.row.indexOf(q.root);
  const top = q.row[at + 2] ?? q.row[at - 2];
  return { ...Object.fromEntries(q.row.map((p) => [p.id, p === q.root ? "Bottom" : p === top ? "Top" : "Side"])), ...(q.end ? { [q.end.id]: "End" } : {}) };
};
/** The way out of a sleeve, on the sheet. */
const wayOut = (q: Tube): Vec2 => (q.end ? { x: -q.end.side.x || 0, y: -q.end.side.y || 0 } : q.across ? { x: 0, y: 1 } : { x: 1, y: 0 });
const sideName = (d: Vec2): NonNullable<PartSeat["from"]> => (d.x < 0 ? "left" : d.x > 0 ? "right" : d.y < 0 ? "up" : "down");
/** Against the wall on this side of a panel. */
const against = (side: Vec2): Pick<PartSeat, "x" | "y"> => ({ [side.x !== 0 ? "x" : "y"]: side.x + side.y < 0 ? "in-start" : "in-end" });

/** A tray that slides into a sleeve. */
function drawer(tray: Tray, sleeve: Tube, t: number): Assembly | null {
  const deg = least([0, 90] as const, (q) => misfit(tray.box, sleeve.root.box, q));
  const [w, h] = deg === 0 ? [tray.box.w, tray.box.h] : [tray.box.h, tray.box.w];
  const [inW, inH] = sleeve.across ? [w, h] : [h, w];
  const sizes = sleeve.row.map((p) => p.size);
  if (inW > sleeve.root.size + t || inH > sleeve.length * 1.6 || tray.height > Math.min(...sizes.filter((s) => s !== sleeve.root.size), Infinity) + t) return null;
  const out = wayOut(sleeve);
  const front = tray.walls.find((q) => same(turned(q.side, deg), out));
  return {
    root: sleeve.root.id,
    hinges: [...tubeHinges(sleeve), ...hingesFrom(tray.board, tray.floor, () => 1)],
    parts: [{ root: tray.floor, seat: { onId: sleeve.root.id, level: "floor", turn: deg, from: sideName(out), step: 3 } }],
    ...(front ? { front: front.id } : {}),
    names: { ...tubeNames(sleeve), ...wallNames(tray, "Floor") },
    used: [sleeve.board, tray.board],
  };
}

/** Two half sleeves that close from both sides over a tray. */
function halfSleeves(tray: Tray, sleeves: readonly Tube[]): Assembly | null {
  const [a, b] = sleeves as [Tube, Tube];
  if (!a.end || !b.end || a.across !== b.across || !same(a.end.side, wayOut(b))) return null;
  const [first, second] = a.end.side.x < 0 || a.end.side.y < 0 ? [a, b] : [b, a];
  const along = first.across ? "y" : "x";
  const deg = least([0, 90] as const, (q) => misfit(tray.box, first.across ? { w: first.root.box.w, h: 2 * first.length } : { w: 2 * first.length, h: first.root.box.h }, q));
  const out = wayOut(first);
  if (Math.min(...first.row.map((p) => p.size)) < tray.height) return null;
  return {
    root: first.root.id,
    hinges: [...tubeHinges(first), ...tubeHinges(second), ...hingesFrom(tray.board, tray.floor, () => 1)],
    parts: [
      { root: tray.floor, seat: { onId: first.root.id, level: "floor", turn: deg, [along]: "on-end", from: sideName(out), step: 3 } },
      { root: second.root.id, seat: { onId: first.root.id, level: "beside", [along]: "after", from: sideName(out), step: 4 } },
    ],
    names: { ...tubeNames(first), ...tubeNames(second), ...wallNames(tray, "Floor") },
    used: [first.board, second.board, tray.board],
  };
}

/** Two sleeves, each closed at one end: the smaller one slides into the bigger one. */
function sleeveInSleeve(sleeves: readonly Tube[], t: number): Assembly | null {
  const around = (q: Tube) => q.row.reduce((sum, p) => sum + p.size, 0);
  const [inner, outer] = [...sleeves].sort((a, b) => around(a) - around(b)) as [Tube, Tube];
  if (!outer.end || around(outer) - around(inner) < 2 * t) return null;
  const closed = outer.end.side;
  const deg = least(TURNS, (q) => misfit(inner.root.box, outer.root.box, q) * 10 + (inner.end && same(turned(inner.end.side, q), wayOut(outer)) ? 0 : 5) + q / 1000);
  if ((deg % 180 === 0) !== (inner.across === outer.across)) return null;
  return {
    root: outer.root.id,
    hinges: [...tubeHinges(outer), ...tubeHinges(inner)],
    parts: [{ root: inner.root.id, seat: { onId: outer.root.id, level: "floor", turn: deg, ...against(closed), from: sideName(wayOut(outer)), step: 3 } }],
    ...(inner.end ? { front: inner.end.id } : {}),
    names: { ...tubeNames(outer), ...tubeNames(inner) },
    used: [outer.board, inner.board],
  };
}

/** Half of the lid of a double door: a side with the top on it, and two flaps in front and behind. */
interface Door {
  side: string;
  top: string;
  flaps: string[];
}
function doorOf(board: Board): Door | null {
  if (board.panels.length !== 4) return null;
  const hub = board.panels.find((p) => foldsOf(board, p.id).length === 3);
  if (!hub) return null;
  const at = boxOf(hub.poly);
  const others = board.panels.filter((p) => p !== hub).map((p) => ({ id: p.id, side: sideOf(at, boxOf(p.poly)) }));
  const top = others.find((p) => others.every((q) => q === p || q.side.x * p.side.x + q.side.y * p.side.y === 0));
  return top ? { side: hub.id, top: top.id, flaps: others.filter((p) => p !== top).map((p) => p.id) } : null;
}

/** The paper around a door has the flaps on the top, the board has them on its side: the same corner of the box. Here they go where the paper has them. */
function flapsOnTop(board: Board, door: Door): Board {
  const top = boxOf(panelIn(board, door.top).poly);
  const side = boxOf(panelIn(board, door.side).poly);
  let out = board;
  for (const id of door.flaps) {
    const own = panelIn(board, id);
    const flap = boxOf(own.poly);
    // The corner where the three meet.
    const along = Math.abs(top.cx - side.cx) > Math.abs(top.cy - side.cy);
    const corner = along ? { x: top.cx < side.cx ? side.x0 : side.x1, y: flap.cy < side.cy ? side.y0 : side.y1 } : { x: flap.cx < side.cx ? side.x0 : side.x1, y: top.cy < side.cy ? side.y0 : side.y1 };
    const moved = ([1, -1] as const).map((s) => (p: Vec2): Vec2 => ({ x: corner.x - s * (p.y - corner.y), y: corner.y + s * (p.x - corner.x) }));
    const to = least(moved, (m) => { const b = boxOf(own.poly.map(m)); return along ? Math.abs(b.cx - top.cx) : Math.abs(b.cy - top.cy); });
    const poly = own.poly.map(to);
    const b = boxOf(poly);
    const line = along ? ([b.x0, corner.y, b.x1, corner.y] as const) : ([corner.x, b.y0, corner.x, b.y1] as const);
    out = {
      ...out,
      panels: out.panels.map((p) => (p.id === id ? { ...p, raw: `${id} turned`, turn: to === moved[0] ? 90 : 270, poly, holes: p.holes.map((h) => h.map(to)) } : p)),
      folds: out.folds.map((f) => (f.a === id || f.b === id ? { id: f.id, a: door.top, b: id, line, joint: true } : f)),
    };
  }
  return out;
}

/** A tray on a bottom board whose lid is cut in the middle and opens to both sides. */
function doubleDoor(tray: Tray, boards: readonly Board[], layout: BoardLayout, pieces: readonly PieceDrawing[], t: number): Assembly | null {
  const halves = boards.flatMap((board) => { const door = doorOf(board); return door ? [{ board, door }] : []; });
  if (halves.length !== 2) return null;
  const size = boxOf(panelIn(halves[0]!.board, halves[0]!.door.side).poly);
  const bottom = boards.find((b) => b.panels.length === 1 && [boardBox(b).w, boardBox(b).h].some((v) => Math.abs(v - Math.max(size.w, size.h)) < 3) && !/support|frame/i.test(b.group));
  if (!bottom) return null;
  const base = boardBox(bottom);
  if (!bottom.on) return null;
  const paper = placeOf(layout.cells, pieces, bottom.on.paper);
  const doors = putOnPaper(halves.map(({ board, door }) => flapsOnTop(board, door)), pieces, paper, [base]);
  const [whole, ...more] = doors ? joinBoards([bottom, ...doors], paper, t) : [];
  if (!whole || more.length > 0) return null;
  const root = bottom.panels[0]!.id;
  const deg = misfit(tray.box, base, 90) < misfit(tray.box, base, 0) ? 90 : 0;
  return {
    root,
    // The lid takes its form, the tray goes on the bottom board, both halves close.
    hinges: [...hingesFrom(whole, root, (depth) => (depth === 1 ? 3 : 1)), ...hingesFrom(tray.board, tray.floor, () => 1)],
    parts: [{ root: tray.floor, seat: { onId: root, level: "floor", turn: deg, step: 2 } }],
    names: { ...wallNames(tray, "Floor"), [root]: "Bottom", ...Object.fromEntries(halves.flatMap(({ door }, i) => [[door.side, i === 0 ? "Left door side" : "Right door side"], [door.top, i === 0 ? "Left door" : "Right door"], ...door.flaps.map((f) => [f, "Door flap"])])) },
    used: [whole, tray.board],
  };
}

/** A tall box: a tube that stands on a square board, a lid that hangs on the back wall, a strip inside that carries it. */
function tallBox(tube: Tube, boards: readonly Board[], t: number): Assembly | null {
  if (tube.end) return null;
  const [w, d] = [tube.row[0]!.size, tube.row[1]!.size];
  const fits = (b: Box) => misfit({ w, h: d }, b, 0) < 4 * t || misfit({ w, h: d }, b, 90) < 4 * t;
  const bottom = boards.find((b) => b.panels.length === 1 && fits(boardBox(b)));
  if (!bottom) return null;
  const root = bottom.panels[0]!.id;
  // The front wall is folded from; the lid hangs on the wall across from it.
  const front = tube.row[1]!;
  const back = tube.row[3]!;
  const up: Vec2 = tube.across ? { x: 0, y: -1 } : { x: -1, y: 0 };
  const parts: Assembly["parts"] = [{ root: front.id, seat: { onId: root, level: "around", pose: "stand", turn: tube.across ? 0 : 90, step: 2 } }];
  const hinges = hingesFrom(tube.board, front.id, () => 1);
  const used = [bottom, tube.board];
  const names: Record<string, string> = { [root]: "Bottom", ...Object.fromEntries(tube.row.map((p) => [p.id, p === front ? "Front" : p === back ? "Back" : "Side"])) };
  const rows = boards.filter((b) => b !== tube.board).flatMap((b) => { const row = rowOf(b); return row ? [{ board: b, row }] : []; });
  const along = tube.across ? "y" : "x";
  const strip = rows.find((r) => r.row.length === 3 && r.row.every((p) => Math.min(p.box.w, p.box.h) < tube.length / 3));
  if (strip) {
    const middle = strip.row[1]!;
    const deg: Turn = middle.box.w >= middle.box.h === tube.across ? 0 : 90;
    parts.push({ root: middle.id, seat: { onId: front.id, level: "floor", turn: deg, [along]: "in-start", from: sideName(up), step: 3 } });
    hinges.push(...hingesFrom(strip.board, middle.id, () => 1));
    used.push(strip.board);
    strip.row.forEach((p, i) => (names[p.id] = i === 1 ? "Strip front" : "Strip side"));
  }
  const cover = rows.find((r) => r.row.length === 2 && r !== strip && r.row.some((p) => Math.max(p.box.w, p.box.h) <= Math.max(w, d) && Math.min(p.box.w, p.box.h) > Math.min(w, d) - 6 * t));
  if (cover) {
    const [flap, lid] = [...cover.row].sort((a, b) => a.size - b.size) as [RowPanel, RowPanel];
    const way = sideOf(flap.box, lid.box);
    const step = strip ? 4 : 3;
    parts.push({ root: flap.id, seat: { onId: back.id, level: "floor", turn: TURNS.find((q) => same(turned(way, q), up))!, [along]: "start", from: sideName(up), step } });
    hinges.push(...hingesFrom(cover.board, flap.id, () => step + 1));
    used.push(cover.board);
    names[flap.id] = "Lid flap";
    names[lid.id] = "Lid";
  }
  return { root, hinges, parts, front: front.id, names, used };
}

/** Walls that close to a ring, without a floor: four, or five when the front is in two halves. The front is the lower one. */
interface Ring {
  board: Board;
  row: RowPanel[];
  back: RowPanel;
  height: number;
  /** The panels lie next to each other. */
  across: boolean;
  /** Turn that puts the edge below that the low front reaches. */
  turn: Turn;
}
function ringOf(board: Board): Ring | null {
  const row = rowOf(board);
  if (!row || row.length < 4 || row.length > 5) return null;
  const across = Math.abs(row[1]!.box.cx - row[0]!.box.cx) > Math.abs(row[1]!.box.cy - row[0]!.box.cy);
  const heights = row.map((p) => (across ? p.box.h : p.box.w));
  const height = Math.max(...heights);
  const closes = row.length === 5 ? Math.abs(row[0]!.size + row[4]!.size - row[2]!.size) < 6 && Math.abs(row[1]!.size - row[3]!.size) < 6 : Math.abs(row[0]!.size - row[2]!.size) < 6 && Math.abs(row[1]!.size - row[3]!.size) < 6;
  if (!closes) return null;
  const low = heights.findIndex((h) => h < height - 2);
  const back = row.length === 5 ? row[2]! : row[(Math.max(0, low) + 2) % 4]!;
  // The low front stands on the ground like the others.
  const front = low < 0 ? null : row[low]!.box;
  const upsideDown = front !== null && (across ? back.box.y1 - front.y1 > 2 : back.box.x1 - front.x1 > 2);
  return { board, row, back, height, across, turn: across ? (upsideDown ? 180 : 0) : upsideDown ? 270 : 90 };
}

/** A cube: walls and a floor in a cover that goes all the way around. */
function cube(ring: Ring, cover: Board, boards: readonly Board[], t: number): Assembly | null {
  const c = coverAround(cover, ring.height, t);
  if (!c) return null;
  const { floor, free } = c;
  // Standing on its lower edge with `face` 0 a wall looks to the top of the sheet; the back wall looks to the spine.
  const spine = { x: -free.x || 0, y: -free.y || 0 };
  const face = TURNS.find((q) => same(turned({ x: 0, y: -1 }, q), spine))!;
  const names: Record<string, string> = { ...c.names, ...Object.fromEntries(ring.row.map((p) => [p.id, p === ring.back ? "Back wall" : Math.abs(ring.row.indexOf(p) - ring.row.indexOf(ring.back)) === 1 ? "Side wall" : "Front wall"])) };
  const parts: Assembly["parts"] = [{ root: ring.back.id, seat: { onId: floor.id, level: "floor", pose: "stand", turn: ring.turn, face, step: 2 } }];
  const hinges = [...hingesFrom(ring.board, ring.back.id, () => 1), ...c.hinges];
  const used = [cover, ring.board];
  // The board inside: a floor with a part that stands up at the front.
  const inside = boards.flatMap((board) => { const row = board !== cover && board !== ring.board ? rowOf(board) : null; return row?.length === 2 ? [{ board, row }] : []; })[0];
  if (inside) {
    const [stands, lies] = [...inside.row].sort((a, b) => a.size - b.size) as [RowPanel, RowPanel];
    const way = sideOf(lies.box, stands.box);
    parts.push({ root: lies.id, seat: { onId: floor.id, level: "floor", turn: TURNS.find((q) => same(turned(way, q), free))!, step: 2 } });
    hinges.push(...hingesFrom(inside.board, lies.id, () => 1));
    used.push(inside.board);
    names[lies.id] = "Inner floor";
    names[stands.id] = "Inner front";
  }
  return { root: floor.id, hinges, parts, names, used };
}

/** A cover that is the box itself, with a loose wall on both sides. */
function sideWalls(cover: Board, boards: readonly Board[], t: number): Assembly | null {
  const row = rowOf(cover);
  if (!row || row.length !== 5) return null;
  const walls = boards.filter((b) => b !== cover && b.panels.length === 1 && boardBox(b).w > 20);
  const at = [1, 3].find((i) => Math.abs(row[i - 1]!.size - row[i + 1]!.size) < 1 && walls.filter((b) => { const [lo, hi] = [boardBox(b).w, boardBox(b).h].sort((p, q) => p - q) as [number, number]; return lo <= row[i - 1]!.size && lo > row[i - 1]!.size - 6 * t && hi <= row[i]!.size && hi > row[i]!.size - 8 * t; }).length === 2);
  if (at === undefined) return null;
  const floor = row[at]!;
  const down = Math.abs(row[1]!.box.cy - row[0]!.box.cy) > Math.abs(row[1]!.box.cx - row[0]!.box.cx);
  const pair = walls.filter((b) => { const s = [boardBox(b).w, boardBox(b).h]; return Math.min(...s) > row[at - 1]!.size - 6 * t && Math.max(...s) > floor.size - 8 * t; }).slice(0, 2);
  // Which way the row goes on from the floor: the back wall, the top, the flap.
  const on = at === 1 ? 1 : -1;
  const far = row.slice(at === 1 ? 2 : 0, at === 1 ? 5 : 3);
  const [back, top, flap] = on === 1 ? far : [...far].reverse();
  const front = row[at - on]!;
  const step = new Map([[back!.id, 1], [front.id, 1], [flap!.id, 3], [top!.id, 4]]);
  return {
    root: floor.id,
    hinges: hingesFrom(cover, floor.id, (_, id) => step.get(id) ?? 1),
    parts: pair.map((b, i) => {
      const box = boardBox(b);
      const side: Vec2 = down ? { x: i === 0 ? -1 : 1, y: 0 } : { x: 0, y: i === 0 ? -1 : 1 };
      return {
        root: b.panels[0]!.id,
        // On its long edge, with the outside to the outside.
        seat: { onId: floor.id, level: "floor" as const, pose: "stand" as const, turn: box.w >= box.h ? (0 as const) : (90 as const), face: TURNS.find((q) => same(turned({ x: 0, y: -1 }, q), side))!, ...(down ? { x: i === 0 ? ("start" as const) : ("end" as const) } : { y: i === 0 ? ("start" as const) : ("end" as const) }), step: 2 },
      };
    }),
    front: front.id,
    names: { [floor.id]: "Bottom", [back!.id]: "Back", [front.id]: "Front", [top!.id]: "Top", [flap!.id]: "Flap", ...Object.fromEntries(pair.map((b, i) => [b.panels[0]!.id, i === 0 ? "Left wall" : "Right wall"])) },
    used: [cover, ...pair],
  };
}

/** A folder: two covers with a narrow spine, and a board glued on one of them. */
function folder(cover: Board, boards: readonly Board[]): Assembly | null {
  const row = rowOf(cover);
  if (!row || row.length !== 3 || row[1]!.size > 25 || row[1]!.size > row[0]!.size / 3) return null;
  const page = row[2]!;
  const card = boards.find((b) => b !== cover && b.panels.length === 1 && boardBox(b).w <= page.box.w + 1 && boardBox(b).h <= page.box.h + 1 && boardBox(b).w > page.box.w / 2);
  return {
    root: page.id,
    hinges: hingesFrom(cover, page.id, (depth) => (card ? 1 : 0) + depth),
    parts: card ? [{ root: card.panels[0]!.id, seat: { onId: page.id, level: "floor", step: 1 } }] : [],
    names: { [page.id]: "Back cover", [row[1]!.id]: "Spine", [row[0]!.id]: "Front cover", ...(card ? { [card.panels[0]!.id]: "Card" } : {}) },
    used: card ? [cover, card] : [cover],
  };
}

const areaOf = (poly: readonly Vec2[]) => boxOf(poly).w * boxOf(poly).h;
export const biggest = (b: Board) => b.panels.reduce((x, y) => (areaOf(y.poly) > areaOf(x.poly) ? y : x));

/** The box the boards make, or (when it is not known) every board on its own. Null = the drawing has no hard board that can be read. */
export function planBox(drawn: BoardLayout, pieces: readonly PieceDrawing[], t: number): RigidPlan | null {
  if (drawn.boards.length === 0) return null;
  const layout: BoardLayout = { ...drawn, boards: drawn.boards.map((b) => markSides(b, drawn, pieces, t)) };
  let boards = layout.boards;
  const traysOf = (list: readonly Board[]) => list.flatMap((b) => trayOf(b, layout.marks) ?? []);
  const isCover = (b: Board) => /cover/i.test(b.group) && !/support|frame/i.test(b.group) && rowOf(b) !== null;
  const wider = (list: readonly Board[]) => list.reduce((a, b) => (b.panels.length > a.panels.length ? b : a));

  let settled: ReturnType<typeof settleBoards> = [];
  let trays = traysOf(boards);
  let covers = boards.filter(isCover);
  let made = trays.length >= 2 && covers.length === 0 ? lidOnBox(trays, boards, t) : trays.length === 1 && covers.length > 0 ? bookBox(trays[0]!, wider(covers), t) : null;
  if (!made) {
    // Boards that only the paper around them joins.
    settled = settleBoards(layout, pieces);
    boards = settled.flatMap((q) => (q.paper ? joinBoards(q.boards, q.paper, t) : q.boards));
    trays = traysOf(boards);
    covers = boards.filter(isCover);
    const tubes = boards.filter((b) => !trays.some((q) => q.board === b)).flatMap((b) => tubeOf(b) ?? []);
    const rings = boards.filter((b) => !isCover(b)).flatMap((b) => ringOf(b) ?? []);
    const cover = covers.length > 0 ? wider(covers) : null;
    made =
      (trays.length === 1 && tubes.length === 1 ? drawer(trays[0]!, tubes[0]!, t) : null) ??
      (trays.length === 1 && tubes.length === 2 ? halfSleeves(trays[0]!, tubes) : null) ??
      (trays.length === 0 && tubes.length === 2 ? sleeveInSleeve(tubes, t) : null) ??
      (trays.length === 1 ? doubleDoor(trays[0]!, boards, layout, pieces, t) : null) ??
      (tubes.length === 1 && !cover?.panels.some((p) => tubes[0]!.board.panels.includes(p)) ? tallBox(tubes[0]!, boards, t) : null) ??
      (cover && rings.length === 1 ? cube(rings[0]!, cover, boards, t) : null) ??
      (cover ? (sideWalls(cover, layout.boards, t) ?? folder(cover, boards)) : null);
  }
  const known = made !== null;
  if (made) {
    const taken = new Set(made.used.flatMap((b) => b.panels.map((p) => p.id)));
    boards = [...made.used, ...layout.boards.filter((b) => !b.panels.some((p) => taken.has(p.id)))];
  } else {
    const main = boards.reduce((a, b) => (areaOf(biggest(b).poly) > areaOf(biggest(a).poly) ? b : a));
    boards = [main, ...boards.filter((b) => b !== main)];
    const rootOf = (b: Board) => traysOf([b])[0]?.floor ?? biggest(b).id;
    made = { root: rootOf(main), hinges: boards.flatMap((b) => hingesFrom(b, rootOf(b), (depth) => depth)), parts: boards.slice(1).map((b) => ({ root: rootOf(b), seat: { onId: rootOf(main), level: "stay" as const, step: 1 } })), used: boards };
  }
  const rest = boards.filter((b) => !made!.used.includes(b));
  // Some of them lie somewhere else now: on their paper.
  const placed = boards.map((b) => markSides(b, layout, pieces, t));
  const others = rest.map((b) => ({ root: biggest(b).id, seat: { onId: made!.root, level: "hidden" as const, step: 1 } }));
  const names = { ...Object.fromEntries(boards.flatMap((b) => b.panels.map((p, i) => [p.id, b.panels.length === 1 ? shortName(pieces[p.piece]!.name) : `Panel ${i + 1}`]))), ...made.names };
  const partName = new Map<string, number>();
  const nameOf = (root: string) => {
    const b = boards.find((q) => q.panels.some((p) => p.id === root))!;
    const name = b.group.slice(0, 36);
    const n = (partName.get(name) ?? 0) + 1;
    partName.set(name, n);
    return n === 1 ? name : `${name} ${n}`;
  };
  const setup: FoldSetup = {
    rootId: made.root,
    mainName: nameOf(made.root),
    panels: boards.flatMap((b) => b.panels.map((p) => ({ id: p.id, label: names[p.id]!, role: "body" as const, printable: true, polygon: p.poly.flatMap((v) => [v.x, v.y]) }))),
    hinges: [...made.hinges, ...rest.flatMap((b) => hingesFrom(b, biggest(b).id, () => 1))],
    parts: [...made.parts, ...others].map((p): FoldPartSpec => ({ rootId: p.root, placement: { mode: "inside" }, name: nameOf(p.root), seat: p.seat })),
    ...(made.front ? { frontId: made.front } : {}),
  };
  return { setup, boards: placed, known };
}

/** "Bottom - Hard board paper of exterior box" says too much on a panel. */
const shortName = (name: string) => name.replace(/hard\s*board( paper)?( of| on)?( the)?/i, "").replace(/\s*-\s*/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) || "Board";
