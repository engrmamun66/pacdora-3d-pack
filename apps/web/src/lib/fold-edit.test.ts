import { describe, expect, it } from "vitest";
import { type FoldSetup, validateFoldSetup } from "@packaging/dieline-engine";
import { applyFoldSequence, applyFoldSteps, compactOrders, depthOf, linesKey, makeBase, makeMain, moveHinge, pieceMap, pieceNameOf, pieceOf, rootAt, rootsOf, setFront, setGround, setLift, setMainName, setStepAngle, setStepNumber, setTurnWhileFolding, shiftSteps, sortedFolds, sortedHinges, stepCount, stepsOf, updateHinge, updatePanel, updatePartMeta } from "./fold-edit";

const sq = [0, 0, 10, 0, 10, 10, 0, 10];
const setup: FoldSetup = {
  rootId: "a",
  panels: ["a", "b", "c"].map((id) => ({ id, label: id, role: "body" as const, printable: true, polygon: sq })),
  hinges: [
    { id: "h1", parentId: "a", childId: "b", line: [0, 0, 1, 0], angleDeg: 90, order: 1 },
    { id: "h2", parentId: "b", childId: "c", line: [0, 0, 1, 0], angleDeg: -90, order: 3 },
  ],
};

describe("fold edits", () => {
  it("re-roots a chain by turning hinges around", () => {
    const r = rootAt(setup, "c");
    expect(r.rootId).toBe("c");
    expect(r.hinges.map((h) => [h.id, h.parentId, h.childId])).toEqual([["h1", "b", "a"], ["h2", "c", "b"]]);
    expect(depthOf(r).get("a")).toBe(2);
    expect(rootAt(setup, "a")).toBe(setup);
    expect(rootAt(setup, "zzz")).toBe(setup);
  });
  it("updates panels and hinges without touching the original", () => {
    expect(updatePanel(setup, "b", { label: "Front" }).panels[1]!.label).toBe("Front");
    expect(updateHinge(setup, "h1", { angleDeg: 45 }).hinges[0]!.angleDeg).toBe(45);
    expect(setup.hinges[0]!.angleDeg).toBe(90);
  });
  it("lists and compacts fold steps", () => {
    expect(stepsOf(setup)).toEqual([1, 3]);
    expect(compactOrders(setup).hinges.map((h) => h.order)).toEqual([1, 2]);
  });
  it("linesKey changes when the lines change", () => {
    const a = { cut: [{ pts: [0, 0, 1, 1], closed: false }], crease: [] };
    expect(linesKey(a)).toBe(linesKey({ ...a }));
    expect(linesKey(a)).not.toBe(linesKey({ cut: [{ pts: [0, 0, 1, 2], closed: false }], crease: [] }));
  });
  describe("moveHinge", () => {
    const mk = (orders: number[]): FoldSetup => ({
      ...setup,
      hinges: orders.map((order, i) => ({ id: `h${i + 1}`, parentId: "a", childId: "b", line: [0, 0, 1, 0] as [number, number, number, number], angleDeg: 90, order })),
    });
    const seq = (s: FoldSetup) => sortedHinges(s).map((h) => `${h.id}:${h.order}`);
    it("moves a line down and renumbers 1..n", () => {
      expect(seq(moveHinge(mk([1, 2, 3]), "h1", 2))).toEqual(["h2:1", "h3:2", "h1:3"]);
    });
    it("moves a line up", () => {
      expect(seq(moveHinge(mk([1, 2, 3]), "h3", 0))).toEqual(["h3:1", "h1:2", "h2:3"]);
    });
    it("keeps lines that share a step together", () => {
      expect(seq(moveHinge(mk([1, 2, 2, 5]), "h4", 0))).toEqual(["h4:1", "h1:2", "h2:3", "h3:3"]);
    });
    it("joins a step when dropped between two lines of that step", () => {
      expect(seq(moveHinge(mk([1, 2, 2, 3]), "h4", 2))).toEqual(["h1:1", "h2:2", "h3:2", "h4:2"]);
    });
    it("ignores unknown ids and no-op moves, clamps the target", () => {
      const s = mk([1, 2]);
      expect(moveHinge(s, "zzz", 0)).toBe(s);
      expect(moveHinge(s, "h1", 0)).toBe(s);
      expect(seq(moveHinge(s, "h1", 99))).toEqual(["h2:1", "h1:2"]);
    });
  });
  describe("extra parts", () => {
    const two: FoldSetup = {
      rootId: "a",
      panels: ["a", "b", "x", "y", "z"].map((id) => ({ id, label: id, role: "body" as const, printable: true, polygon: sq })),
      hinges: [
        { id: "h1", parentId: "a", childId: "b", line: [0, 0, 1, 0], angleDeg: 90, order: 1 },
        { id: "h2", parentId: "x", childId: "y", line: [0, 0, 1, 0], angleDeg: 90, order: 1 },
        { id: "h3", parentId: "y", childId: "z", line: [0, 0, 1, 0], angleDeg: 90, order: 2 },
      ],
      parts: [{ rootId: "x", placement: { mode: "open", openDeg: 30 } }],
    };
    it("knows the roots and which piece a panel is in", () => {
      expect(rootsOf(two)).toEqual(["a", "x"]);
      expect(["a", "b", "x", "y", "z"].map((id) => pieceOf(two, id))).toEqual([0, 0, 1, 1, 1]);
    });
    it("measures depth from each piece's own base", () => {
      const d = depthOf(two);
      expect([d.get("a"), d.get("b"), d.get("x"), d.get("y"), d.get("z")]).toEqual([0, 1, 0, 1, 2]);
    });
    it("re-roots a piece inside itself and keeps the part's placement", () => {
      const r = rootAt(two, "z");
      expect(r.rootId).toBe("a");
      expect(r.parts).toEqual([{ rootId: "z", placement: { mode: "open", openDeg: 30 } }]);
      expect(r.hinges.filter((h) => h.id !== "h1").map((h) => [h.id, h.parentId, h.childId])).toEqual([["h2", "y", "x"], ["h3", "z", "y"]]);
      expect(rootAt(two, "x")).toBe(two);
    });
    it("swaps the main body with a part", () => {
      const m = makeMain(two, "x");
      expect(m.rootId).toBe("x");
      expect(m.parts![0]!.rootId).toBe("a");
      expect(makeMain(two, "b")).toBe(two);
    });
  });
  it("quick sort: listed lines fold one by one in that order, the rest follow and keep their steps", () => {
    const four: FoldSetup = {
      ...setup,
      hinges: [
        { id: "h1", parentId: "a", childId: "b", line: [0, 0, 1, 0], angleDeg: 90, order: 1 },
        { id: "h2", parentId: "b", childId: "c", line: [0, 0, 1, 0], angleDeg: -90, order: 2 },
        { id: "h3", parentId: "a", childId: "c", line: [0, 0, 1, 0], angleDeg: 90, order: 2 },
        { id: "h4", parentId: "a", childId: "c", line: [0, 0, 1, 0], angleDeg: 90, order: 5 },
      ],
    };
    const r = applyFoldSequence(four, ["h4", "h1"]);
    expect(Object.fromEntries(r.hinges.map((h) => [h.id, h.order]))).toEqual({ h4: 1, h1: 2, h2: 3, h3: 3 });
    // unknown and repeated ids are skipped; nothing listed changes nothing
    expect(applyFoldSequence(four, ["zzz", "h2", "h2"]).hinges.find((h) => h.id === "h2")!.order).toBe(1);
    expect(applyFoldSequence(four, [])).toBe(four);
    expect(four.hinges[0]!.order).toBe(1);
  });
});

describe("setGround", () => {
  it("sets, replaces and clears the ground panel", () => {
    expect(setGround(setup, "b").groundId).toBe("b");
    expect(setGround(setGround(setup, "b"), "a").groundId).toBe("a");
    expect("groundId" in setGround(setGround(setup, "b"), null)).toBe(false);
  });
  it("ignores a panel that does not exist", () => {
    expect("groundId" in setGround(setup, "zzz")).toBe(false);
  });
});

describe("setFront", () => {
  it("sets, replaces and clears the front panel and leaves the ground panel alone", () => {
    const f = setFront(setGround(setup, "a"), "b");
    expect([f.groundId, f.frontId]).toEqual(["a", "b"]);
    expect(setFront(f, "a").frontId).toBe("a");
    expect("frontId" in setFront(f, null)).toBe(false);
    expect("frontId" in setFront(f, "zzz")).toBe(false);
  });
});

describe("setTurnWhileFolding", () => {
  it("stores only off and leaves the bottom and front alone", () => {
    const f = setFront(setGround(setup, "a"), "b");
    const off = setTurnWhileFolding(f, false);
    expect(off).toEqual({ ...f, turnWhileFolding: false });
    expect(setTurnWhileFolding(off, true)).toEqual(f);
    expect("turnWhileFolding" in setTurnWhileFolding(off, true)).toBe(false);
  });
});

describe("two pieces, with step numbers that count across them", () => {
  const two: FoldSetup = {
    rootId: "a",
    panels: ["a", "b", "c", "x", "y", "z"].map((id) => ({ id, label: id, role: "body" as const, printable: true, polygon: sq })),
    hinges: [
      { id: "h1", parentId: "a", childId: "b", line: [0, 0, 1, 0], angleDeg: 90, order: 1 },
      { id: "h2", parentId: "a", childId: "c", line: [0, 0, 1, 0], angleDeg: 90, order: 2 },
      { id: "g1", parentId: "x", childId: "y", line: [0, 0, 1, 0], angleDeg: 90, order: 1 },
      { id: "g2", parentId: "x", childId: "z", line: [0, 0, 1, 0], angleDeg: 90, order: 5 },
    ],
    parts: [{ rootId: "x", placement: { mode: "closed" }, name: "Lid" }],
  };
  const orders = (s: FoldSetup) => Object.fromEntries(s.hinges.map((h) => [h.id, h.order]));

  it("knows which piece a panel is in", () => {
    expect([...pieceMap(two)]).toEqual([["a", 0], ["b", 0], ["c", 0], ["x", 1], ["y", 1], ["z", 1]]);
    expect(stepsOf(two, 0)).toEqual([1, 2]);
    expect(stepsOf(two, 1)).toEqual([1, 5]);
    expect(sortedHinges(two, 1).map((h) => h.id)).toEqual(["g1", "g2"]);
  });
  it("moving a line renumbers only its own piece", () => {
    const r = moveHinge(two, "g2", 0);
    expect(orders(r)).toEqual({ h1: 1, h2: 2, g2: 1, g1: 2 });
  });
  it("tidy closes the gaps no piece uses, so what folded later still does", () => expect(orders(compactOrders(two))).toEqual({ h1: 1, h2: 2, g1: 1, g2: 3 }));
  it("quick sort keeps the steps as sorted, whichever piece a line is in; the rest of a piece follows its own", () => {
    const r = applyFoldSequence(two, ["g2", "h2"]);
    expect(orders(r)).toEqual({ g2: 1, h2: 2, h1: 3, g1: 2 });
  });
  describe("a part that folds after the main body (steps 3 and 4)", () => {
    const after: FoldSetup = { ...two, hinges: two.hinges.map((h) => (h.id === "g1" ? { ...h, order: 3 } : h.id === "g2" ? { ...h, order: 4 } : h)) };
    it("keeps its numbers when its own lines are sorted or moved", () => {
      expect(orders(moveHinge(after, "g2", 0))).toEqual({ h1: 1, h2: 2, g2: 3, g1: 4 });
      expect(orders(applyFoldSteps(after, [{ id: "g2", step: 1 }, { id: "g1", step: 2 }]))).toEqual({ h1: 1, h2: 2, g2: 3, g1: 4 });
      expect(orders(applyFoldSteps(after, [{ id: "g2", step: 1 }, { id: "g1", step: 1 }]))).toEqual({ h1: 1, h2: 2, g1: 3, g2: 3 });
      expect(compactOrders(after)).toEqual(after);
    });
    it("moves along when the main body gets fewer or more steps", () => {
      const fewer = applyFoldSteps(after, [{ id: "h1", step: 1 }, { id: "h2", step: 1 }]);
      expect(orders(fewer)).toEqual({ h1: 1, h2: 1, g1: 2, g2: 3 });
      expect(orders(applyFoldSteps(fewer, [{ id: "h2", step: 1 }, { id: "h1", step: 2 }]))).toEqual({ h2: 1, h1: 2, g1: 3, g2: 4 });
    });
    it("counts the steps of the whole fold", () => {
      expect(stepCount(after)).toBe(4);
      expect(stepCount(two)).toBe(3); // 1, 2 and 1, 5: step 1 is shared
      expect(stepCount(updatePartMeta(two, "x", { timing: "after" }))).toBe(4);
    });
  });
  it("a typed step may repeat so lines fold together", () => {
    expect(orders(updateHinge(two, "h2", { order: 1 }))).toMatchObject({ h1: 1, h2: 1 });
    expect(stepsOf(updateHinge(two, "h2", { order: 1 }), 0)).toEqual([1]);
  });
  it("names pieces, with defaults", () => {
    expect(pieceNameOf(two, "a")).toBe("Main body");
    expect(pieceNameOf(two, "x")).toBe("Lid");
    expect(pieceNameOf(updatePartMeta(two, "x", { name: "  " }), "x")).toBe("Part 2");
    expect(pieceNameOf(setMainName(two, "Box"), "a")).toBe("Box");
    expect(pieceNameOf(setMainName(setMainName(two, "Box"), ""), "a")).toBe("Main body");
  });
  it("timing is stored only when it is 'after'", () => {
    expect(updatePartMeta(two, "x", { timing: "after" }).parts![0]!.timing).toBe("after");
    expect(updatePartMeta(updatePartMeta(two, "x", { timing: "after" }), "x", { timing: "together" }).parts![0]).not.toHaveProperty("timing");
  });
  it("making the lid the main body swaps names and keeps the references right", () => {
    const named = setMainName(two, "Box");
    const swapped = makeMain(named, "x");
    expect(swapped.rootId).toBe("x");
    expect(swapped.mainName).toBe("Lid");
    expect(swapped.parts![0]!.rootId).toBe("a");
    expect(swapped.parts![0]!.name).toBe("Box");
    expect(pieceNameOf(swapped, "a")).toBe("Box");
    expect(pieceNameOf(swapped, "x")).toBe("Lid");
  });
  it("the place each piece was moved to on the sheet stays with the piece", () => {
    const moved: FoldSetup = { ...two, mainAt: { x: 5, y: 0 }, parts: [{ ...two.parts![0]!, at: { x: -8, y: 3 } }] };
    const swapped = makeMain(moved, "x");
    expect(swapped.mainAt).toEqual({ x: -8, y: 3 });
    expect(swapped.parts![0]).toMatchObject({ rootId: "a", at: { x: 5, y: 0 } });
    expect(makeMain({ ...moved, mainAt: undefined }, "x").parts![0]).not.toHaveProperty("at");
  });
  it("making the other piece the main body again puts everything back", () => {
    const start: FoldSetup = { ...setMainName(two, "Box"), parts: [{ rootId: "x", name: "Lid", placement: { mode: "beside", side: "back", gap: 12, offset: { z: 5 } }, timing: "after" }] };
    const there = makeMain(start, "x");
    expect(there.rootId).toBe("x");
    const back = makeMain(there, "a");
    expect(back.rootId).toBe("a");
    expect(back.mainName).toBe("Box");
    expect(back.parts![0]).toMatchObject({ rootId: "x", name: "Lid", placement: { mode: "beside", side: "back", gap: 12, offset: { z: 5 } } });
  });
});

describe("makeBase", () => {
  const setup = { panels: [{ id: "a" }, { id: "b" }, { id: "c" }], rootId: "a", hinges: [{ id: "h1", parentId: "a", childId: "b" }, { id: "h2", parentId: "b", childId: "c" }] } as unknown as Parameters<typeof rootAt>[0];
  it("makes the main base the ground too", () => {
    const r = makeBase(setup, "c");
    expect(r.rootId).toBe("c");
    expect(r.groundId).toBe("c");
  });
  it("leaves the ground alone when the panel is not made a base", () => {
    expect(makeBase(setup, "zzz")).toBe(setup);
  });
});

describe("applyFoldSteps", () => {
  const four = {
    panels: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }],
    rootId: "a",
    hinges: [
      { id: "h1", parentId: "a", childId: "b", line: [0, 0, 1, 0], angleDeg: 90, order: 1 },
      { id: "h2", parentId: "a", childId: "c", line: [0, 0, 1, 0], angleDeg: 90, order: 2 },
      { id: "h3", parentId: "a", childId: "d", line: [0, 0, 1, 0], angleDeg: 90, order: 3 },
      { id: "h4", parentId: "a", childId: "e", line: [0, 0, 1, 0], angleDeg: 90, order: 4 },
    ],
  } as unknown as Parameters<typeof applyFoldSteps>[0];
  const orders = (s: ReturnType<typeof applyFoldSteps>) => Object.fromEntries(s.hinges.map((h) => [h.id, h.order]));
  it("lines given the same step fold together", () => {
    expect(orders(applyFoldSteps(four, [{ id: "h3", step: 1 }, { id: "h1", step: 1 }, { id: "h4", step: 2 }]))).toEqual({ h1: 1, h3: 1, h4: 2, h2: 3 });
  });
  it("numbers the steps used 1, 2, 3 without gaps", () => {
    expect(orders(applyFoldSteps(four, [{ id: "h2", step: 1 }, { id: "h4", step: 3 }, { id: "h1", step: 3 }]))).toEqual({ h2: 1, h4: 2, h1: 2, h3: 3 });
  });
  it("skips unknown lines and a line listed twice in one step, and changes nothing without any", () => {
    expect(applyFoldSteps(four, [{ id: "zzz", step: 1 }])).toBe(four);
    expect(applyFoldSteps(four, [{ id: "h2", step: 1 }, { id: "h2", step: 1, angleDeg: 20 }])).toEqual(applyFoldSteps(four, [{ id: "h2", step: 1 }]));
  });
});

describe("a line that folds in several steps", () => {
  const box: FoldSetup = {
    rootId: "a",
    panels: ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, label: id, role: "body" as const, printable: true, polygon: sq })),
    hinges: [
      { id: "h1", parentId: "a", childId: "b", line: [0, 0, 10, 0], angleDeg: 90, order: 1 },
      { id: "h2", parentId: "a", childId: "c", line: [10, 0, 10, 10], angleDeg: 90, order: 2 },
      { id: "h3", parentId: "a", childId: "d", line: [10, 10, 0, 10], angleDeg: 90, order: 3 },
      { id: "g1", parentId: "e", childId: "f", line: [0, 0, 10, 0], angleDeg: 90, order: 4 },
    ],
    parts: [{ rootId: "e", placement: { mode: "beside" } }],
  };
  const show = (s: FoldSetup, piece?: number) => sortedFolds(s, piece).map((f) => `${f.id}:${f.order}(${f.angleDeg})`).join(" ");
  const twice = applyFoldSteps(box, [{ id: "h1", step: 1, angleDeg: 90 }, { id: "h2", step: 2 }, { id: "h1", step: 3, angleDeg: -90 }]);

  it("is made by listing it in several steps; the rest and the next piece come after", () => {
    expect(show(twice)).toBe("h1:1(90) h2:2(90) h1:3(-90) h3:4(90) g1:5(90)");
    // The last fold is the closed box: it stays the line's own angle and step.
    expect(twice.hinges[0]).toEqual({ ...box.hinges[0], angleDeg: -90, order: 3, earlier: [{ order: 1, angleDeg: 90 }] });
    expect(validateFoldSetup(twice)).toEqual([]);
    expect(stepsOf(twice, 0)).toEqual([1, 2, 3, 4]);
    expect(stepCount(twice)).toBe(5);
  });
  it("folds once again when it is listed once, and keeps its folds when it is not listed", () => {
    const once = applyFoldSteps(twice, [{ id: "h1", step: 1 }]);
    expect(once.hinges[0]).toEqual({ ...box.hinges[0], angleDeg: -90, order: 1 });
    expect(show(applyFoldSteps(twice, [{ id: "h3", step: 1 }]))).toBe("h3:1(90) h1:2(90) h2:3(90) h1:4(-90) g1:5(90)");
  });
  it("may end flat, but not when that is its only fold", () => {
    const back = applyFoldSteps(box, [{ id: "h1", step: 1 }, { id: "h1", step: 2, angleDeg: 0 }]);
    expect(show(back, 0)).toBe("h1:1(90) h1:2(0) h2:3(90) h3:4(90)");
    expect(validateFoldSetup(back)).toEqual([]);
    expect(show(applyFoldSteps(box, [{ id: "h1", step: 1, angleDeg: 0 }]), 0)).toBe("h1:1(90) h2:2(90) h3:3(90)");
  });
  it("edits one fold at a time", () => {
    const [first] = sortedFolds(twice);
    expect(first).toMatchObject({ id: "h1", at: 0, of: 2 });
    expect(show(updateHinge(twice, first!.key, { angleDeg: 45 }), 0)).toBe("h1:1(45) h2:2(90) h1:3(-90) h3:4(90)");
    expect(show(updateHinge(twice, "h1", { angleDeg: -30 }), 0)).toBe("h1:1(90) h2:2(90) h1:3(-30) h3:4(90)");
    expect(show(updateHinge(twice, first!.key, { order: 2 }), 0)).toBe("h1:2(90) h2:2(90) h1:3(-90) h3:4(90)");
  });
  it("lets two folds of the line change places instead of losing one", () => {
    const [first] = sortedFolds(twice);
    expect(show(updateHinge(twice, first!.key, { order: 3 }), 0)).toBe("h1:1(-90) h2:2(90) h1:3(90) h3:4(90)");
  });
  it("moves one fold in the list, past the other one too", () => {
    const [first] = sortedFolds(twice);
    expect(show(moveHinge(twice, "h1", 1), 0)).toBe("h1:1(90) h1:2(-90) h2:3(90) h3:4(90)");
    expect(show(moveHinge(twice, first!.key, 3), 0)).toBe("h2:1(90) h1:2(-90) h3:3(90) h1:4(90)");
  });
  it("does not join a step the line already folds in", () => {
    const shared = applyFoldSteps(box, [{ id: "h1", step: 1 }, { id: "h2", step: 1 }, { id: "h3", step: 2 }, { id: "h1", step: 3, angleDeg: -90 }]);
    expect(show(shared, 0)).toBe("h1:1(90) h2:1(90) h3:2(90) h1:3(-90)");
    expect(show(moveHinge(shared, "h1", 1), 0)).toBe("h1:1(90) h2:1(90) h1:2(-90) h3:3(90)");
  });
  it("goes along when steps are shifted, renumbered or closed up, and when the base changes", () => {
    expect(show(shiftSteps(twice, 0, 1), 0)).toBe("h1:2(90) h2:3(90) h1:4(-90) h3:5(90)");
    expect(shiftSteps(twice, 0, -1)).toBe(twice);
    expect(show(compactOrders(updateHinge(twice, "h1", { order: 9 })))).toBe("h1:1(90) h2:2(90) h3:3(90) g1:4(90) h1:5(-90)");
    expect(show(setStepAngle(twice, 0, 1, 30), 0)).toBe("h1:1(30) h2:2(90) h1:3(-90) h3:4(90)");
    expect(rootAt(twice, "b").hinges[0]).toMatchObject({ parentId: "b", childId: "a", earlier: [{ order: 1, angleDeg: 90 }] });
  });
  it("is checked on save", () => {
    const with1 = (patch: object) => validateFoldSetup({ ...box, hinges: box.hinges.map((h) => (h.id === "h1" ? { ...h, ...patch } : h)) });
    expect(with1({ order: 3, earlier: [{ order: 3, angleDeg: 90 }] })[0]).toContain("later fold step");
    expect(with1({ order: 5, earlier: [{ order: 2, angleDeg: 90 }, { order: 1, angleDeg: 0 }] })[0]).toContain("later fold step");
    expect(with1({ order: 5, earlier: [{ order: 1, angleDeg: 200 }] })[0]).toContain("between -180 and 180");
    expect(with1({ angleDeg: 0 })[0]).toContain("not 0");
  });
});

describe("setStepAngle", () => {
  const fan: FoldSetup = {
    rootId: "a",
    panels: ["a", "b", "c", "d", "e"].map((id) => ({ id, label: id, role: "body" as const, printable: true, polygon: sq })),
    hinges: [
      { id: "h1", parentId: "a", childId: "b", line: [0, 0, 1, 0], angleDeg: 90, order: 1 },
      { id: "h2", parentId: "a", childId: "c", line: [0, 0, 1, 0], angleDeg: 90, order: 1 },
      { id: "h3", parentId: "b", childId: "d", line: [0, 0, 1, 0], angleDeg: -90, order: 2 },
      { id: "h4", parentId: "c", childId: "e", line: [0, 0, 1, 0], angleDeg: 90, order: 2 },
    ],
  };
  const angles = (s: FoldSetup) => s.hinges.map((h) => h.angleDeg);

  it("sets the angle of every line in the step and leaves the other steps alone", () => {
    expect(angles(setStepAngle(fan, 0, 1, 80))).toEqual([80, 80, -90, 90]);
  });

  it("keeps each line's own direction unless one is given", () => {
    expect(angles(setStepAngle(fan, 0, 2, 25))).toEqual([90, 90, -25, 25]);
    expect(angles(setStepAngle(fan, 0, 2, 25, -1))).toEqual([90, 90, -25, -25]);
    expect(angles(setStepAngle(fan, 0, 2, 25, 1))).toEqual([90, 90, 25, 25]);
  });

  it("rounds and clamps the angle to 1..180, and falls back to 90 for nonsense", () => {
    expect(angles(setStepAngle(fan, 0, 1, 0))).toEqual([1, 1, -90, 90]);
    expect(angles(setStepAngle(fan, 0, 1, 500))).toEqual([180, 180, -90, 90]);
    expect(angles(setStepAngle(fan, 0, 1, 33.6))).toEqual([34, 34, -90, 90]);
    expect(angles(setStepAngle(fan, 0, 1, Number.NaN))).toEqual([90, 90, -90, 90]);
  });

  it("only touches the chosen piece and does not change the original", () => {
    const before = JSON.stringify(fan);
    expect(setStepAngle(fan, 1, 1, 10)).toEqual(fan); // no second piece: nothing changes
    setStepAngle(fan, 0, 1, 10);
    expect(JSON.stringify(fan)).toBe(before);
  });
});

describe("setStepNumber", () => {
  const sheet = (orders: number[]): FoldSetup => ({
    rootId: "a",
    panels: ["a", "b", "c", "d", "e"].map((id) => ({ id, label: id, role: "body" as const, printable: true, polygon: sq })),
    hinges: orders.map((order, i) => ({ id: `h${i + 1}`, parentId: "a", childId: "bcde"[i]!, line: [0, 0, 1, 0] as [number, number, number, number], angleDeg: 90, order })),
  });
  const orders = (s: FoldSetup) => s.hinges.map((h) => h.order);

  it("gives all lines of the step the new number and closes the gaps", () => {
    expect(orders(setStepNumber(sheet([1, 1, 2, 3]), 0, 1, 5))).toEqual([3, 3, 1, 2]);
  });
  it("joins a step that already has that number", () => {
    expect(orders(setStepNumber(sheet([1, 1, 2, 3]), 0, 1, 3))).toEqual([2, 2, 1, 2]);
  });
  it("a number between two steps puts the lines between them", () => {
    // steps 1, 2, 4: moving step 4 to 2 joins 2; steps 1, 3, 5: moving step 5 to 2 puts it between.
    expect(orders(setStepNumber(sheet([1, 3, 5]), 0, 5, 2))).toEqual([1, 3, 2]);
  });
  it("changes nothing for the same number, a missing step or a bad number", () => {
    const s = sheet([1, 1, 2, 3]);
    expect(setStepNumber(s, 0, 1, 1)).toBe(s);
    expect(setStepNumber(s, 0, 9, 2)).toBe(s);
    expect(orders(setStepNumber(s, 0, 3, Number.NaN))).toEqual([1, 1, 2, 3]);
    expect(orders(setStepNumber(s, 0, 1, 0))).toEqual([1, 1, 2, 3]); // 0 is clamped to 1: the same step
  });
});

describe("shiftSteps", () => {
  const sheet = (orders: number[]): FoldSetup => ({
    rootId: "a",
    panels: ["a", "b", "c", "d"].map((id) => ({ id, label: id, role: "body" as const, printable: true, polygon: sq })),
    hinges: orders.map((order, i) => ({ id: `h${i + 1}`, parentId: "a", childId: "bcd"[i]!, line: [0, 0, 1, 0] as [number, number, number, number], angleDeg: 90, order })),
  });
  const orders = (s: FoldSetup) => s.hinges.map((h) => h.order);

  it("moves every line one step later or earlier and keeps their order", () => {
    expect(orders(shiftSteps(sheet([1, 1, 2]), 0, 1))).toEqual([2, 2, 3]);
    expect(orders(shiftSteps(sheet([2, 2, 3]), 0, -1))).toEqual([1, 1, 2]);
  });
  it("does nothing when a line would go below step 1 or above step 100", () => {
    const low = sheet([1, 2, 3]);
    expect(shiftSteps(low, 0, -1)).toBe(low);
    const high = sheet([1, 2, 100]);
    expect(shiftSteps(high, 0, 1)).toBe(high);
  });
});

describe("setLift", () => {
  it("stores the height above the floor, keeps it within its limits, and drops it at 0", () => {
    expect(setLift(setup, 25).lift).toBe(25);
    expect(setLift(setup, -40).lift).toBe(-40);
    expect(setLift(setup, 99999).lift).toBe(1000);
    expect("lift" in setLift(setLift(setup, 25), 0)).toBe(false);
    expect(validateFoldSetup(setLift(setup, 25))).toEqual([]);
    expect(validateFoldSetup({ ...setup, lift: 5000 }).length).toBeGreaterThan(0);
  });
});
