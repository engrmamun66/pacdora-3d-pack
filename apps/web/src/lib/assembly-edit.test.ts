import { describe, expect, it } from "vitest";
import { foldTree, pieceRoots, restOf, transformPoint, validateFoldSetup, type FoldSetup, type PartSeat } from "@packaging/dieline-engine";
import { applyAssemblySteps, assemblyQueue, assemblySteps, lastStep, letMove, moveFoldRow, partsOn, placeItem, setBase, setHow, setLevel, setMainPart, setSeat, setSeatStep, setStillShift, shiftPart, stillShift } from "./assembly-edit";
import { addToStep, moveChip, removeChip } from "./quick-sort";

const sq = (x: number) => [x, 0, x + 10, 0, x + 10, 10, x, 10];
const panel = (id: string, x: number) => ({ id, label: id, role: "body" as const, printable: true, polygon: sq(x) });
const hinge = (id: string, parentId: string, childId: string, x: number, order: number) => ({ id, parentId, childId, line: [x, 0, x, 10] as const, angleDeg: 90, order });
const part = (rootId: string, seat: PartSeat) => ({ rootId, placement: { mode: "inside" as const }, name: rootId, seat });
/** A main part a-b-c, a tray t-u on a, a lid l on the tray, and a board x that is not used. */
const setup = (): FoldSetup => ({
  rootId: "a",
  mainName: "Main",
  panels: [panel("a", 0), panel("b", 10), panel("c", 20), panel("t", 40), panel("u", 50), panel("l", 70), panel("x", 90)],
  hinges: [hinge("ab", "a", "b", 10, 3), hinge("bc", "b", "c", 20, 4), hinge("tu", "t", "u", 50, 1)],
  parts: [part("t", { onId: "a", level: "floor", step: 2 }), part("l", { onId: "t", level: "over", pose: "down", step: 5 }), part("x", { onId: "a", level: "hidden", step: 1 })],
});
const steps = (s: FoldSetup) => assemblySteps(s).map((items) => items.map((i) => i.key).join(" "));

describe("the steps of a split template", () => {
  it("lists folds and moves together, without what is not in the box", () => {
    expect(steps(setup())).toEqual(["tu", "move:t", "ab", "bc", "move:l"]);
  });

  it("puts an item together with a step, or between two", () => {
    expect(steps(placeItem(setup(), "ab", 1))).toEqual(["ab tu", "move:t", "bc", "move:l"]);
    expect(steps(placeItem(setup(), "move:l", 0.5))).toEqual(["move:l", "tu", "move:t", "ab", "bc"]);
    expect(steps(placeItem(setup(), "tu", 5.5))).toEqual(["move:t", "ab", "bc", "move:l", "tu"]);
    expect(assemblySteps(placeItem(setup(), "ab", 1)).map((s) => s[0]!.step)).toEqual([1, 2, 3, 4]);
    expect(validateFoldSetup(placeItem(setup(), "ab", 1))).toEqual([]);
  });

  it("never bends a line twice at once or in the wrong order", () => {
    const twice: FoldSetup = { ...setup(), hinges: setup().hinges.map((h) => (h.id === "bc" ? { ...h, earlier: [{ order: 1, angleDeg: -90 }] } : h)) };
    expect(steps(twice)).toEqual(["bc@0 tu", "move:t", "ab", "bc", "move:l"]);
    expect(placeItem(twice, "bc", 1)).toBe(twice);
    expect(placeItem(twice, "bc@0", 5.5)).toBe(twice);
  });
});

describe("Quick sort of a split template", () => {
  it("opens with every fold and move in the step it has, and changes nothing by itself", () => {
    const now = setup();
    expect(assemblyQueue(now).map((q) => `${q.step} ${q.id}`)).toEqual(["1 tu", "2 move:t", "3 ab", "4 bc", "5 move:l"]);
    expect(applyAssemblySteps(now, assemblyQueue(now))).toBe(now);
    expect(applyAssemblySteps(now, [])).toBe(now);
    const twice: FoldSetup = { ...now, hinges: now.hinges.map((h) => (h.id === "bc" ? { ...h, earlier: [{ order: 1, angleDeg: -90 }] } : h)) };
    expect(assemblyQueue(twice).filter((q) => q.id === "bc").map((q) => [q.step, q.angleDeg])).toEqual([[1, -90], [4, 90]]);
    expect(applyAssemblySteps(twice, assemblyQueue(twice))).toBe(twice);
  });

  it("puts what was clicked first, and the rest after it in the order it had", () => {
    const next = applyAssemblySteps(setup(), [{ key: "ab#1", id: "ab", step: 1 }, { key: "move:t#1", id: "move:t", step: 3 }]);
    expect(steps(next)).toEqual(["ab", "move:t", "tu", "bc", "move:l"]);
    expect(assemblySteps(next).map((s) => s[0]!.step)).toEqual([1, 2, 3, 4, 5]);
    expect(validateFoldSetup(next)).toEqual([]);
  });

  it("moves a chip, bends a line in two steps, and keeps every place", () => {
    const now = setup();
    const moved = applyAssemblySteps(now, moveChip(assemblyQueue(now), "move:t#1", 5)!);
    expect(steps(moved)).toEqual(["tu", "ab", "bc", "move:t move:l"]);
    const { step: _a, ...was } = now.parts![0]!.seat!;
    const { step: _b, ...is } = moved.parts![0]!.seat!;
    void _a;
    void _b;
    expect(is).toEqual(was);
    const again = applyAssemblySteps(now, addToStep(assemblyQueue(now), "ab", 5, 90));
    expect(steps(again)).toEqual(["tu", "move:t", "ab@0", "bc", "ab move:l"]);
    expect(steps(applyAssemblySteps(again, removeChip(assemblyQueue(again), "ab#2")))).toEqual(steps(now));
  });

  it("brings a part that was not in the box in when it is clicked", () => {
    const next = applyAssemblySteps(setup(), [...assemblyQueue(setup()), { key: "move:x#1", id: "move:x", step: 6 }]);
    expect(steps(next)).toEqual(["tu", "move:t", "ab", "bc", "move:l", "move:x"]);
    expect(next.parts![2]!.seat).toEqual({ onId: "a", level: "floor", step: 6 });
  });

  it("leaves out lines that are not in the box", () => {
    const hidden = setLevel(setup(), "t", "hidden");
    expect(applyAssemblySteps(hidden, [{ key: "tu#1", id: "tu", step: 1 }, { key: "zz#1", id: "zz", step: 2 }])).toBe(hidden);
  });

  it("drags a fold to another row of its part, past what the other parts do", () => {
    expect(steps(moveFoldRow(setup(), "bc", 0))).toEqual(["tu", "move:t", "bc", "ab", "move:l"]);
    expect(steps(moveFoldRow(setup(), "ab", 1))).toEqual(["tu", "move:t", "bc", "ab", "move:l"]);
    expect(moveFoldRow(setup(), "ab", 0)).toEqual(setup());
    expect(moveFoldRow(setup(), "move:t", 1)).toEqual(setup());
  });
});

describe("the last step", () => {
  it("is the highest number of all the parts, of a fold or of a place", () => {
    expect(lastStep(setup())).toBe(5); // the lid goes to its place
    expect(lastStep(shiftPart(shiftPart(setup(), 0, 1), 0, 1))).toBe(6); // a fold of the main part
    expect(lastStep(setSeatStep(setup(), "t", 9))).toBe(9);
  });

  it("can leave out the place of one part, however high its step is", () => {
    expect(lastStep(setup(), "l")).toBe(4); // the last fold
    expect(lastStep(setSeatStep(setup(), "t", 25), "t")).toBe(5); // the lid
  });

  it("leaves out a part that is not in the box, and is 1 when nothing happens", () => {
    expect(lastStep(setSeatStep(setup(), "x", 40))).toBe(5);
    expect(lastStep({ rootId: "a", panels: setup().panels, hinges: [] })).toBe(1);
  });
});

describe("Step + and Step - of a part", () => {
  const at = (s: FoldSetup) => assemblySteps(s).flat().map((i) => `${i.key} ${i.step}`);

  it("moves the folds of a part and the step it goes to its place in, and nothing else", () => {
    const later = shiftPart(setup(), 1, 1);
    expect(at(later)).toEqual(["tu 2", "ab 3", "move:t 3", "bc 4", "move:l 5"]);
    expect(validateFoldSetup(later)).toEqual([]);
    expect(shiftPart(later, 1, -1)).toEqual(setup());
  });

  it("moves the folds of the main part", () => {
    expect(at(shiftPart(setup(), 0, 1))).toEqual(["tu 1", "move:t 2", "ab 4", "bc 5", "move:l 5"]);
    expect(at(shiftPart(setup(), 0, -1))).toEqual(["tu 1", "ab 2", "move:t 2", "bc 3", "move:l 5"]);
  });

  it("does nothing past step 1 or step 100, for the folds and for the place", () => {
    const now = setup();
    expect(shiftPart(now, 1, -1)).toBe(now); // its fold is in step 1
    const first = setSeatStep({ ...now, hinges: now.hinges.map((h) => (h.id === "tu" ? { ...h, order: 3 } : h)) }, "t", 1);
    expect(shiftPart(first, 1, -1)).toBe(first); // it goes to its place in step 1
    const last = setSeatStep(now, "t", 100);
    expect(shiftPart(last, 1, 1)).toBe(last);
  });
});

describe("the place of a part", () => {
  it("brings a part in as the last step and takes it out again", () => {
    const seen = setLevel(setup(), "x", "floor");
    expect(steps(seen)).toEqual(["tu", "move:t", "ab", "bc", "move:l", "move:x"]);
    expect(steps(setLevel(seen, "x", "hidden"))).toEqual(steps(setup()));
    expect(steps(setLevel(setup(), "t", "stay"))).toEqual(["tu", "ab", "bc", "move:l"]);
  });

  it("moves what lay on a part that leaves the box to the main part", () => {
    const next = setLevel(setup(), "t", "hidden");
    expect(next.parts![1]!.seat!.onId).toBe("a");
    expect(steps(next)).toEqual(["ab", "bc", "move:l"]);
    expect(validateFoldSetup(next)).toEqual([]);
  });

  it("keeps only the words that say something", () => {
    const next = setSeat(setSeat(setup(), "l", { x: "start", shift: { z: 4 }, face: 90 }), "l", { x: "middle", turn: 90, shift: { z: 0 } });
    expect(next.parts![1]!.seat).toEqual({ onId: "t", level: "over", pose: "down", turn: 90, step: 5 });
  });

  it("knows what lies on a part", () => {
    expect([...partsOn(setup(), "t")]).toEqual(["l"]);
    expect([...partsOn(setup(), "a")].sort()).toEqual(["l", "t"]);
    expect([...partsOn(setup(), "l")]).toEqual([]);
  });

  it("lets another part lie still: the old one goes to it in the same step, or next to it when it can not", () => {
    const next = setMainPart(setup(), "t");
    expect([next.rootId, next.mainName, next.parts!.map((p) => p.rootId)]).toEqual(["t", "t", ["a", "l", "x"]]);
    expect(steps(next)).toEqual(["tu", "move:a", "ab", "bc", "move:l"]);
    expect(validateFoldSetup(next)).toEqual([]);
    const lid = setMainPart(setup(), "l");
    expect(lid.parts![0]!.seat).toEqual({ onId: "l", level: "beside", x: "after", from: "right", step: 5 });
    expect(steps(lid).at(-1)).toBe("move:a");
    expect(validateFoldSetup(lid)).toEqual([]);
  });

  it("keeps where the parts lie on the sheet when another one lies still", () => {
    const now = { ...setup(), mainAt: { x: 5, y: 0 } };
    now.parts = now.parts!.map((p) => (p.rootId === "t" ? { ...p, at: { x: 0, y: 7 } } : p));
    const next = setMainPart(now, "t");
    expect([next.mainAt, next.parts![0]!.at]).toEqual([{ x: 0, y: 7 }, { x: 5, y: 0 }]);
  });

  it("holds a part the way that goes with its place, and leaves a place it has already as it is", () => {
    const now = setup();
    expect(setHow(now, "t", "floor")).toBe(now);
    expect(setHow(now, "t", "over").parts![0]!.seat).toEqual({ onId: "a", level: "over", pose: "down", step: 2 });
    expect(setHow(now, "l", "rim").parts![1]!.seat).toEqual({ onId: "t", level: "rim", pose: "down", step: 5 });
    expect(setHow(now, "l", "floor").parts![1]!.seat).toEqual({ onId: "t", level: "floor", step: 5 });
    const next = setHow(now, "t", "beside");
    expect(next.parts![0]!.seat).toEqual({ onId: "a", level: "beside", x: "after", from: "right", step: 2 });
    expect(setHow(next, "t", "floor")).toEqual(now);
    expect(setSeatStep(now, "l", 1).parts![1]!.seat!.step).toBe(1);
  });

  it("makes another panel the base, and what stays in its place still hangs on the base", () => {
    const next = setBase(setup(), "b");
    expect([next.rootId, next.parts!.map((p) => p.seat!.onId)]).toEqual(["b", ["a", "t", "b"]]);
    expect(validateFoldSetup(next)).toEqual([]);
    expect(setBase(setup(), "u").parts![0]!.rootId).toBe("u");
  });
});

describe("moving the part that lies still", () => {
  /** Where the first corner of a panel is in the closed box. */
  const corner = (s: FoldSetup, id: string) => {
    const panels = s.panels.map(({ polygon, ...p }) => ({ ...p, polygon: polygon.flatMap((x, i) => (i % 2 === 0 ? [{ x, y: polygon[i + 1]! }] : [])) }));
    const hinges = s.hinges.map((h) => ({ id: h.id, parentId: h.parentId, childId: h.childId, a: { x: h.line[0], y: h.line[1] }, b: { x: h.line[2], y: h.line[3] }, foldAngleDeg: h.angleDeg }));
    const roots = pieceRoots({ panels, hinges });
    const parts = s.parts!.filter((p) => p.seat!.level !== "hidden").map((p) => ({ rootId: p.rootId, placement: p.placement, rest: restOf({ panels, hinges }, roots, p.rootId, p.seat!, { thickness: 1, clear: 0 }) }));
    const at = panels.find((p) => p.id === id)!.polygon[0]!;
    return transformPoint(foldTree({ rootId: s.rootId, panels, hinges, parts }).get(id)!, { ...at, z: 0 });
  };
  const moved = (from: FoldSetup, to: FoldSetup, id: string) => {
    const [a, b] = [corner(from, id), corner(to, id)];
    return [b.x - a.x, b.y - a.y, b.z - a.z].map((v) => Math.round(v * 1000) / 1000 || 0);
  };

  it("moves everything that goes to it the other way, also what goes to one of its walls", () => {
    // l lies on t, and x now goes to the wall b.
    const now = setSeat(setLevel(setup(), "x", "floor"), "x", { onId: "b" });
    const next = setStillShift(now, { x: 2, y: 3, z: 5 });
    expect(stillShift(next)).toEqual({ x: 2, y: 3, z: 5 });
    expect(moved(now, next, "a")).toEqual([0, 0, 0]);
    for (const id of ["t", "u", "l", "x"]) expect(moved(now, next, id)).toEqual([-2, -3, -5]);
    expect(validateFoldSetup(next)).toEqual([]);
    expect(setStillShift(next, { x: 0, y: 0, z: 0 })).toEqual(now);
  });

  it("says how far it is when what goes to it was moved, and puts it back", () => {
    const now = setSeat(setup(), "t", { shift: { z: -180 } });
    expect(stillShift(now)).toEqual({ x: 0, y: 0, z: 180 });
    expect(setStillShift(now, { z: 0 })).toEqual(setup());
  });

  it("can be the one that moves, and the closed box stays as it is", () => {
    const box = setSeat(setLevel(setup(), "x", "floor"), "x", { onId: "b" }); // x goes to a wall of it
    const places: Partial<PartSeat>[] = [{}, { x: "start", shift: { y: 3, z: 4 } }, { x: "in-end", y: "on-start" }, { level: "around", from: "right", away: 50 }, { level: "beside", x: "after", from: "right", hop: 6, hopTo: "left" }];
    for (const place of places) {
      const now: FoldSetup = { ...box, parts: box.parts!.map((p) => (p.rootId === "t" ? { ...p, seat: { onId: "a", level: "floor", step: 2, ...place } } : p)) };
      const { setup: next, to } = letMove(now)!;
      expect([to, next.rootId, next.parts![0]!.rootId]).toEqual(["t", "t", "a"]);
      expect(validateFoldSetup(next)).toEqual([]);
      const by = moved(now, next, "a");
      for (const id of ["b", "c", "t", "u", "l", "x"]) moved(now, next, id).forEach((v, i) => expect(v).toBeCloseTo(by[i]!, 3));
      // Back again is the same box, and comes together the same way.
      expect(setMainPart(next, "a").parts!.find((p) => p.rootId === "t")!.seat).toEqual(now.parts![0]!.seat);
    }
  });

  it("comes from the other side, and slides under what it came down on", () => {
    const seat = (s: FoldSetup) => letMove(s)!.setup.parts![0]!.seat!;
    expect(seat(setup())).toEqual({ onId: "t", level: "around", from: "left", step: 2 });
    expect(seat(setSeat(setup(), "t", { from: "right", away: 40, hop: 0 }))).toEqual({ onId: "t", level: "around", from: "left", away: 40, hop: 0, step: 2 });
  });

  it("does not move when the box would be turned over on the other part", () => {
    for (const patch of [{ pose: "down" }, { pose: "stand" }, { turn: 90 }, { onId: "b" }] as const) expect(letMove(setSeat(setup(), "t", patch))).toBeNull();
    expect(letMove(setLevel(setup(), "t", "rim"))).toBeNull();
  });

  it("has nothing to move when no part goes to it", () => {
    const alone = { ...setup(), parts: setup().parts!.map((p) => ({ ...p, seat: { onId: "a", level: "stay" as const, step: 1 } })) };
    expect(stillShift(alone)).toBeNull();
    expect(setStillShift(alone, { z: 5 })).toBe(alone);
  });
});
