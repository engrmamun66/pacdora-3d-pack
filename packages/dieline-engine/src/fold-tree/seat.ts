import type { PartSeat, SeatAlign } from "../templates/imported-fold";
import { ENTRY_ROOM, foldTree, restTurn, transformPoint, type Mat4, type Vec3 } from "./fold3d";
import { insideOutline } from "./inside";
import type { Vec2 } from "../primitives/vec2";
import type { FoldTree, Hinge, Panel, PartRest } from "./types";

/**
 * From the words of a seat ("on the floor of the box, in the middle, from above") to millimetres, for the panels as they are at this size.
 * Everything is measured in the frame of the panel the part goes to: x and y as on the sheet, z = how far inside, from the panel itself.
 */

/** What lies between a part and the panel it goes to, mm. */
export interface SeatGaps {
  /** Thickness of the board. */
  readonly thickness: number;
  /** Room between two boards that lie on each other, so their faces do not flicker. */
  readonly clear: number;
  /** How much higher a part goes that stands on the rim with its open side up: the board it stands on is below its base panel. Absent = 0. */
  readonly rise?: number;
  /** Hard boards: a part that stands on the edges of its walls stands on the floor itself, not one board above it. */
  readonly onEdges?: boolean;
}

/** For each word: which place of the part (0 = its first edge, 1 = its last) goes to which place of the panel. */
const ALIGNS: Record<SeatAlign, readonly [number, number]> = {
  before: [1, 0], "on-start": [0.5, 0], start: [0, 0], "in-start": [0, 0], "in-end": [1, 1], "start-half": [1, 0.5], middle: [0.5, 0.5], "end-half": [0, 0.5], end: [1, 1], "on-end": [0.5, 1], after: [0, 1],
};

type Range = readonly [number, number];
interface Extent {
  x: Range;
  y: Range;
  z: Range;
}
const extentOf = (pts: readonly Vec3[]): Extent => {
  const range = (k: "x" | "y" | "z"): Range => [Math.min(...pts.map((p) => p[k])), Math.max(...pts.map((p) => p[k]))];
  return { x: range("x"), y: range("y"), z: range("z") };
};
const length = (r: Range) => r[1] - r[0];

/** The way back of a turn and a move. */
const back = (m: Mat4, p: Vec3): Vec3 => {
  const [x, y, z] = [p.x - m[12]!, p.y - m[13]!, p.z - m[14]!];
  return { x: m[0]! * x + m[1]! * y + m[2]! * z, y: m[4]! * x + m[5]! * y + m[6]! * z, z: m[8]! * x + m[9]! * y + m[10]! * z };
};

/** The panels that hang on each other by folds, from any of them to its base. */
export function pieceRoots(tree: Pick<FoldTree, "panels" | "hinges">): Map<string, string> {
  const up = new Map(tree.hinges.map((h) => [h.childId, h.parentId]));
  return new Map(tree.panels.map((p) => {
    let at = p.id;
    for (let n = 0; up.has(at) && n <= tree.panels.length; n++) at = up.get(at)!;
    return [p.id, at];
  }));
}

/** One piece on its own: `before` = as it is when that step starts, absent = folded to the end. */
function folded(tree: Pick<FoldTree, "panels" | "hinges">, roots: ReadonlyMap<string, string>, rootId: string, before?: number): { world: Map<string, Mat4>; points: Vec3[]; outside: (thickness: number) => Vec3[] } {
  const angle = (h: Hinge) => {
    if (before === undefined) return h.foldAngleDeg;
    const done = [...(h.earlier ?? []), { order: h.foldOrder ?? 1, angleDeg: h.foldAngleDeg }].filter((f) => f.order < before);
    return done.at(-1)?.angleDeg ?? 0;
  };
  const panels = tree.panels.filter((p) => roots.get(p.id) === rootId);
  const hinges = tree.hinges.filter((h) => roots.get(h.childId) === rootId).map((h): Hinge => ({ id: h.id, parentId: h.parentId, childId: h.childId, a: h.a, b: h.b, foldAngleDeg: angle(h), ...(h.depth ? { depth: h.depth } : {}) }));
  const world = foldTree({ rootId, panels, hinges });
  const face = (of: (p: Panel) => readonly Vec2[], z: number) => panels.flatMap((p) => of(p).map((v) => transformPoint(world.get(p.id)!, { x: v.x, y: v.y, z })));
  return { world, points: face(insideOutline, 0), outside: (thickness) => face((p) => p.polygon, -thickness) };
}

/**
 * The corners of the room on a panel of hard board: up to the walls around it in the closed box. A wall does not have to hang on this panel:
 * the flap of a cover hangs on its top and closes in front of its bottom.
 */
function roomOn(tree: Pick<FoldTree, "panels" | "hinges">, roots: ReadonlyMap<string, string>, id: string, thickness: number): Vec3[] {
  const root = roots.get(id)!;
  const { world } = folded(tree, roots, root);
  const at = (p: Panel) => extentOf(insideOutline(p).map((v) => back(world.get(id)!, transformPoint(world.get(p.id)!, { x: v.x, y: v.y, z: 0 }))));
  const own = at(tree.panels.find((p) => p.id === id)!);
  const room = { x: [...own.x], y: [...own.y] };
  for (const p of tree.panels) {
    if (p.id === id || roots.get(p.id) !== root) continue;
    const wall = at(p);
    for (const k of ["x", "y"] as const) {
      if (wall.z[1] < 1 || length(wall[k]) > 0.5) continue;
      if (Math.abs(wall[k][0] - own[k][0]) <= 2 * thickness) room[k][0] = Math.max(room[k][0]!, wall[k][0]);
      if (Math.abs(wall[k][1] - own[k][1]) <= 2 * thickness) room[k][1] = Math.min(room[k][1]!, wall[k][1]);
    }
  }
  return room.x.flatMap((x) => room.y.map((y) => ({ x: x!, y: y!, z: 0 })));
}

/** An opened lid turns about one edge of the panel it goes to: the turn about the upright that brings that edge to x, and the way it goes up. */
const EDGES = { down: [0, -1], up: [0, 1], right: [90, 1], left: [90, -1] } as const;

/** The exact place of a part in the box. `tree` = all panels and hinges, `rootId` = the base panel of the part. */
export function restOf(tree: Pick<FoldTree, "panels" | "hinges">, roots: ReadonlyMap<string, string>, rootId: string, seat: PartSeat, { thickness, clear, rise = 0, onEdges = false }: SeatGaps): PartRest {
  const flat = (pts: readonly Vec2[]) => pts.map((v) => ({ x: v.x, y: v.y, z: 0 }));
  const panel = (id: string) => tree.panels.find((p) => p.id === id)!;
  // A part is turned and moved by the middle of its panel as the sheet has it (baseMiddle).
  const own = extentOf(flat(panel(rootId).polygon));
  const middle: Vec3 = { x: (own.x[0] + own.x[1]) / 2, y: (own.y[0] + own.y[1]) / 2, z: 0 };
  if (seat.level === "stay" || seat.level === "hidden") return { onId: seat.onId, at: { x: middle.x, y: middle.y, z: 0 }, step: seat.step, from: { z: 0 } };

  const pose = seat.pose ?? "up";
  const deg = seat.turn ?? 0;
  const turn: NonNullable<PartRest["turn"]> = pose === "up" ? { z: deg } : pose === "down" ? { x: 180, z: deg } : { x: -90, z: deg, spin: seat.face ?? 0 };
  const heldBy = (by: PartRest["turn"]) => (pts: readonly Vec3[]) => extentOf(pts.map((p) => transformPoint(restTurn(by), { x: p.x - middle.x, y: p.y - middle.y, z: p.z })));
  const held = heldBy(turn);
  const shut = folded(tree, roots, rootId);
  const closed = held(shut.points);
  // Lying, its base decides where it goes, whatever hangs on it; standing, all of it.
  const base = pose === "stand" ? closed : held(flat(insideOutline(panel(rootId))));

  const on = extentOf(flat(insideOutline(panel(seat.onId))));
  // Hard boards: what goes into a box is as big as its outside, and has the room between the walls. What goes over one: the other way round.
  const outer = held(shut.outside(thickness));
  const more = (a: Range, b: Range): Range => [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
  const solid = pose === "stand" ? { x: more(closed.x, outer.x), y: more(closed.y, outer.y) } : held(flat(panel(rootId).polygon));
  const over = seat.level === "around" || seat.level === "over";
  const mine = !onEdges || (over && pose === "stand") ? base : over ? held(roomOn(tree, roots, rootId, thickness)) : solid;
  const theirs = !onEdges ? on : extentOf(seat.level === "floor" ? roomOn(tree, roots, seat.onId, thickness) : flat(panel(seat.onId).polygon));
  const there = (before?: number) => {
    const { world, points } = folded(tree, roots, roots.get(seat.onId)!, before);
    return Math.max(0, extentOf(points.map((p) => back(world.get(seat.onId)!, p))).z[1]);
  };
  const place = (k: "x" | "y") => {
    const align = seat[k] ?? "middle";
    const [first, second] = ALIGNS[align];
    const against = align === "in-start" || align === "in-end";
    const [to, part] = against ? [on[k], base[k]] : [theirs[k], mine[k]];
    // A part that goes around the other one has the wall itself: that one is further out.
    const wall = (thickness + clear) * (seat.level === "around" ? -1 : 1);
    const inside = align === "in-start" ? wall : align === "in-end" ? -wall : 0;
    return to[0] + second * length(to) - part[0] - first * length(part) + inside + (seat.shift?.[k] ?? 0);
  };
  const low = -closed.z[0];
  // The boards lie on the other side of their inside faces. What stands on its edges has nothing below them.
  const under = onEdges ? Math.max(low, -outer.z[0]) : thickness + low;
  const heights: Record<Exclude<PartSeat["level"], "stay" | "hidden">, () => number> = {
    floor: () => under + clear,
    over: () => Math.max(there(), low) + clear,
    rim: () => there() + low + clear + (pose === "up" ? rise : 0),
    around: () => (pose === "stand" ? low + 0.05 : -(thickness + clear)),
    beside: () => low,
  };
  let at: Vec3 = { x: place("x"), y: place("y"), z: heights[seat.level]() + (seat.shift?.z ?? 0) };

  // An opened lid: put on the rim first, then turned up about the edge it hangs on.
  let final = turn;
  if (seat.open && pose === "down" && seat.level === "rim") {
    const edge = seat.edge ?? "down";
    const [spin, way] = EDGES[edge];
    const end = edge === "down" || edge === "right" ? 1 : 0;
    const pivot: Vec3 = { x: spin ? on.x[end] + (seat.shift?.x ?? 0) : at.x, y: spin ? at.y : on.y[end] + (seat.shift?.y ?? 0), z: there() + clear + (seat.shift?.z ?? 0) };
    const to = transformPoint(restTurn({ x: way * seat.open, z: -spin, spin }), { x: at.x - pivot.x, y: at.y - pivot.y, z: at.z - pivot.z });
    at = { x: to.x + pivot.x, y: to.y + pivot.y, z: to.z + pivot.z };
    final = { x: 180 + way * seat.open, z: deg + spin, ...(spin ? { spin } : {}) };
  }

  const waiting = heldBy(final)(folded(tree, roots, rootId, seat.step).points);
  const far = (k: "x" | "y") => seat.away ?? (length(on[k]) + length(waiting[k])) / 2 + Math.abs(at[k] - (on[k][0] + on[k][1]) / 2) + ENTRY_ROOM;
  const from: PartRest["from"] =
    seat.from === "left" ? { x: -far("x") } : seat.from === "right" ? { x: far("x") } : seat.from === "up" ? { y: -far("y") } : seat.from === "down" ? { y: far("y") } : { z: seat.away ?? length(waiting.z) + there(seat.step) + ENTRY_ROOM };
  const to = seat.hopTo ?? "above";
  const hop: PartRest["hop"] = seat.hop === undefined ? undefined : to === "above" ? { up: seat.hop } : to === "left" ? { x: -seat.hop } : to === "right" ? { x: seat.hop } : { y: to === "up" ? -seat.hop : seat.hop };
  return { onId: seat.onId, at, turn: final, step: seat.step, from, ...(seat.away !== undefined ? { exact: true as const } : {}), ...(hop ? { hop } : {}) };
}
