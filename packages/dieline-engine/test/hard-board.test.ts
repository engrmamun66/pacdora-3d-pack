import { describe, expect, it } from "vitest";
import { flatPoint, foldTree, insideEdges, insideOutline, pieceRoots, restOf, transformPoint, type FoldTree, type Hinge, type Panel, type PartSeat, type Vec2 } from "../src";

/** Hard boards drawn by the outside of the box: cut at a slant at the folds, which turn about the outer face. */
const T = 2;
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const board = (id: string, polygon: Vec2[], inset?: number[]): Panel => ({ id, role: "body", label: "", printable: true, polygon, ...(inset ? { inset } : {}) });
const round = (v: number) => Math.round(v * 1000) / 1000 || 0;
const box = (pts: readonly { x: number; y: number; z?: number }[]) => (["x", "y", "z"] as const).map((k) => { const at = pts.map((p) => p[k] ?? 0); return [round(Math.min(...at)), round(Math.max(...at))]; });

describe("the inside face of a board", () => {
  it("is the same as the outside face without slants", () => {
    const plain = board("a", rect(0, 0, 100, 60));
    expect(insideEdges(plain)).toBeNull();
    expect(insideOutline(plain)).toBe(plain.polygon);
    expect(insideOutline({ ...plain, inset: [0, 0, 0, 0] })).toBe(plain.polygon);
  });

  it("is smaller at the slanted edges, whichever way round the outline goes", () => {
    const poly = rect(0, 0, 100, 60);
    const want = [[2, 98], [2, 60], [0, 0]];
    expect(box(insideOutline(board("a", poly, [2, 2, 0, 2])))).toEqual(want);
    expect(box(insideOutline(board("a", [...poly].reverse(), [0, 2, 2, 2])))).toEqual(want);
  });

  it("has a step in a straight edge that is slanted in one part only", () => {
    const poly = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }];
    const face = insideOutline(board("a", poly, [2, 0, 0, 0, 0]));
    expect(face.map((p) => [p.x, p.y])).toEqual([[60, 2], [60, 0], [100, 0], [100, 60], [0, 60], [0, 2]]);
  });
});

describe("a fold that turns under the inside face", () => {
  const fold: Hinge = { id: "f", parentId: "floor", childId: "wall", a: { x: 0, y: 60 }, b: { x: 100, y: 60 }, foldAngleDeg: 90, foldOrder: 1 };
  const tree = (depth?: number): FoldTree => ({ rootId: "floor", panels: [board("floor", rect(0, 0, 100, 60)), board("wall", rect(0, 60, 100, 90))], hinges: [{ ...fold, ...(depth ? { depth } : {}) }], parts: [] });
  const at = (t: FoldTree, z: number, progress = 1) => transformPoint(foldTree(t, { progress }).get("wall")!, { x: 0, y: 60, z });

  it("keeps the line of the outer face in its place, at every angle", () => {
    for (const progress of [0, 0.3, 1]) {
      const p = at(tree(T), -T, progress);
      expect([p.x, p.y, p.z].map(round)).toEqual([0, 60, -T]);
    }
  });

  it("brings the inside face one board further in, and nothing changes without it", () => {
    const [inner, plain] = [at(tree(T), 0), at(tree(), 0)];
    expect([inner.y, inner.z].map(round)).toEqual([58, -2]);
    expect([plain.y, plain.z].map(round)).toEqual([60, 0]);
  });
});

describe("the place of a part of hard board", () => {
  /** A floor of 100 x 60 with a wall at each long side, measured outside; and a ring of two walls, or a plate, that goes on it. */
  const hinge = (id: string, parentId: string, childId: string, y: number, x0 = 0, x1 = 100): Hinge => ({ id, parentId, childId, a: { x: x0, y }, b: { x: x1, y }, foldAngleDeg: 90, foldOrder: 1, depth: T });
  const panels = [
    board("floor", rect(0, 0, 100, 60), [2, 0, 2, 0]),
    board("back", rect(0, -30, 100, 0), [0, 0, 2, 0]),
    board("front", rect(0, 60, 100, 90), [2, 0, 0, 0]),
    board("plate", rect(200, 0, 300, 55)),
    board("wall", rect(400, 0, 450, 40), [0, 2, 0, 0]),
    board("next", rect(450, 0, 480, 40), [0, 0, 0, 2]),
  ];
  const hinges = [hinge("b", "floor", "back", 0), hinge("f", "floor", "front", 60), { ...hinge("n", "wall", "next", 0), a: { x: 450, y: 0 }, b: { x: 450, y: 40 } }];
  const tree = { panels, hinges };
  const roots = pieceRoots(tree);
  const seated = (rootId: string, seat: Partial<PartSeat>, onEdges = true) => {
    const rest = restOf(tree, roots, rootId, { onId: "floor", level: "floor", step: 1, ...seat }, { thickness: T, clear: 0.4, onEdges });
    const here = (id: string) => roots.get(id) === "floor" || roots.get(id) === rootId;
    const world = foldTree({ rootId: "floor", panels: panels.filter((p) => here(p.id)), hinges: hinges.filter((h) => here(h.childId)), parts: [{ rootId, placement: { mode: "inside" }, rest }] });
    return (id: string) => box(panels.find((p) => p.id === id)!.polygon.map((v) => transformPoint(world.get(id)!, flatPoint(v))));
  };

  it("lies on the floor with its own board between, as before", () => {
    for (const onEdges of [true, false]) expect(seated("plate", {}, onEdges)("plate")[2]).toEqual([2.4, 2.4]);
  });

  it("stands on the floor itself: nothing of it lies under its edges", () => {
    expect(seated("wall", { pose: "stand" })("wall")[2]).toEqual([0.4, 40.4]);
    expect(seated("wall", { pose: "stand" }, false)("wall")[2]).toEqual([2.4, 42.4]);
  });

  it("is in the middle between the walls by its outside", () => {
    // 55 wide between the boards of two walls: 2 to 58.
    expect(seated("plate", {})("plate")[1]).toEqual([2.5, 57.5]);
  });

  it("ends at the board of the wall, not where the drawing ends", () => {
    expect(seated("plate", { y: "start" })("plate")[1]).toEqual([2, 57]);
    expect(seated("plate", { y: "end" })("plate")[1]).toEqual([3, 58]);
  });
});
