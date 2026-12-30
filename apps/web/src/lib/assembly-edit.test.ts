import { describe, expect, it } from "vitest";
import { validateFoldSetup, type FoldSetup, type PartSeat } from "@packaging/dieline-engine";
import { assemblySteps, nudgeItem, nudgeStep, partsOn, placeItem, setLevel, setMainPart, setSeat } from "./assembly-edit";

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

  it("goes one place at a time: into the next step, then out of it", () => {
    const together = nudgeItem(setup(), "ab", 1);
    expect(steps(together)).toEqual(["tu", "move:t", "ab bc", "move:l"]);
    expect(steps(nudgeItem(together, "ab", 1))).toEqual(["tu", "move:t", "bc", "ab", "move:l"]);
    expect(steps(nudgeItem(setup(), "tu", -1))).toEqual(steps(setup()));
  });

  it("swaps whole steps", () => {
    expect(steps(nudgeStep(placeItem(setup(), "ab", 1), 1, 1))).toEqual(["move:t", "ab tu", "bc", "move:l"]);
    expect(nudgeStep(setup(), 1, -1)).toEqual(setup());
  });

  it("never bends a line twice at once or in the wrong order", () => {
    const twice: FoldSetup = { ...setup(), hinges: setup().hinges.map((h) => (h.id === "bc" ? { ...h, earlier: [{ order: 1, angleDeg: -90 }] } : h)) };
    expect(steps(twice)).toEqual(["bc@0 tu", "move:t", "ab", "bc", "move:l"]);
    expect(placeItem(twice, "bc", 1)).toBe(twice);
    expect(placeItem(twice, "bc@0", 5.5)).toBe(twice);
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

  it("lets another part lie still", () => {
    const next = setMainPart(setup(), "t");
    expect([next.rootId, next.mainName, next.parts!.map((p) => p.rootId)]).toEqual(["t", "t", ["a", "l", "x"]]);
    expect(steps(next).at(-1)).toBe("move:a");
    expect(validateFoldSetup(next)).toEqual([]);
  });
});
