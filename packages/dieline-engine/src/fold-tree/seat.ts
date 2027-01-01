import type { PartSeat, SeatAlign } from "../templates/imported-fold";
import { ENTRY_ROOM, foldTree, restTurn, transformPoint, type Mat4, type Vec3 } from "./fold3d";
import type { FoldTree, Hinge, PartRest } from "./types";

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
function folded(tree: Pick<FoldTree, "panels" | "hinges">, roots: ReadonlyMap<string, string>, rootId: string, before?: number): { world: Map<string, Mat4>; points: Vec3[] } {
  const angle = (h: Hinge) => {
    if (before === undefined) return h.foldAngleDeg;
    const done = [...(h.earlier ?? []), { order: h.foldOrder ?? 1, angleDeg: h.foldAngleDeg }].filter((f) => f.order < before);
    return done.at(-1)?.angleDeg ?? 0;
  };
  const panels = tree.panels.filter((p) => roots.get(p.id) === rootId);
  const hinges = tree.hinges.filter((h) => roots.get(h.childId) === rootId).map((h): Hinge => ({ id: h.id, parentId: h.parentId, childId: h.childId, a: h.a, b: h.b, foldAngleDeg: angle(h) }));
  const world = foldTree({ rootId, panels, hinges });
  return { world, points: panels.flatMap((p) => p.polygon.map((v) => transformPoint(world.get(p.id)!, { x: v.x, y: v.y, z: 0 }))) };
}

/** An opened lid turns about one edge of the panel it goes to: the turn about the upright that brings that edge to x, and the way it goes up. */
const EDGES = { down: [0, -1], up: [0, 1], right: [90, 1], left: [90, -1] } as const;

/** The exact place of a part in the box. `tree` = all panels and hinges, `rootId` = the base panel of the part. */
export function restOf(tree: Pick<FoldTree, "panels" | "hinges">, roots: ReadonlyMap<string, string>, rootId: string, seat: PartSeat, { thickness, clear, rise = 0 }: SeatGaps): PartRest {
  const outline = (id: string) => extentOf(tree.panels.find((p) => p.id === id)!.polygon.map((v) => ({ x: v.x, y: v.y, z: 0 })));
  const own = outline(rootId);
  const middle: Vec3 = { x: (own.x[0] + own.x[1]) / 2, y: (own.y[0] + own.y[1]) / 2, z: 0 };
  if (seat.level === "stay" || seat.level === "hidden") return { onId: seat.onId, at: { x: middle.x, y: middle.y, z: 0 }, step: seat.step, from: { z: 0 } };

  const pose = seat.pose ?? "up";
  const deg = seat.turn ?? 0;
  const turn: NonNullable<PartRest["turn"]> = pose === "up" ? { z: deg } : pose === "down" ? { x: 180, z: deg } : { x: -90, z: deg, spin: seat.face ?? 0 };
  const heldBy = (by: PartRest["turn"]) => (pts: readonly Vec3[]) => extentOf(pts.map((p) => transformPoint(restTurn(by), { x: p.x - middle.x, y: p.y - middle.y, z: p.z })));
  const held = heldBy(turn);
  const closed = held(folded(tree, roots, rootId).points);
  // Lying, its base decides where it goes, whatever hangs on it; standing, all of it.
  const base = pose === "stand" ? closed : held(tree.panels.find((p) => p.id === rootId)!.polygon.map((v) => ({ x: v.x, y: v.y, z: 0 })));

  const on = outline(seat.onId);
  const there = (before?: number) => {
    const { world, points } = folded(tree, roots, roots.get(seat.onId)!, before);
    return Math.max(0, extentOf(points.map((p) => back(world.get(seat.onId)!, p))).z[1]);
  };
  const place = (to: Range, part: Range, align: SeatAlign = "middle", shift = 0) => {
    const [mine, theirs] = ALIGNS[align];
    // A part that goes around the other one has the wall itself: that one is further out.
    const wall = (thickness + clear) * (seat.level === "around" ? -1 : 1);
    const inside = align === "in-start" ? wall : align === "in-end" ? -wall : 0;
    return to[0] + theirs * length(to) - part[0] - mine * length(part) + inside + shift;
  };
  const low = -closed.z[0];
  const heights: Record<Exclude<PartSeat["level"], "stay" | "hidden">, () => number> = {
    floor: () => thickness + clear + low,
    over: () => Math.max(there(), low) + clear,
    rim: () => there() + low + clear + (pose === "up" ? rise : 0),
    around: () => (pose === "stand" ? low + 0.05 : -(thickness + clear)),
    beside: () => low,
  };
  let at: Vec3 = { x: place(on.x, base.x, seat.x, seat.shift?.x), y: place(on.y, base.y, seat.y, seat.shift?.y), z: heights[seat.level]() + (seat.shift?.z ?? 0) };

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
