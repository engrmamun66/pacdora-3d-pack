import { describe, expect, it } from "vitest";
import { foldTree, partFits, pieceRoots, restOf, transformPoint, validateFoldSetup, type FoldSetup, type FoldTree, type Mat4, type PartPlacement } from "@packaging/dieline-engine";
import { assemblySteps, autoPlace, awayOf, choosePlace, howOf, makeMainPiece, oneList, setHow, setSeat, setSide, setTarget, sideOf, takePlace } from "./assembly-edit";
import { compactOrders } from "./fold-edit";
import { mergePanels } from "./panel-edit";

/** A rectangle on the sheet. */
const panel = (id: string, x: number, y: number, w: number, h: number) => ({ id, label: id, role: "body" as const, printable: true, polygon: [x, y, x + w, y, x + w, y + h, x, y + h] });
const hinge = (parentId: string, childId: string, line: readonly [number, number, number, number], order: number) => ({ id: `${parentId}${childId}`, parentId, childId, line, angleDeg: 90, order });

/** A sleeve of four panels (base `s`, 100 wide, 60 deep, 20 high, open left and right) and, to its right, a tray with four walls (base `t`). */
const sleeve = (placement: PartPlacement = { mode: "open", openDeg: 30 }): FoldSetup => ({
  rootId: "s",
  panels: [panel("s", 0, 100, 100, 60), panel("s1", 0, 80, 100, 20), panel("s2", 0, 20, 100, 60), panel("s3", 0, 160, 100, 20), panel("t", 200, 100, 98, 58), panel("t1", 200, 82, 98, 18), panel("t2", 200, 158, 98, 18), panel("t3", 182, 100, 18, 58), panel("t4", 298, 100, 18, 58)],
  hinges: [hinge("s", "s1", [0, 100, 100, 100], 1), hinge("s1", "s2", [0, 80, 100, 80], 2), hinge("s", "s3", [0, 160, 100, 160], 1), hinge("t", "t1", [200, 100, 298, 100], 1), hinge("t", "t2", [200, 158, 298, 158], 1), hinge("t", "t3", [200, 100, 200, 158], 2), hinge("t", "t4", [298, 100, 298, 158], 2)],
  parts: [{ rootId: "t", placement }],
});
const seat = (s: FoldSetup) => s.parts![0]!.seat!;
const steps = (s: FoldSetup) => assemblySteps(s).map((items) => items.map((i) => i.key).join(" "));

const tree = (s: FoldSetup, thickness = 0): FoldTree => {
  const pts = (p: readonly number[]) => p.flatMap((x, i) => (i % 2 ? [] : [{ x, y: p[i + 1]! }]));
  const panels = s.panels.map((p) => ({ ...p, polygon: pts(p.polygon) }));
  const hinges = s.hinges.map((h) => ({ id: h.id, parentId: h.parentId, childId: h.childId, a: { x: h.line[0], y: h.line[1] }, b: { x: h.line[2], y: h.line[3] }, foldAngleDeg: h.angleDeg, foldOrder: h.order }));
  const roots = pieceRoots({ panels, hinges });
  return { rootId: s.rootId, panels, hinges, parts: s.parts!.map((p) => ({ rootId: p.rootId, placement: p.placement, ...(p.timing ? { timing: p.timing } : {}), ...(p.seat ? { rest: restOf({ panels, hinges }, roots, p.rootId, p.seat, { thickness, clear: 0 }) } : {}) })) };
};
/** The corners of a panel in the closed box, rounded. */
const corners = (t: FoldTree, world: Map<string, Mat4>, id: string) => t.panels.find((p) => p.id === id)!.polygon.map((v) => { const q = transformPoint(world.get(id)!, { ...v, z: 0 }); return [q.x, q.y, q.z].map((n) => Math.round(n * 1000) / 1000 || 0); });
const closed = (s: FoldSetup, id: string) => corners(tree(s), foldTree(tree(s)), id);

describe("the exact place of a piece of an ordinary template", () => {
  it("slides a tray into a sleeve through its open end, as the last step", () => {
    const next = choosePlace(sleeve(), "t", "floor");
    expect(seat(next)).toEqual({ onId: "s", level: "floor", from: "right", step: 3 });
    expect(steps(next)).toEqual(["ss1 ss3 tt1 tt2", "s1s2 tt3 tt4", "move:t"]);
    expect(validateFoldSetup(next)).toEqual([]);
    // In the middle of the sleeve, on its floor.
    expect(closed(next, "t")).toEqual([[1, 101, 0], [99, 101, 0], [99, 159, 0], [1, 159, 0]]);
    // On its way in it is outside the open end, level with the floor.
    const half = foldTree(tree(next), { progress: (2 + 0.6) / 3 });
    const xs = corners(tree(next), half, "t").map((p) => p[0]!);
    expect(Math.min(...xs)).toBeGreaterThan(100);
    expect(corners(tree(next), half, "t").every((p) => p[2] === 0)).toBe(true);
  });

  it("puts a sleeve over a tray the same way, and takes a lid from above", () => {
    const tray = makeMainPiece(sleeve(), "t");
    expect(tray.rootId).toBe("t");
    // Not an exact place yet: the old main body takes the simple place of the piece.
    expect(tray.parts).toEqual([{ rootId: "s", placement: { mode: "open", openDeg: 30 } }]);
    const over = choosePlace(tray, "s", "around");
    expect(seat(over)).toEqual({ onId: "t", level: "around", from: "left", step: 3 });
    expect(seat(setHow(over, "s", "over"))).toEqual({ onId: "t", level: "over", pose: "down", step: 3 });
    // The other way round when the main body changes again.
    const back = makeMainPiece(over, "s");
    expect(back.rootId).toBe("s");
    expect(seat(back)).toEqual({ onId: "s", level: "floor", from: "right", step: 3 });
    expect(validateFoldSetup(back)).toEqual([]);
  });

  it("keeps the side it comes from when the panel changes, unless the new one is not a sleeve", () => {
    const next = choosePlace(sleeve(), "t", "floor");
    expect(seat(setTarget(next, "t", "s2")).from).toBe("right");
    expect(seat(setTarget(setSeat(next, "t", { from: "left" }), "t", "s2")).from).toBe("left");
  });

  it("stands next to a panel on the side that is asked for", () => {
    const next = choosePlace(sleeve(), "t", "beside");
    expect(sideOf(seat(next))).toBe("right");
    expect(closed(next, "t")[0]).toEqual([100, 101, 0]);
    const front = setSide(next, "t", "front");
    expect(sideOf(seat(front))).toBe("front");
    expect(closed(front, "t")[2]).toEqual([99, 100, 0]);
  });

  it("opens a lid about each edge of the panel, and closes it again", () => {
    const lid = choosePlace(sleeve(), "t", "open");
    expect(howOf(seat(lid))).toBe("open");
    expect(seat(lid)).toEqual({ onId: "s", level: "rim", pose: "down", open: 30, step: 3 });
    const shut = closed(setSeat(lid, "t", { open: 0 }), "t");
    expect(shut).toEqual(closed(setHow(lid, "t", "rim"), "t"));
    const turned = (edge: "down" | "up" | "left" | "right") => closed(setSeat(lid, "t", { open: 90, edge }), "t");
    // Opened by a quarter, the lid stands upright: all of its top is as far from the box as the lid is high (18).
    expect(turned("down").every((p) => p[1] === 160 + 18)).toBe(true);
    expect(turned("up").every((p) => p[1] === 100 - 18)).toBe(true);
    expect(turned("right").every((p) => p[0] === 100 + 18)).toBe(true);
    expect(turned("left").every((p) => p[0] === 0 - 18)).toBe(true);
    // Held with its open side up it is no lid any more.
    expect(seat(setSeat(lid, "t", { pose: "up" }))).toEqual({ onId: "s", level: "rim", step: 3 });
    expect(validateFoldSetup(setSeat(lid, "t", { open: 200 }))[0]).toContain("opening angle");
  });

  it("keeps the jump that was chosen for its way", () => {
    const next = choosePlace(sleeve(), "t", "floor");
    const jump = (patch: Parameters<typeof setSeat>[2]) => { const { hop, hopTo } = seat(setSeat(next, "t", patch)); return { hop, hopTo }; };
    expect(jump({ hop: 0, hopTo: "left" })).toEqual({ hop: 0, hopTo: undefined });
    expect(jump({ hop: 25, hopTo: "above" })).toEqual({ hop: 25, hopTo: undefined });
    expect(jump({ hop: 25, hopTo: "down" })).toEqual({ hop: 25, hopTo: "down" });
    const down = setSeat(next, "t", { hop: 25, hopTo: "down" });
    expect(tree(down).parts![0]!.rest!.hop).toEqual({ y: 25 });
    expect(seat(setSeat(down, "t", { from: "left" }))).toMatchObject({ hop: 25, hopTo: "down", from: "left" });
    expect(seat(setSeat(down, "t", { hop: undefined }))).toEqual(seat(next)); // automatic again
    expect(tree(next).parts![0]!.rest).not.toHaveProperty("hop");
    expect(closed(down, "t")).toEqual(closed(next, "t"));
    expect(validateFoldSetup(setSeat(next, "t", { hop: 9000 }))[0]).toContain("The jump of");
    // What the simple placement had goes along.
    expect(seat(takePlace(sleeve({ mode: "inside", hop: 0 }), "t")).hop).toBe(0);
  });

  it("starts its way in as far from its place as was chosen, from any side, and ends in the same place", () => {
    const next = choosePlace(sleeve(), "t", "floor");
    const from = (s: FoldSetup) => { const { from, exact } = tree(s).parts![0]!.rest!; return { from, exact }; };
    expect(from(next)).toEqual({ from: { x: awayOf(next, "t") }, exact: undefined });
    const near = setSeat(next, "t", { away: 40 });
    expect([awayOf(near, "t"), from(near)]).toEqual([40, { from: { x: 40 }, exact: true }]);
    expect(from(setSeat(near, "t", { from: "up" }))).toEqual({ from: { y: -40 }, exact: true });
    expect(from(setSeat(near, "t", { from: "above" }))).toEqual({ from: { z: 40 }, exact: true });
    expect(closed(near, "t")).toEqual(closed(next, "t"));
    expect(validateFoldSetup(near)).toEqual([]);
    expect(validateFoldSetup(setSeat(next, "t", { away: 0 }))).toHaveLength(1);
    // Automatic again.
    expect(setSeat(near, "t", { away: undefined })).toEqual(next);
  });

  it("starts from the place the piece has when only a detail is changed", () => {
    const cases: PartPlacement[] = [
      { mode: "open", openDeg: 30 },
      { mode: "open", openDeg: 112, gap: -5, offset: { z: 3 }, start: { from: "right" }, hop: 0 },
      { mode: "closed", offset: { x: 4, y: -2 } },
      { mode: "inside", gap: 2 },
      { mode: "auto" },
      { mode: "beside", side: "left", gap: 12, offset: { z: 7 } },
      { mode: "beside", side: "back", gap: 0 },
    ];
    for (const placement of cases) {
      const was = sleeve(placement);
      const now = takePlace(was, "t", partFits(tree(was))[0]!.auto);
      expect(validateFoldSetup(now)).toEqual([]);
      const [a, b] = [closed(was, "t"), closed(now, "t")];
      // (The simple placement keeps 0.3 mm free under a piece that stands in another.)
      a.forEach((p, i) => p.forEach((v, k) => expect(Math.abs(v - b[i]![k]!), `${JSON.stringify(placement)} corner ${i}`).toBeLessThan(0.31)));
    }
  });

  it("brings pieces that fold one after the other into one list of steps", () => {
    const s: FoldSetup = { ...sleeve(), parts: [{ rootId: "t", placement: { mode: "closed" }, timing: "after" }] };
    const list = oneList(s);
    expect(list.parts).toEqual([{ rootId: "t", placement: { mode: "closed" } }]);
    expect(steps(list)).toEqual(["ss1 ss3", "s1s2", "tt1 tt2", "tt3 tt4"]);
    expect(steps(choosePlace(s, "t", "over")).at(-1)).toBe("move:t");
    expect(oneList(sleeve())).toEqual(sleeve());
    for (const p of [0, 0.3, 0.55, 1]) {
      const [a, b] = [foldTree(tree(s), { progress: p }), foldTree(tree(list), { progress: p })];
      for (const [id, m] of a) m.forEach((v, i) => expect(v).toBeCloseTo(b.get(id)![i]!, 6));
    }
  });

  it("goes back to the simple placement", () => {
    expect(autoPlace(choosePlace(sleeve(), "t", "floor"), "t").parts).toEqual([{ rootId: "t", placement: { mode: "auto" } }]);
  });

  it("places a third piece against one that has an exact place", () => {
    const three: FoldSetup = { ...choosePlace(sleeve(), "t", "beside"), panels: [...sleeve().panels, panel("u", 400, 0, 10, 10)] };
    const s: FoldSetup = { ...three, parts: [...three.parts!, { rootId: "u", placement: { mode: "closed", relativeTo: "t" } }] };
    expect(validateFoldSetup(s)).toEqual([]);
    // On the rim of the tray, in its middle: 98 wide from x 100, 18 high.
    expect(closed(s, "u").map((p) => p[2])).toEqual([18, 18, 18, 18]);
    expect(Math.min(...closed(s, "u").map((p) => p[0]!))).toBe(144);
    // Placed on a piece that goes on it again: refused.
    expect(validateFoldSetup({ ...s, parts: [{ ...s.parts![0]!, seat: { ...s.parts![0]!.seat!, onId: "u" } }, s.parts![1]!] })[0]).toContain("goes on it again");
  });

  it("counts the step of the piece when the steps are closed up", () => {
    const next = choosePlace(sleeve(), "t", "floor");
    const wide: FoldSetup = { ...next, hinges: next.hinges.map((h) => ({ ...h, order: h.order * 10 })), parts: [{ ...next.parts![0]!, seat: { ...seat(next), step: 15 } }] };
    expect(steps(compactOrders(wide))).toEqual(["ss1 ss3 tt1 tt2", "move:t", "s1s2 tt3 tt4"]);
  });

  it("goes to the joined panel when the panel it goes to is joined with its parent", () => {
    const onWall = setTarget(choosePlace(sleeve(), "t", "floor"), "t", "s1");
    const joined = mergePanels(onWall, "ss1");
    if ("error" in joined) throw new Error(joined.error);
    expect(seat(joined.setup).onId).toBe("s");
    expect(validateFoldSetup(joined.setup)).toEqual([]);
  });
});
