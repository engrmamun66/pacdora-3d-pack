import { describe, expect, it } from "vitest";
import {
  type FlatDieline,
  type FlatPath,
  type FoldSetup,
  type FoldTree,
  type PartPlacement,
  PRINTED_NORMAL,
  createImportedGenerator,
  detectFoldSetup,
  flatPoint,
  foldTree,
  partFits,
  foldWindows,
  stagedHingeProgress,
  importedCutSize,
  importedDefaults,
  scaleImportedPaths,
  transformDirection,
  transformPoint,
  validateFoldSetup,
} from "../src";

const closed = (...xy: number[]): FlatPath => ({ pts: xy, closed: true });
const line = (...xy: number[]): FlatPath => ({ pts: xy, closed: false });

/** An open box as a cross: centre c x c at (ox + w, oy + w), four walls w high. */
function cross(ox: number, oy: number, c: number, w: number): { cut: FlatPath; crease: FlatPath[] } {
  const x0 = ox, x1 = ox + w, x2 = ox + w + c, x3 = ox + 2 * w + c;
  const y0 = oy, y1 = oy + w, y2 = oy + w + c, y3 = oy + 2 * w + c;
  return {
    cut: closed(x1, y0, x2, y0, x2, y1, x3, y1, x3, y2, x2, y2, x2, y3, x1, y3, x1, y2, x0, y2, x0, y1, x1, y1),
    crease: [line(x1, y1, x2, y1), line(x2, y1, x2, y2), line(x2, y2, x1, y2), line(x1, y2, x1, y1)],
  };
}

/** A 40 x 40 x 30 tray with a 44 x 44 x 15 lid drawn 150 mm to its right. */
const base = cross(0, 0, 40, 30);
const lid = cross(150, 0, 44, 15);
const BOX_AND_LID: FlatDieline = { cut: [base.cut, lid.cut], crease: [...base.crease, ...lid.crease], bleed: [], guide: [] };

const dims = (tree: FoldTree, progress = 1) => {
  const world = foldTree(tree, { progress });
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of tree.panels) {
    for (const v of p.polygon) {
      const q = transformPoint(world.get(p.id)!, flatPoint(v));
      [q.x, q.y, q.z].forEach((n, i) => {
        lo[i] = Math.min(lo[i]!, n);
        hi[i] = Math.max(hi[i]!, n);
      });
    }
  }
  const size = hi.map((h, i) => +(h - lo[i]!).toFixed(3));
  return { size, sorted: [...size].sort((a, b) => a - b), lo, hi };
};

const withMode = (s: FoldSetup, mode: "closed" | "open" | "beside", openDeg?: number): FoldSetup => ({
  ...s,
  parts: s.parts!.map((p) => ({ ...p, placement: { mode, ...(openDeg === undefined ? {} : { openDeg }) } })),
});

describe("box with a lid drawn next to it", () => {
  const detected = detectFoldSetup(BOX_AND_LID);
  const setup = detected.setup;

  it("finds the lid as an extra part with its own base panel", () => {
    expect(setup.panels).toHaveLength(10);
    expect(setup.parts).toHaveLength(1);
    expect(setup.hinges).toHaveLength(8);
    expect(setup.parts![0]!.rootId).not.toBe(setup.rootId);
    expect(detected.warnings.join(" ")).toMatch(/2 separate pieces/);
    expect(validateFoldSetup(setup)).toEqual([]);
    // The deeper piece (the 40 x 40 tray, 30 high) is the main body, even though the lid's centre panel is bigger.
    const rootPanel = setup.panels.find((p) => p.id === setup.rootId)!;
    const w = Math.max(...rootPanel.polygon.filter((_, i) => i % 2 === 0)) - Math.min(...rootPanel.polygon.filter((_, i) => i % 2 === 0));
    expect(w).toBeCloseTo(40, 5);
    const lidRoot = setup.panels.find((p) => p.id === setup.parts![0]!.rootId)!;
    expect(Math.max(...lidRoot.polygon.filter((_, i) => i % 2 === 0)) - Math.min(...lidRoot.polygon.filter((_, i) => i % 2 === 0))).toBeCloseTo(44, 5);
  });

  it("sizes the whole sheet from all pieces, not only the biggest", () => {
    const size = importedCutSize(BOX_AND_LID);
    expect(size.width).toBeCloseTo(150 + 74 - 0, 5); // from x 0 to x 224
    expect(size.height).toBeCloseTo(100, 5);
    expect(importedDefaults(BOX_AND_LID).width).toBeCloseTo(224, 0);
  });

  it("keeps both pieces inside the cut and bleed boxes and scales them together", () => {
    const gen = createImportedGenerator("t", BOX_AND_LID, setup);
    const g1 = gen.generate({ width: 224, bleed: 3 });
    expect(g1.cutBounds.min.x).toBeCloseTo(0, 5);
    expect(g1.cutBounds.max.x).toBeCloseTo(224, 5);
    expect(g1.bleedBounds.max.x).toBeCloseTo(227, 5);
    expect(g1.bleedBounds.min.y).toBeCloseTo(-3, 5);
    const g2 = gen.generate({ width: 448, bleed: 3 });
    expect(g2.cutBounds.max.x).toBeCloseTo(448, 5);
    expect(g2.cutBounds.max.y).toBeCloseTo(200, 5);
    const xs = g2.foldTree.panels.flatMap((p) => p.polygon.map((v) => v.x));
    expect(Math.max(...xs)).toBeCloseTo(448, 5);
    expect(g2.foldTree.parts).toHaveLength(1);
  });

  it("flat-only: both pieces are inside the sheet, with one sheet panel over both", () => {
    const g = createImportedGenerator("t", BOX_AND_LID).generate({ width: 224, bleed: 3 });
    expect(g.cutBounds.max.x).toBeCloseTo(224, 5);
    expect(g.bleedBounds.max.x).toBeCloseTo(227, 5);
    expect(g.cutLoops).toHaveLength(2);
    const sheet = g.foldTree.panels[0]!;
    expect(Math.max(...sheet.polygon.map((v) => v.x))).toBeCloseTo(224, 5);
    expect(g.foldTree.parts).toBeUndefined();
  });

  it("scales extra paths the same way", () => {
    const p = scaleImportedPaths(BOX_AND_LID, 448, [line(224, 100, 224, 100)])[0]!;
    expect(p.pts[0]).toBeCloseTo(448, 5);
    expect(p.pts[1]).toBeCloseTo(200, 5);
  });

  const treeOf = (s: FoldSetup) => createImportedGenerator("t", BOX_AND_LID, s).generate({ width: 224, bleed: 3 }).foldTree;

  it("puts a closed lid on top of the body", () => {
    const { size, lo, hi } = dims(treeOf(withMode(setup, "closed")));
    // 44 x 44 footprint; height = body 30 (or 15) + the other part
    expect(size[0]).toBeCloseTo(44, 2);
    expect(size[1]).toBeCloseTo(44, 2);
    expect(size[2]).toBeCloseTo(45, 2);
    expect(lo[2]).toBeCloseTo(0, 2);
    expect(hi[2]).toBeCloseTo(45, 2);
  });

  it("stands a part beside the body on the same ground", () => {
    const { size, lo } = dims(treeOf(withMode(setup, "beside")));
    expect(size[2]).toBeCloseTo(30, 2);
    expect(size[1]).toBeCloseTo(44, 2);
    expect(size[0]).toBeGreaterThan(80);
    expect(lo[2]).toBeCloseTo(0, 2);
  });

  it("lifts an open lid higher than a closed one, and 0 degrees equals closed", () => {
    const closedH = dims(treeOf(withMode(setup, "closed"))).hi[2]!;
    expect(dims(treeOf(withMode(setup, "open", 40))).hi[2]!).toBeGreaterThan(closedH + 5);
    expect(dims(treeOf(withMode(setup, "open", 0))).hi[2]!).toBeCloseTo(closedH, 3);
  });

  it("is flat at progress 0, and does not throw part-way", () => {
    const tree = treeOf(setup);
    const flat = dims(tree, 0);
    expect(flat.size[2]).toBeCloseTo(0, 6);
    for (const p of [0.1, 0.5, 0.79, 0.8, 0.9, 0.99, 1]) expect(() => foldTree(tree, { progress: p })).not.toThrow();
  });

  it("folds the box before moving the lid", () => {
    const tree = treeOf(withMode(setup, "closed"));
    const at = (p: number) => dims(tree, p);
    // At 80% the pieces are folded but the lid has not moved yet: it is still beside the body (wide), not over it.
    expect(at(0.8).size[0]).toBeGreaterThan(150);
    expect(at(1).size[0]).toBeLessThan(60);
  });

  it("without parts nothing changes: a single piece folds as before", () => {
    const one: FlatDieline = { cut: [base.cut], crease: base.crease, bleed: [], guide: [] };
    const s = detectFoldSetup(one).setup;
    expect(s.parts).toBeUndefined();
    const tree = createImportedGenerator("t", one, s).generate({}).foldTree;
    expect(tree.parts).toBeUndefined();
    expect(dims(tree).sorted).toEqual([30, 40, 40]);
  });
});

describe("validating extra parts", () => {
  const setup = detectFoldSetup(BOX_AND_LID).setup;
  const partRoot = setup.parts![0]!.rootId;
  it("accepts the detected setup", () => expect(validateFoldSetup(setup)).toEqual([]));
  it("rejects a part whose base is the main base", () => {
    expect(validateFoldSetup({ ...setup, parts: [{ rootId: setup.rootId, placement: { mode: "closed" } }] }).join(" ")).toMatch(/cannot also be the base/);
  });
  it("rejects a part base that does not exist or is a folded child", () => {
    expect(validateFoldSetup({ ...setup, parts: [{ rootId: "nope", placement: { mode: "closed" } }] }).join(" ")).toMatch(/does not exist/);
    const child = setup.hinges.find((h) => h.parentId === partRoot)!.childId;
    expect(validateFoldSetup({ ...setup, parts: [{ rootId: child, placement: { mode: "closed" } }] }).join(" ")).toMatch(/cannot also fold off another panel/);
  });
  it("rejects a bad placement or angle", () => {
    expect(validateFoldSetup({ ...setup, parts: [{ rootId: partRoot, placement: { mode: "sideways" as never } }] }).join(" ")).toMatch(/needs a placement/);
    expect(validateFoldSetup({ ...setup, parts: [{ rootId: partRoot, placement: { mode: "open", openDeg: 200 } }] }).join(" ")).toMatch(/between 0 and 120/);
  });
  it("without parts, the lid panels are not reached by any root", () => {
    const { parts: _parts, ...noParts } = setup;
    expect(validateFoldSetup(noParts).join(" ")).toMatch(/do not form one connected tree/);
  });
});

describe("placing a part: inside, sides, distance, position, fit", () => {
  // A 40 x 40 x 30 tray and a 30 x 30 x 10 insert drawn beside it.
  const insert = cross(150, 0, 30, 10);
  const TRAY_AND_INSERT: FlatDieline = { cut: [base.cut, insert.cut], crease: [...base.crease, ...insert.crease], bleed: [], guide: [] };
  const setup = detectFoldSetup(TRAY_AND_INSERT).setup;
  const set = (placement: object, extra: object = {}): FoldSetup => ({ ...setup, parts: setup.parts!.map((p) => ({ ...p, placement: placement as never, ...extra })) });
  const treeOf = (s: FoldSetup) => createImportedGenerator("t", TRAY_AND_INSERT, s).generate({ width: 200, bleed: 3 }).foldTree;

  it("finds the tray as main body and the insert as a part", () => {
    expect(setup.parts).toHaveLength(1);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("inside: stands in the middle of the body, on its floor, not taller than the body", () => {
    const { lo, hi, size } = dims(treeOf(set({ mode: "inside" })));
    expect(size[0]).toBeCloseTo(40, 2);
    expect(size[1]).toBeCloseTo(40, 2);
    expect(size[2]).toBeCloseTo(30, 2);
    expect(lo[2]).toBeCloseTo(0, 2);
    expect(hi[2]).toBeCloseTo(30, 2);
  });

  it("inside with a distance lifts it off the floor by that much", () => {
    const flush = dims(treeOf(set({ mode: "inside" }))).hi[2]!;
    const raised = dims(treeOf(set({ mode: "inside", gap: 25 }))).hi[2]!;
    expect(raised).toBeGreaterThan(flush);
  });

  it("auto: goes inside when it fits, on top when it does not", () => {
    expect(dims(treeOf(set({ mode: "auto" }))).size[2]).toBeCloseTo(30, 2); // insert fits: nothing sticks out
    const lidded = detectFoldSetup(BOX_AND_LID).setup;
    const tree = createImportedGenerator("t", BOX_AND_LID, { ...lidded, parts: lidded.parts!.map((p) => ({ ...p, placement: { mode: "auto" as const } })) }).generate({ width: 224, bleed: 3 }).foldTree;
    expect(dims(tree).size[2]).toBeCloseTo(45, 2); // the 44 wide lid cannot go into a 40 wide tray
  });

  it("closed with a distance sits that much higher on the rim", () => {
    const a = dims(treeOf(set({ mode: "closed" }))).hi[2]!;
    const b = dims(treeOf(set({ mode: "closed", gap: 20 }))).hi[2]!;
    expect(b - a).toBeCloseTo(20, 2);
  });

  it("beside: the side and the gap decide where it stands", () => {
    const right = dims(treeOf(set({ mode: "beside", side: "right", gap: 10 })));
    expect(right.size[0]).toBeCloseTo(40 + 10 + 30, 2);
    const back = dims(treeOf(set({ mode: "beside", side: "back", gap: 10 })));
    expect(back.size[1]).toBeCloseTo(40 + 10 + 30, 2);
    expect(back.size[0]).toBeCloseTo(40, 2);
    const left = dims(treeOf(set({ mode: "beside", side: "left", gap: 5 })));
    expect(left.lo[0]).toBeCloseTo(30 - 5 - 30, 2); // the body starts at x 30 (its walls stand up), the part is 30 wide
  });

  it("a position shift moves the part by exactly that much", () => {
    const a = dims(treeOf(set({ mode: "beside", side: "right", gap: 10 })));
    const b = dims(treeOf(set({ mode: "beside", side: "right", gap: 10, offset: { x: 25, z: 40 } })));
    expect(b.hi[0]! - a.hi[0]!).toBeCloseTo(25, 2);
    expect(b.hi[2]! - a.hi[2]!).toBeGreaterThan(0);
  });

  it("partFits reports whether the part fits in the body, and the room left", () => {
    const [fit] = partFits(treeOf(set({ mode: "inside" })));
    expect(fit!.fits).toBe(true);
    expect(fit!.auto).toBe("inside");
    expect(fit!.slack.x).toBeCloseTo(10, 2);
    expect(fit!.slack.z).toBeCloseTo(20, 2);
    const lidded = detectFoldSetup(BOX_AND_LID).setup;
    const tree = createImportedGenerator("t", BOX_AND_LID, lidded).generate({ width: 224, bleed: 3 }).foldTree;
    const [lidFit] = partFits(tree);
    expect(lidFit!.fits).toBe(false);
    expect(lidFit!.auto).toBe("closed");
    expect(lidFit!.slack.x).toBeCloseTo(-4, 2);
  });

  it("validates distance, shift, side, timing and the piece it is placed against", () => {
    const root = setup.parts![0]!.rootId;
    const bad = (placement: object, extra: object = {}) => validateFoldSetup(set(placement, extra)).join(" ");
    expect(bad({ mode: "beside", side: "up" })).toMatch(/right, left, front or back/);
    expect(bad({ mode: "closed", gap: 1e9 })).toMatch(/distance/);
    expect(bad({ mode: "closed", offset: { x: NaN } })).toMatch(/position shift/);
    expect(bad({ mode: "closed", relativeTo: root })).toMatch(/against itself/);
    expect(bad({ mode: "closed", relativeTo: "nope" })).toMatch(/does not exist/);
    expect(bad({ mode: "closed" }, { timing: "later" })).toMatch(/timing/);
    expect(bad({ mode: "inside", relativeTo: setup.rootId }, { timing: "after", name: "Insert" })).toBe("");
  });
});

describe("fold steps of several pieces, and timing", () => {
  const detected = detectFoldSetup(BOX_AND_LID).setup;
  const root = detected.parts![0]!.rootId;
  // Main body: every fold at step 1. Lid: its folds at steps 1 and 2.
  const lidHinges = (() => {
    const mine = new Set([root]);
    for (let n = 0; n < 5; n++) for (const h of detected.hinges) if (mine.has(h.parentId)) mine.add(h.childId);
    return detected.hinges.filter((h) => mine.has(h.childId) && h.childId !== root);
  })();
  const staged: FoldSetup = {
    ...detected,
    hinges: detected.hinges.map((h) => ({ ...h, order: lidHinges.some((l) => l.id === h.id) ? (h.id === lidHinges[0]!.id ? 2 : 1) : 1 })),
  };
  const treeOf = (s: FoldSetup) => createImportedGenerator("t", BOX_AND_LID, s).generate({ width: 224, bleed: 3 }).foldTree;

  it("a part's step 1 runs together with the main body's step 1", () => {
    const tree = treeOf(staged);
    const p = stagedHingeProgress(tree, 0.5)!;
    const mainHinge = tree.hinges.find((h) => !lidHinges.some((l) => l.id === h.id))!;
    const lidFirst = tree.hinges.find((h) => lidHinges.some((l) => l.id === h.id) && h.foldOrder === 1)!;
    const lidSecond = tree.hinges.find((h) => h.id === lidHinges[0]!.id)!;
    expect(p[mainHinge.id]).toBe(1); // two steps in all: step 1 is done at half time
    expect(p[lidFirst.id]).toBe(1); // and so is the lid's step 1
    const quarter = stagedHingeProgress(tree, 0.25)!;
    expect(quarter[mainHinge.id]).toBeCloseTo(0.5, 6);
    expect(quarter[lidFirst.id]).toBeCloseTo(0.5, 6);
    expect(p[lidSecond.id]).toBe(0); // its step 2 has not started
    expect(stagedHingeProgress(tree, 1)![lidSecond.id]).toBe(1);
  });

  it("a part whose steps go on where the main body's end folds after it", () => {
    // Main body: steps 1 and 2. Lid: steps 3 and 4 (a gap in the numbers takes no time, so 13 and 14 do the same).
    for (const from of [3, 13]) {
      const isLid = (id: string) => lidHinges.some((l) => l.id === id);
      const mainIds = detected.hinges.filter((h) => !isLid(h.id)).map((h) => h.id);
      const order = (id: string) => (isLid(id) ? (id === lidHinges[0]!.id ? from + 1 : from) : id === mainIds[0] ? 2 : 1);
      const tree = treeOf({ ...detected, hinges: detected.hinges.map((h) => ({ ...h, order: order(h.id) })) });
      const half = stagedHingeProgress(tree, 0.5)!;
      for (const h of tree.hinges) expect(half[h.id]).toBeCloseTo(isLid(h.id) ? 0 : 1, 9);
      const later = stagedHingeProgress(tree, 0.75)!;
      for (const h of tree.hinges) expect(later[h.id]).toBeCloseTo(order(h.id) === from + 1 ? 0 : 1, 9);
      for (const h of tree.hinges) expect(stagedHingeProgress(tree, 1)![h.id]).toBe(1);
    }
  });

  it("timing 'after' folds the part when the main body is done", () => {
    const after: FoldSetup = { ...staged, parts: staged.parts!.map((q) => ({ ...q, timing: "after" as const })) };
    const tree = treeOf(after);
    expect([...foldWindows(tree)]).toEqual([[tree.rootId, { from: 0, to: 0.5 }], [root, { from: 0.5, to: 1 }]]);
    const early = stagedHingeProgress(tree, 0.4)!;
    for (const h of lidHinges) expect(early[h.id]).toBe(0);
    const mainHinge = tree.hinges.find((h) => !lidHinges.some((l) => l.id === h.id))!;
    expect(early[mainHinge.id]).toBeGreaterThan(0);
    expect(stagedHingeProgress(tree, 0.5)![mainHinge.id]).toBe(1);
    expect(stagedHingeProgress(tree, 1)![lidHinges[0]!.id]).toBe(1);
    expect(() => foldTree(tree, { progress: 0.6 })).not.toThrow();
  });

  describe("onlyHinges: the rest of the sheet stays flat", () => {
    const flat = (tree: FoldTree, id: string, world: Map<string, readonly number[]>) => {
      const p = tree.panels.find((q) => q.id === id)!;
      return p.polygon.every((v) => {
        const q = transformPoint(world.get(id)! as never, flatPoint(v));
        return Math.hypot(q.x - v.x, q.y - v.y, q.z) < 1e-9;
      });
    };

    it("folds just the listed hinges, fully, and leaves the lid where the sheet has it", () => {
      const tree = treeOf(staged);
      const one = lidHinges[0]!;
      const world = foldTree(tree, { progress: 1, onlyHinges: [one.id] });
      for (const p of tree.panels) expect(flat(tree, p.id, world)).toBe(p.id !== one.childId);
      const wall = tree.panels.find((p) => p.id === one.childId)!;
      expect(Math.max(...wall.polygon.map((v) => transformPoint(world.get(wall.id)!, flatPoint(v)).z))).toBeCloseTo(15, 6);
    });

    it("folds nothing when the list is empty, at any fold amount", () => {
      const tree = treeOf(staged);
      for (const progress of [0, 0.5, 1]) {
        const world = foldTree(tree, { progress, onlyHinges: [] });
        for (const p of tree.panels) expect(flat(tree, p.id, world)).toBe(true);
      }
    });

    it("shares the whole fold out over the listed hinges", () => {
      const after: FoldSetup = { ...staged, parts: staged.parts!.map((q) => ({ ...q, timing: "after" as const })) };
      const tree = treeOf(after);
      // Only the lid's second step is listed: it does not wait for the main body or for the lid's first step.
      const p = stagedHingeProgress(tree, 0.5, new Set([lidHinges[0]!.id]))!;
      for (const h of tree.hinges) expect(p[h.id]).toBeCloseTo(h.id === lidHinges[0]!.id ? 0.5 : 0, 9);
    });

    it("is the ordinary fold once every hinge is listed", () => {
      const tree = treeOf(staged);
      const all = tree.hinges.map((h) => h.id);
      for (const progress of [0.3, 0.9, 1]) expect([...foldTree(tree, { progress, onlyHinges: all })]).toEqual([...foldTree(tree, { progress })]);
    });
  });
});

describe("a part hops over the other piece on its way", () => {
  const detected = detectFoldSetup(BOX_AND_LID).setup;
  const withHop = (hop?: number): FoldSetup => ({ ...detected, parts: detected.parts!.map((p) => ({ ...p, placement: { mode: "closed" as const, ...(hop === undefined ? {} : { hop }) } })) });
  const treeOf = (s: FoldSetup) => createImportedGenerator("t", BOX_AND_LID, s).generate({ width: 224, bleed: 3 }).foldTree;
  /** Highest point of the whole model, and of the lid panels alone (the part's own base panel's piece). */
  const lowestPartZ = (tree: FoldTree, p: number) => {
    const world = foldTree(tree, { progress: p });
    const lidIds = new Set(tree.panels.filter((q) => q.id === tree.parts![0]!.rootId || tree.hinges.some((h) => h.childId === q.id && (h.parentId === tree.parts![0]!.rootId))).map((q) => q.id));
    let lo = Infinity;
    for (const q of tree.panels) {
      if (!lidIds.has(q.id)) continue;
      for (const v of q.polygon) lo = Math.min(lo, transformPoint(world.get(q.id)!, flatPoint(v)).z);
    }
    return lo;
  };

  it("arrives exactly where it did before, and starts where it did", () => {
    const a = dims(treeOf(withHop(0)), 1);
    const b = dims(treeOf(withHop()), 1);
    expect(b.size).toEqual(a.size);
    expect(b.hi[2]).toBeCloseTo(a.hi[2]!, 6);
    const flat = dims(treeOf(withHop()), 0.8); // folded, not yet moving
    expect(flat.size).toEqual(dims(treeOf(withHop(0)), 0.8).size);
  });

  it("is lifted in the middle of the move, more than a straight slide", () => {
    const tree = treeOf(withHop());
    const straight = treeOf(withHop(0));
    const mid = 0.9; // halfway through the placing part of the animation
    expect(dims(tree, mid).hi[2]!).toBeGreaterThan(dims(straight, mid).hi[2]! + 20);
    expect(lowestPartZ(tree, mid)).toBeGreaterThan(lowestPartZ(straight, mid) + 20);
  });

  it("a bigger lift lifts higher; the move never throws", () => {
    const low = dims(treeOf(withHop(10)), 0.9).hi[2]!;
    const high = dims(treeOf(withHop(80)), 0.9).hi[2]!;
    expect(high).toBeGreaterThan(low + 40);
    for (const p of [0.8, 0.85, 0.9, 0.95, 0.999, 1]) expect(() => foldTree(treeOf(withHop(30)), { progress: p })).not.toThrow();
  });

  it("validates the lift", () => {
    const bad = (hop: number) => validateFoldSetup({ ...withHop(), parts: detected.parts!.map((p) => ({ ...p, placement: { mode: "closed" as const, hop } })) }).join(" ");
    expect(bad(-1)).toMatch(/lift while moving/);
    expect(bad(1e9)).toMatch(/lift while moving/);
    expect(bad(25)).toBe("");
  });
});

describe("the part lies on the ground: the main body moves over it", () => {
  const detected = detectFoldSetup(BOX_AND_LID).setup;
  const partRoot = detected.parts![0]!.rootId;
  const treeOf = (placement: PartPlacement, groundId?: string): FoldTree => {
    const tree = createImportedGenerator("t", BOX_AND_LID, { ...detected, parts: detected.parts!.map((p) => ({ ...p, placement })) }).generate({ width: 224, bleed: 3 }).foldTree;
    return { ...tree, ...(groundId ? { groundId } : {}) };
  };
  /** Lowest point of the whole model over the ground panel (0 = nothing is under it). */
  const underGround = (tree: FoldTree, progress: number) => {
    const world = foldTree(tree, { progress });
    const m = world.get(tree.groundId!)!;
    const down = transformDirection(m, PRINTED_NORMAL);
    const up = (q: { x: number; y: number; z: number }) => -(q.x * down.x + q.y * down.y + q.z * down.z);
    const floor = up(transformPoint(m, { x: 0, y: 0, z: 0 }));
    return Math.min(...tree.panels.flatMap((p) => p.polygon.map((v) => up(transformPoint(world.get(p.id)!, flatPoint(v))) - floor)));
  };
  const steps = Array.from({ length: 41 }, (_, i) => 0.8 + i * 0.005);
  const placements: PartPlacement[] = [{ mode: "closed" }, { mode: "open", openDeg: 30 }, { mode: "open", openDeg: 0, hop: 0 }, { mode: "beside" }, { mode: "closed", start: { from: "left", x: 20 } }];

  it("nothing swings through under the floor", () => {
    for (const placement of placements) {
      const tree = treeOf(placement, partRoot);
      const ends = Math.min(underGround(tree, 0.8), underGround(tree, 1), 0);
      for (const p of steps) expect(underGround(tree, p), `${JSON.stringify(placement)} at ${p}`).toBeGreaterThan(ends - 1e-6);
    }
  });

  it("starts and arrives exactly where it does otherwise, without a jump", () => {
    for (const placement of placements) {
      const tree = treeOf(placement, partRoot);
      const plain = treeOf(placement);
      for (const p of [0, 0.5, 0.8, 1]) foldTree(tree, { progress: p }).forEach((m, id) => m.forEach((n, i) => expect(n).toBeCloseTo(foldTree(plain, { progress: p }).get(id)![i]!, 6)));
      const at = (p: number) => transformPoint(foldTree(tree, { progress: p }).get(partRoot)!, { x: 0, y: 0, z: 0 });
      for (const [p, q] of [[0.8, 0.8001], [0.9999, 1]] as const) expect(Math.hypot(at(p).x - at(q).x, at(p).y - at(q).y, at(p).z - at(q).z)).toBeLessThan(1);
    }
  });
});

describe("a part's starting position", () => {
  const detected = detectFoldSetup(BOX_AND_LID).setup;
  const withStart = (start?: { from?: "left" | "right" | "back" | "front"; x?: number; y?: number; z?: number }): FoldSetup => ({ ...detected, parts: detected.parts!.map((p) => ({ ...p, placement: { mode: "closed" as const, ...(start ? { start } : {}) } })) });
  const treeOf = (s: FoldSetup) => createImportedGenerator("t", BOX_AND_LID, s).generate({ width: 224, bleed: 3 }).foldTree;
  /** Bounds of the extra part's own panels only. */
  const partBox = (tree: FoldTree, progress: number) => {
    const ids = new Set([tree.parts![0]!.rootId]);
    for (let n = 0; n < 6; n++) for (const h of tree.hinges) if (ids.has(h.parentId)) ids.add(h.childId);
    const world = foldTree(tree, { progress });
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const q of tree.panels) {
      if (!ids.has(q.id)) continue;
      for (const v of q.polygon) {
        const r = transformPoint(world.get(q.id)!, flatPoint(v));
        [r.x, r.y, r.z].forEach((n, i) => {
          lo[i] = Math.min(lo[i]!, n);
          hi[i] = Math.max(hi[i]!, n);
        });
      }
    }
    return { lo, hi };
  };

  it("shifts the part while it is still flat and while it folds, and is gone on arrival", () => {
    const base = treeOf(withStart());
    const moved = treeOf(withStart({ x: 30, y: -20, z: 50 }));
    for (const p of [0, 0.4, 0.8]) {
      const a = partBox(base, p);
      const b = partBox(moved, p);
      expect(b.lo[0]! - a.lo[0]!).toBeCloseTo(30, 3);
      expect(b.lo[1]! - a.lo[1]!).toBeCloseTo(-20, 3);
      expect(b.lo[2]! - a.lo[2]!).toBeCloseTo(50, 3);
    }
    // the main body never moves
    expect(dims(moved, 0).lo[2]).toBeCloseTo(dims(base, 0).lo[2]!, 6);
    // at the end the part is exactly where it would be without a start shift
    const a = partBox(base, 1);
    const b = partBox(moved, 1);
    for (let i = 0; i < 3; i++) {
      expect(b.lo[i]).toBeCloseTo(a.lo[i]!, 6);
      expect(b.hi[i]).toBeCloseTo(a.hi[i]!, 6);
    }
  });

  it("eases back to the final place while it moves in", () => {
    const base = treeOf(withStart());
    const moved = treeOf(withStart({ z: 80 }));
    const d = (p: number) => partBox(moved, p).lo[2]! - partBox(base, p).lo[2]!;
    expect(d(0.8)).toBeCloseTo(80, 3);
    expect(d(0.9)).toBeCloseTo(40, 3); // halfway through the move
    expect(d(1)).toBeCloseTo(0, 6);
  });

  it("starts clear of the main body on the chosen side, then arrives in the same place", () => {
    const base = treeOf(withStart());
    const mainFlat = (tree: FoldTree) => {
      const mainIds = new Set([tree.rootId]);
      for (let n = 0; n < 6; n++) for (const h of tree.hinges) if (mainIds.has(h.parentId)) mainIds.add(h.childId);
      const world = foldTree(tree, { progress: 0 });
      const xs: number[] = [], ys: number[] = [];
      for (const q of tree.panels) if (mainIds.has(q.id)) for (const v of q.polygon) { const r = transformPoint(world.get(q.id)!, flatPoint(v)); xs.push(r.x); ys.push(r.y); }
      return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
    };
    const m = mainFlat(base);
    const left = partBox(treeOf(withStart({ from: "left" })), 0);
    expect(left.hi[0]!).toBeLessThan(m.minX);
    const right = partBox(treeOf(withStart({ from: "right" })), 0);
    expect(right.lo[0]!).toBeGreaterThan(m.maxX);
    const back = partBox(treeOf(withStart({ from: "back" })), 0);
    expect(back.lo[1]!).toBeGreaterThan(m.maxY);
    const front = partBox(treeOf(withStart({ from: "front" })), 0);
    expect(front.hi[1]!).toBeLessThan(m.minY);
    // they all lie on the ground (z 0) at the start, and the shift adds to it
    expect(left.lo[2]).toBeCloseTo(0, 6);
    expect(partBox(treeOf(withStart({ from: "left", z: 40 })), 0).lo[2]).toBeCloseTo(40, 6);
    // at the end: exactly the normal final place
    for (const from of ["left", "right", "back", "front"] as const) {
      const a = partBox(base, 1);
      const b = partBox(treeOf(withStart({ from, z: 30 })), 1);
      for (let i = 0; i < 3; i++) {
        expect(b.lo[i]).toBeCloseTo(a.lo[i]!, 6);
        expect(b.hi[i]).toBeCloseTo(a.hi[i]!, 6);
      }
    }
  });

  it("validates the start shift", () => {
    expect(validateFoldSetup(withStart({ z: 1e9 })).join(" ")).toMatch(/starting position/);
    expect(validateFoldSetup(withStart({ x: NaN })).join(" ")).toMatch(/starting position/);
    expect(validateFoldSetup(withStart({ from: "up" as never })).join(" ")).toMatch(/start on the right, left, front or back/);
    expect(validateFoldSetup(withStart({ x: 10, y: -10, z: 10 }))).toEqual([]);
    expect(validateFoldSetup(withStart({ from: "left", z: 10 }))).toEqual([]);
  });
});

describe("the board of a template without box settings", () => {
  const detected = detectFoldSetup(BOX_AND_LID).setup; // two pieces
  const keys = (g: ReturnType<typeof createImportedGenerator>) => g.params.map((p) => p.key);

  it("is still offered, in the Material group, starting at the suggested 0.5 mm", () => {
    const g = createImportedGenerator("t", BOX_AND_LID); // flat only: nothing to stretch
    expect(keys(g)).toEqual(["width", "thickness", "bleed"]);
    expect(g.params.find((p) => p.key === "thickness")).toMatchObject({ group: "Material", unit: "mm", kind: "number" });
    expect(g.generate({}).params).toMatchObject({ thickness: 0.5 });
  });

  it("starts at the board the admin chose, and a customer can change it", () => {
    const g = createImportedGenerator("t", BOX_AND_LID, { ...detected, construction: { thickness: 0.42 } });
    expect(g.generate({}).params).toMatchObject({ thickness: 0.42 });
    expect(g.generate({ thickness: 1.2 }).params).toMatchObject({ thickness: 1.2 });
  });

  it("a template with box settings follows the board; one without keeps its drawing; a board outside the range is rejected", () => {
    const g = createImportedGenerator("t", BOX_AND_LID, detected);
    const a = g.generate({ width: 224 });
    const b = g.generate({ width: 224, thickness: 2 });
    expect(b.cutBounds).not.toEqual(a.cutBounds);
    const flatOnly = createImportedGenerator("t", BOX_AND_LID); // no box settings
    expect(flatOnly.generate({ width: 224, thickness: 2 }).cutBounds).toEqual(flatOnly.generate({ width: 224 }).cutBounds);
    expect(() => g.generate({ thickness: 99 })).toThrow();
  });
});

describe("sizes of a box with a lid", () => {
  const setup = detectFoldSetup(BOX_AND_LID).setup;
  const gen = createImportedGenerator("t", BOX_AND_LID, setup);
  const extent = (g: ReturnType<typeof gen.generate>, id: string) => {
    const p = g.foldTree.panels.find((q) => q.id === id)!;
    const xs = p.polygon.map((v) => v.x);
    const ys = p.polygon.map((v) => v.y);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  };
  const bodyBase = (g: ReturnType<typeof gen.generate>) => extent(g, setup.rootId);
  const lidBase = (g: ReturnType<typeof gen.generate>) => extent(g, setup.parts![0]!.rootId);
  const keys = gen.params.map((p) => p.key);

  it("offers real box sizes, the lid's own height and fit gap, and the board", () => {
    expect(keys).toEqual(expect.arrayContaining(["baseWidth", "baseHeight", "boxHeight", "p1_boxHeight", "p1_gap", "sizeMode", "thickness", "allowanceFactor"]));
    expect(gen.schemaKeys).toEqual(expect.arrayContaining(["p1_boxHeight", "p1_gap"]));
    expect(gen.params.find((p) => p.key === "p1_boxHeight")!.label).toBe("Part 2 height");
    expect(gen.generate({}).params).toMatchObject({ baseWidth: 40, boxHeight: 30, p1_boxHeight: 15, p1_baseWidth: 44, p1_gap: 2 });
  });

  it("draws exactly the plain scaled sheet while no size is typed", () => {
    const g = gen.generate({ width: 448, bleed: 3 });
    expect(bodyBase(g).w).toBeCloseTo(80, 5);
    expect(lidBase(g).w).toBeCloseTo(88, 5);
    expect(lidBase(g).x0).toBeCloseTo(2 * (150 + 15), 5);
    expect(g.cutBounds.max.x).toBeCloseTo(448, 5);
  });

  it("makes the body bigger, the lid follows and moves over so the gap stays", () => {
    const plain = gen.generate({ width: 224 });
    const g = gen.generate({ width: 224, baseWidth: 60, baseHeight: 50 });
    expect(bodyBase(g).w).toBeCloseTo(60, 5);
    expect(bodyBase(g).h).toBeCloseTo(50, 5);
    expect(lidBase(g).w).toBeCloseTo(64, 5); // still 4 mm wider, as drawn
    expect(lidBase(g).h).toBeCloseTo(54, 5);
    expect(lidBase(g).x0 - plain.foldTree.panels.find((p) => p.id === setup.parts![0]!.rootId)!.polygon[0]!.x).toBeCloseTo(20, 4);
    // the gap between the two pieces on the sheet is unchanged
    expect(lidBase(g).x0 - bodyBase(g).x1).toBeCloseTo(lidBase(plain).x0 - bodyBase(plain).x1, 4);
    expect(g.cutBounds.max.x).toBeCloseTo(224 + 20 + 20, 4); // body and lid are both 20 wider
  });

  it("sets the lid's height and fit gap on their own", () => {
    const tall = gen.generate({ width: 224, p1_boxHeight: 40 });
    expect(bodyBase(tall).w).toBeCloseTo(40, 5);
    expect(lidBase(tall).w).toBeCloseTo(44, 5);
    expect(tall.cutBounds.max.y - tall.cutBounds.min.y).toBeCloseTo(44 + 80, 4);
    const snug = gen.generate({ width: 224, p1_gap: 0.5 });
    expect(lidBase(snug).w).toBeCloseTo(41, 5);
    expect(lidBase(snug).h).toBeCloseTo(41, 5);
    const inside = gen.generate({ width: 224, p1_gap: -3 });
    expect(lidBase(inside).w).toBeCloseTo(34, 5);
  });

  it("still folds in 3D after a resize, and rejects a gap that leaves no lid", () => {
    const g = gen.generate({ width: 224, baseWidth: 70, p1_boxHeight: 20, p1_gap: 1 });
    expect(g.foldTree.parts).toHaveLength(1);
    expect(() => foldTree(g.foldTree as FoldTree)).not.toThrow();
    expect(() => gen.generate({ p1_gap: -100 })).toThrow(/between/);
  });

  it("follows the inner size mode like the main body does", () => {
    const g = gen.generate({ width: 224, sizeMode: "inner", thickness: 1, allowanceFactor: 1, p1_boxHeight: 20 });
    expect(g.params).toMatchObject({ p1_boxHeight: 20 });
    // 20 inside + 1 allowance x 1 mm board = 21 crease to crease; the lid base is the body's 40.5 plus the drawn 4
    expect(lidBase(g).h).toBeCloseTo(44.5, 5);
    expect(g.cutBounds.max.y - g.cutBounds.min.y).toBeCloseTo(Math.max(40.5 + 2 * 30.5, 44.5 + 2 * 21), 4);
  });
});

describe("how a lid's sizes are linked to the main body", () => {
  const detected = detectFoldSetup(BOX_AND_LID).setup;
  const link = (l: NonNullable<FoldSetup["parts"]>[number]["link"]): FoldSetup => ({ ...detected, parts: detected.parts!.map((p) => ({ ...p, ...(l ? { link: l } : {}) })) });
  const extent = (g: ReturnType<ReturnType<typeof createImportedGenerator>["generate"]>, id: string) => {
    const p = g.foldTree.panels.find((q) => q.id === id)!;
    const xs = p.polygon.map((v) => v.x);
    const ys = p.polygon.map((v) => v.y);
    return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), x0: Math.min(...xs) };
  };
  const lidId = detected.parts![0]!.rootId;

  it("fixed: the lid only scales; it gets no options and no resize, but still moves over", () => {
    const setup = link({ mode: "fixed" });
    const gen = createImportedGenerator("t", BOX_AND_LID, setup);
    expect(gen.params.some((p) => p.key.startsWith("p1_"))).toBe(false);
    const g = gen.generate({ width: 224, baseWidth: 60 });
    expect(extent(g, setup.rootId).w).toBeCloseTo(60, 5);
    expect(extent(g, lidId).w).toBeCloseTo(44, 5);
    expect(extent(g, lidId).x0 - extent(createImportedGenerator("t", BOX_AND_LID, setup).generate({ width: 224 }), lidId).x0).toBeCloseTo(20, 4);
  });

  it("own: the lid has its own width, depth, height and no fit gap", () => {
    const setup = link({ mode: "own" });
    const gen = createImportedGenerator("t", BOX_AND_LID, setup);
    const keys = gen.params.map((p) => p.key);
    expect(keys).toEqual(expect.arrayContaining(["p1_baseWidth", "p1_baseHeight", "p1_boxHeight"]));
    expect(keys).not.toContain("p1_gap");
    const g = gen.generate({ width: 224, baseWidth: 60, p1_baseWidth: 90, p1_baseHeight: 50 });
    expect(extent(g, setup.rootId).w).toBeCloseTo(60, 5);
    expect(extent(g, lidId).w).toBeCloseTo(90, 5);
    expect(extent(g, lidId).h).toBeCloseTo(50, 5);
    expect(g.params).toMatchObject({ p1_baseWidth: 90, p1_baseHeight: 50 });
  });

  it("swap: pairs the lid's sizes crosswise with the main body's", () => {
    const setup = link({ swap: true });
    const g = createImportedGenerator("t", BOX_AND_LID, setup).generate({ width: 224, baseWidth: 60 });
    expect(extent(g, lidId).w).toBeCloseTo(44, 5); // follows the body's other size now (unchanged)
    expect(extent(g, lidId).h).toBeCloseTo(64, 5); // follows the 60 (+ 4 as drawn)
  });

  it("follow is the default, and a bad link is refused", () => {
    expect(createImportedGenerator("t", BOX_AND_LID, link({ mode: "follow" })).params.map((p) => p.key)).toContain("p1_gap");
    expect(validateFoldSetup(link({ mode: "wide" as never })).join(" ")).toMatch(/size link/);
    expect(validateFoldSetup(link({ mode: "own", swap: true }))).toEqual([]);
  });
});
