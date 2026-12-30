import { describe, expect, it } from "vitest";
import {
  type DielineGeometry,
  type FlatDieline,
  type FlatPath,
  type FoldSetup,
  type FoldTree,
  type Mat4,
  ImportedDielineError,
  createImportedGenerator,
  outlineArea,
  panelOutline,
  detectFoldSetup,
  extendFoldLines,
  flatPoint,
  flattenOutline,
  foldAngles,
  foldTree,
  generateDieline,
  stagedHingeProgress,
  transformPoint,
  validateFoldSetup,
} from "../src";

const toFlat = (geo: DielineGeometry): FlatDieline => ({
  cut: [
    ...geo.cutLoops.map((o): FlatPath => ({ pts: flattenOutline(o).flatMap((p) => [p.x, p.y]), closed: true })),
    ...geo.slitLines.map((s): FlatPath => ({ pts: [s.a.x, s.a.y, s.b.x, s.b.y], closed: false })),
  ],
  crease: geo.creaseLines.map((c): FlatPath => ({ pts: [c.a.x, c.a.y, c.b.x, c.b.y], closed: false })),
  bleed: [],
  guide: [],
});

const foldedDims = (tree: FoldTree, progress = 1): number[] => {
  const world = foldTree(tree, { progress });
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of tree.panels) {
    for (const v of p.polygon) {
      const q = transformPoint(world.get(p.id)!, flatPoint(v));
      [q.x, q.y, q.z].forEach((c, i) => {
        lo[i] = Math.min(lo[i]!, c);
        hi[i] = Math.max(hi[i]!, c);
      });
    }
  }
  return hi.map((h, i) => h - lo[i]!).sort((a, b) => a - b);
};

const closed = (...xy: number[]): FlatPath => ({ pts: xy, closed: true });
const line = (...xy: number[]): FlatPath => ({ pts: xy, closed: false });
const rect = (x: number, y: number, w: number, h: number) => closed(x, y, x + w, y, x + w, y + h, x, y + h);
const flatOf = (cut: FlatPath[], crease: FlatPath[], guide: FlatPath[] = []): FlatDieline => ({ cut, crease, bleed: [], guide });

const sortNum = (a: readonly number[]) => [...a].sort((p, q) => p - q);
const polyArea = (poly: readonly number[]) => {
  let s = 0;
  for (let i = 0; i < poly.length; i += 2) {
    const j = (i + 2) % poly.length;
    s += poly[i]! * poly[j + 1]! - poly[j]! * poly[i + 1]!;
  }
  return Math.abs(s) / 2;
};

/** A cube net (cross of six 50 mm squares). */
const CUBE = flatOf(
  [closed(50, 0, 100, 0, 100, 50, 150, 50, 150, 100, 100, 100, 100, 200, 50, 200, 50, 100, 0, 100, 0, 50, 50, 50)],
  [line(50, 50, 100, 50), line(50, 100, 100, 100), line(50, 150, 100, 150), line(50, 50, 50, 100), line(100, 50, 100, 100)],
);

/** Two 50 x 50 panels side by side, folded along x = 50. */
const TWO = flatOf([rect(0, 0, 100, 50)], [line(50, 0, 50, 50)]);

const generatorOf = (flat: FlatDieline, setup: FoldSetup) => createImportedGenerator("t", flat, setup);

describe("fold detection against the engine's own cartons", () => {
  const cases = [
    ["tuck-end-carton", { width: 100, depth: 50, height: 150 }],
    ["crash-lock-carton", { width: 80, depth: 60, height: 120 }],
    ["slotted-box", { width: 300, depth: 200, height: 200 }],
  ] as const;

  for (const [id, params] of cases) {
    describe(id, () => {
      const geo = generateDieline(id, params);
      const flat = toFlat(geo);
      const { setup, warnings } = detectFoldSetup(flat);

      it("finds the same panels and hinges as the original fold tree", () => {
        expect(setup.panels).toHaveLength(geo.foldTree.panels.length);
        expect(setup.hinges).toHaveLength(geo.foldTree.hinges.length);
        expect(warnings).toEqual([]);
        expect(validateFoldSetup(setup)).toEqual([]);
      });

      it("panel areas and hinge lengths match the original", () => {
        // The original panels have true arcs; the imported ones have the flattened arcs (chords within 5 micrometres).
        const want = sortNum(geo.foldTree.panels.map((p) => outlineArea(panelOutline(p))));
        const got = sortNum(setup.panels.map((p) => polyArea(p.polygon)));
        got.forEach((a, i) => expect(Math.abs(a - want[i]!) / want[i]!).toBeLessThan(1e-4));
        const wantLen = sortNum(geo.foldTree.hinges.map((h) => Math.hypot(h.b.x - h.a.x, h.b.y - h.a.y)));
        const gotLen = sortNum(setup.hinges.map((h) => Math.hypot(h.line[2] - h.line[0], h.line[3] - h.line[1])));
        gotLen.forEach((l, i) => expect(l).toBeCloseTo(wantLen[i]!, 6));
      });

      it("every original hinge line is found (as an unordered segment)", () => {
        const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
        for (const h of geo.foldTree.hinges) {
          const hit = setup.hinges.find(
            (d) =>
              (same(d.line[0], h.a.x) && same(d.line[1], h.a.y) && same(d.line[2], h.b.x) && same(d.line[3], h.b.y)) ||
              (same(d.line[0], h.b.x) && same(d.line[1], h.b.y) && same(d.line[2], h.a.x) && same(d.line[3], h.a.y)),
          );
          expect(hit, `hinge ${h.id}`).toBeDefined();
        }
      });

      it("folds to the same box size as the original (within 1%)", () => {
        const folded = generatorOf(flat, setup).generate({}).foldTree;
        const want = foldedDims(geo.foldTree);
        const got = foldedDims(folded);
        got.forEach((d, i) => expect(Math.abs(d - want[i]!) / want[i]!).toBeLessThan(0.01));
      });

      it("with the original fold angles, folds exactly like the original", () => {
        const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
        const angles = setup.hinges.map((d) => {
          const h = geo.foldTree.hinges.find(
            (o) =>
              (same(d.line[0], o.a.x) && same(d.line[1], o.a.y) && same(d.line[2], o.b.x) && same(d.line[3], o.b.y)) ||
              (same(d.line[0], o.b.x) && same(d.line[1], o.b.y) && same(d.line[2], o.a.x) && same(d.line[3], o.a.y)),
          )!;
          return { ...d, angleDeg: h.foldAngleDeg };
        });
        const folded = generatorOf(flat, { ...setup, hinges: angles }).generate({}).foldTree;
        const want = foldedDims(geo.foldTree);
        foldedDims(folded).forEach((d, i) => expect(d).toBeCloseTo(want[i]!, 6));
      });

      it("is deterministic", () => {
        expect(JSON.stringify(detectFoldSetup(flat))).toBe(JSON.stringify({ setup, warnings }));
      });
    });
  }

  it("names panels in reading order, picks the largest panel as root and sets default roles", () => {
    const geo = generateDieline("tuck-end-carton", { width: 100, depth: 50, height: 150 });
    const { setup } = detectFoldSetup(toFlat(geo));
    expect(setup.panels.map((p) => p.id)).toEqual(setup.panels.map((_, i) => `p${i + 1}`));
    expect(setup.panels.map((p) => p.label)).toEqual(setup.panels.map((_, i) => `Panel ${i + 1}`));
    const areas = new Map(setup.panels.map((p) => [p.id, polyArea(p.polygon)]));
    const root = setup.panels.find((p) => p.id === setup.rootId)!;
    expect(root.role).toBe("body");
    for (const p of setup.panels) expect(areas.get(p.id)!).toBeLessThanOrEqual(areas.get(root.id)! + 1e-9);
    const depth = new Map<string, number>([[setup.rootId, 0]]);
    for (const h of setup.hinges) depth.set(h.childId, depth.get(h.parentId)! + 1);
    for (const h of setup.hinges) {
      expect(h.angleDeg).toBe(90);
      expect(h.order).toBe(depth.get(h.childId));
      expect(h.id).toMatch(/^h\d+$/);
    }
    for (const p of setup.panels) {
      if (depth.get(p.id)! <= 1) expect(p.role).toBe("body");
      else expect(["closure", "tuck"]).toContain(p.role);
      expect(p.printable).toBe(p.role !== "tuck");
    }
    expect(setup.panels.some((p) => p.role === "tuck")).toBe(true);
  });

  it("is fast on a dieline with thousands of tiny segments", () => {
    const geo = generateDieline("tuck-end-carton", { width: 100, depth: 50, height: 150, dustFlapCornerRadius: 8, tuckCornerCut: 8 });
    const flat: FlatDieline = {
      ...toFlat(geo),
      cut: [
        ...geo.cutLoops.map((o): FlatPath => ({ pts: flattenOutline(o, 1e-7).flatMap((p) => [p.x, p.y]), closed: true })),
        ...geo.slitLines.map((s): FlatPath => ({ pts: [s.a.x, s.a.y, s.b.x, s.b.y], closed: false })),
      ],
    };
    const segments = flat.cut.reduce((n, p) => n + p.pts.length / 2, 0);
    expect(segments).toBeGreaterThan(4000);
    const t0 = performance.now();
    const { setup } = detectFoldSetup(flat);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(1000);
    expect(setup.panels).toHaveLength(13);
    expect(setup.hinges).toHaveLength(12);
    expect(validateFoldSetup(setup)).toEqual([]);
  });
});

describe("fold detection on hand-written dielines", () => {
  it("cross-shaped box: six panels, five hinges, folds to a cube", () => {
    const { setup, warnings } = detectFoldSetup(CUBE);
    expect(warnings).toEqual([]);
    expect(setup.panels).toHaveLength(6);
    expect(setup.hinges).toHaveLength(5);
    expect(validateFoldSetup(setup)).toEqual([]);
    const tree = generatorOf(CUBE, setup).generate({}).foldTree;
    foldedDims(tree).forEach((d) => expect(d).toBeCloseTo(50, 6));
  });

  it("a hole is void, not a panel, and is reported", () => {
    const flat = flatOf([rect(0, 0, 100, 60), rect(10, 10, 10, 10)], [line(50, 0, 50, 60)]);
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(2);
    expect(setup.hinges).toHaveLength(1);
    expect(setup.panels.some((p) => Math.abs(polyArea(p.polygon) - 100) < 1e-6)).toBe(false);
    expect(warnings.join(" ")).toMatch(/cut-out/);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("a fold line that stops a fraction of a millimetre short of the cut edge still splits the sheet", () => {
    // Both ends 0.4 mm short: drawing programs leave gaps like this. Without gap closing the line is dangling and the sheet is one panel.
    const flat = flatOf([rect(0, 0, 100, 60)], [line(50, 0.4, 50, 59.6)]);
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(2);
    expect(setup.hinges).toHaveLength(1);
    expect(Math.hypot(setup.hinges[0]!.line[2] - setup.hinges[0]!.line[0], setup.hinges[0]!.line[3] - setup.hinges[0]!.line[1])).toBeCloseTo(60, 6);
    expect(warnings.join(" ")).toMatch(/2 fold line ends were joined/);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("a fan of fold lines from a corner, each stopping short of the opposite edge, gives one panel per petal", () => {
    // Lines from the corner (0, 100) toward (25, 0), (50, 0) and (75, 0), each ending 0.5 mm early along its own direction.
    const toward = (x: number) => {
      const len = Math.hypot(x, 100);
      const f = (len - 0.5) / len;
      return line(0, 100, x * f, 100 - 100 * f);
    };
    const flat = flatOf([rect(0, 0, 100, 100)], [toward(25), toward(50), toward(75)]);
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(4);
    expect(setup.hinges).toHaveLength(3);
    expect(warnings.join(" ")).toMatch(/3 fold line ends were joined/);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("flaps beside a tab: fold lines that end a hair above the cut corner still separate flaps, body and tab", () => {
    // A stem (x 100..200) with a flap on each side and a tab below it. The fold lines end 0.13 mm above the cut corner and the left one is 0.13 mm off the tab fold.
    const outline = closed(50, 0, 250, 0, 250, 100.13, 200, 100.13, 192, 120, 108, 120, 100, 100.13, 50, 100.13);
    const flat = flatOf([outline], [line(100.13, 0, 100.13, 99.87), line(200, 0, 200, 99.87), line(100, 99.87, 200, 99.87)]);
    const { setup } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(4);
    expect(setup.hinges).toHaveLength(3);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("a flap that touches the body only at a corner hangs off the panel it shares a fold line with", () => {
    // Stem (x 0..100), side panel B (x 100..200, y 0..100) and flap C above B. C also touches the stem along a 5.5 mm piece of x = 100.
    const outline = closed(0, -100, 100, -100, 100, -5.5, 105, -1.5, 105, -50, 200, -50, 200, 100, 0, 100);
    const flat = flatOf([outline], [line(100, -5.5, 100, 100), line(100, 0, 200, 0)]);
    const { setup } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(3);
    expect(setup.hinges).toHaveLength(2);
    const at = (x: number, y: number) => setup.panels.find((p) => {
      const xs = p.polygon.filter((_, i) => i % 2 === 0);
      const ys = p.polygon.filter((_, i) => i % 2 === 1);
      return Math.min(...xs) <= x && x <= Math.max(...xs) && Math.min(...ys) <= y && y <= Math.max(...ys);
    })!;
    const b = at(150, 50);
    const c = at(150, -25);
    expect(setup.hinges.find((h) => h.childId === c.id)?.parentId).toBe(b.id);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("a fold line that ends well inside the sheet (a real gap, not a drawing slip) is still ignored", () => {
    const flat = flatOf([rect(0, 0, 100, 60)], [line(50, 10, 50, 50)]);
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(1);
    expect(setup.hinges).toHaveLength(0);
    expect(warnings.join(" ")).toMatch(/ends inside a panel|end inside a panel/);
    expect(warnings.join(" ")).not.toMatch(/joined/);
  });

  it("fold lines that stop several mm short of the outline are made longer, along their own line, and split the sheet", () => {
    // 6 mm short at every end (6 % of the sheet): more than a drawing slip, less than a real gap.
    const flat = flatOf([rect(0, 0, 100, 100)], [line(50, 6, 50, 94), line(6, 50, 94, 50)]);
    const grown = extendFoldLines(flat);
    expect(grown.extended).toBe(4);
    expect(grown.flat.crease[0]!.pts).toEqual([50, 0, 50, 100]);
    expect(grown.flat.crease[1]!.pts).toEqual([0, 50, 100, 50]);
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(4);
    expect(warnings.join(" ")).toMatch(/made longer/);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("panels joined in a ring report the line left open and all the lines of the ring, and the open line can be chosen", () => {
    // Four quarters of a square: each touches two others, so the four fold lines form a ring and one has to stay open.
    const flat = flatOf([rect(0, 0, 100, 100)], [line(50, 0, 50, 100), line(0, 50, 100, 50)]);
    const first = detectFoldSetup(flat);
    expect(first.setup.panels).toHaveLength(4);
    expect(first.setup.hinges).toHaveLength(3);
    expect(first.loops).toHaveLength(1);
    const ring = first.loops![0]!;
    expect(ring.lines).toHaveLength(4);
    expect(ring.lines[0]).toBe(ring.open);
    // Choose a different line of the ring to stay open: the tree is rebuilt without it, and the old open line is a hinge now.
    const other = ring.lines[2]!;
    const again = detectFoldSetup(flat, { openLines: [other.line] });
    expect(again.setup.panels).toHaveLength(4);
    expect(again.setup.hinges).toHaveLength(3);
    expect(again.loops).toHaveLength(1);
    const near = (a: readonly number[], b: readonly number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 0.2);
    const sameLine = (a: readonly number[], b: readonly number[]) => near(a, b) || near(a, [b[2]!, b[3]!, b[0]!, b[1]!]);
    expect(sameLine(again.loops![0]!.open.line, other.line)).toBe(true);
    expect(again.setup.hinges.some((h) => sameLine(h.line, other.line))).toBe(false);
    expect(again.setup.hinges.some((h) => sameLine(h.line, ring.open.line))).toBe(true);
    expect(validateFoldSetup(again.setup)).toEqual([]);
  });

  it("a very short shared edge that closes a ring is not offered as a slit", () => {
    // Left panel A, and on the right a tall panel B above a thin strip C (2 mm): A touches C only along 2 mm, so A-B, B-C, C-A is a ring
    // whose open line would be that 2 mm edge. It is not a real fold, so there is nothing to choose.
    const flat = flatOf([rect(0, 0, 100, 60)], [line(60, 0, 60, 60), line(60, 58, 100, 58)]);
    const { setup, loops, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(3);
    expect(loops).toBeUndefined();
    expect(warnings.join(" ")).toMatch(/very short shared edge/);
  });

  it("a sheet without a ring reports none", () => {
    expect(detectFoldSetup(flatOf([rect(0, 0, 100, 60)], [line(50, 0, 50, 60)])).loops).toBeUndefined();
  });

  it("a fold line end past the outline is cut back to the outline", () => {
    const flat = flatOf([rect(0, 0, 100, 60)], [line(50, -10, 50, 70)]);
    const cut = extendFoldLines(flat);
    expect(cut.trimmed).toBe(2);
    expect(cut.flat.crease[0]!.pts).toEqual([50, 0, 50, 60]);
    const { setup } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(2);
  });

  it("an end that already touches a line, and one far from every line, are left alone", () => {
    const flat = flatOf([rect(0, 0, 100, 60)], [line(50, 0, 50, 60), line(20, 20, 20, 30)]);
    expect(extendFoldLines(flat).flat).toBe(flat);
  });

  it("a U-shaped cut that starts and ends on a fold (a handle slot) is empty space, not a panel", () => {
    // A 300 wide flap above a body, joined by a fold; the slot is cut up from the fold.
    const flat = flatOf([rect(0, 0, 300, 280), line(100, 100, 100, 60, 200, 60, 200, 100)], [line(0, 100, 300, 100)]);
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(2);
    expect(setup.hinges).toHaveLength(1);
    // The slot is a notch in the flap: no panel is the size of the slot (100 x 40).
    expect(setup.panels.some((p) => Math.abs(polyArea(p.polygon) - 4000) < 1e-6)).toBe(false);
    expect(warnings.join(" ")).toMatch(/handle slot/);
    expect(warnings.join(" ")).not.toMatch(/does not separate/);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("a side wall between two folds, with a slit above and below it, is a panel", () => {
    // Bottom, side wall, inner wall in a row; the corner flaps above and below the side wall are only cut loose from it.
    const flat = flatOf(
      [rect(0, 0, 200, 140), line(100, 40, 140, 40), line(100, 100, 140, 100)],
      [line(100, 0, 100, 140), line(140, 40, 140, 100), line(140, 0, 140, 40), line(140, 100, 140, 140)],
    );
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels.some((p) => Math.abs(polyArea(p.polygon) - 2400) < 1e-6)).toBe(true); // 40 x 60
    expect(setup.panels.length - setup.hinges.length).toBe(1); // one piece
    expect(warnings.join(" ")).not.toMatch(/handle slot/);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("a thumb notch closed by a perforated line is empty space, not a panel", () => {
    // The line between the two panels is cut and fold by turns, so the notch above it meets several separate cuts.
    const flat = flatOf(
      [rect(0, 0, 100, 100), line(40, 50, 40, 40, 60, 40, 60, 50), line(44, 50, 48, 50), line(52, 50, 56, 50)],
      [line(0, 50, 44, 50), line(48, 50, 52, 50), line(56, 50, 100, 50)],
    );
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(2);
    expect(warnings.join(" ")).toMatch(/handle slot/);
  });

  it("a real flap (cut on the outline) is still a panel", () => {
    const flat = flatOf([closed(0, 0, 100, 0, 100, 60, 50, 60, 50, 80, 0, 80)], [line(0, 60, 50, 60), line(50, 60, 50, 80)]);
    const { warnings } = detectFoldSetup(flat);
    expect(warnings.join(" ")).not.toMatch(/handle slot/);
  });

  it("a window inside a panel is a real hole in the generated 3D panel", () => {
    const flat = flatOf([rect(0, 0, 100, 60), rect(10, 10, 20, 20)], [line(50, 0, 50, 60)]);
    const { setup } = detectFoldSetup(flat);
    const tree = generatorOf(flat, setup).generate({}).foldTree;
    const holed = tree.panels.filter((p) => (p.holes?.length ?? 0) > 0);
    expect(holed).toHaveLength(1);
    expect(holed[0]!.holes).toHaveLength(1);
  });

  it("an open slit and a cut touching the outline do not create panels", () => {
    const flat = flatOf([rect(0, 0, 100, 60), line(75, 0, 75, 20)], [line(50, 0, 50, 60)]);
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(2);
    expect(setup.hinges).toHaveLength(1);
    expect(warnings).toEqual([]);
  });

  it("snaps endpoints that are within 0.02 mm and splits T junctions", () => {
    const flat = flatOf([rect(0, 0, 100, 60)], [line(50.01, -0.005, 49.99, 60.015)]);
    const { setup } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(2);
    expect(setup.hinges).toHaveLength(1);
  });

  it("splits lines that cross", () => {
    const flat = flatOf([rect(0, 0, 100, 100)], [line(0, 50, 100, 50), line(50, 0, 50, 100)]);
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(4);
    // 4 adjacent pairs; a tree uses 3, the fourth would close a loop.
    expect(setup.hinges).toHaveLength(3);
    expect(warnings.join(" ")).toMatch(/loop/);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("a fold line that ends inside a panel is ignored with a warning", () => {
    const flat = flatOf([rect(0, 0, 100, 60)], [line(50, 0, 50, 60), line(20, 30, 40, 30)]);
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(2);
    expect(setup.hinges).toHaveLength(1);
    expect(warnings.join(" ")).toMatch(/ignored/);
  });

  it("panels cut free from the rest are left out with a warning", () => {
    const flat = flatOf([rect(0, 0, 100, 60), line(0, 15, 100, 15)], [line(50, 15, 50, 60)]);
    const { setup, warnings } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(2); // the two lower halves; the strip above the cut is not connected
    expect(setup.hinges).toHaveLength(1);
    expect(warnings.join(" ")).toMatch(/not connected/);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("a fold between two panels that is cut along part of its length still makes one hinge", () => {
    // Fold at x = 50 with a slit in the middle (cut over the same line): panels stay joined at the two ends.
    const flat = flatOf([rect(0, 0, 100, 60), line(50, 20, 50, 40)], [line(50, 0, 50, 20), line(50, 40, 50, 60)]);
    const { setup } = detectFoldSetup(flat);
    expect(setup.panels).toHaveLength(2);
    expect(setup.hinges).toHaveLength(1);
    expect(setup.hinges[0]!.line.map((v) => Math.round(v))).toEqual(expect.arrayContaining([50]));
    expect(Math.hypot(setup.hinges[0]!.line[2] - setup.hinges[0]!.line[0], setup.hinges[0]!.line[3] - setup.hinges[0]!.line[1])).toBeCloseTo(60, 6);
    expect(validateFoldSetup(setup)).toEqual([]);
  });

  it("shared edges that are cut are not hinges", () => {
    const flat = flatOf([rect(0, 0, 100, 60), line(50, 0, 50, 60)], []);
    const { setup } = detectFoldSetup(flat);
    expect(setup.hinges).toHaveLength(0);
    expect(setup.panels).toHaveLength(1); // the other half is unreachable
  });

  it("returns warnings, not exceptions, for empty or odd input", () => {
    expect(detectFoldSetup(flatOf([], [])).setup.panels).toHaveLength(0);
    expect(detectFoldSetup(flatOf([line(0, 0, 10, 0, 10, 10)], [])).warnings.length).toBeGreaterThan(0);
    expect(() => detectFoldSetup(flatOf([closed(0, 0, Number.NaN, 5, 10, 10)], [line(1, 1, 1, 1)]))).not.toThrow();
  });
});

describe("imported generator with a fold setup", () => {
  const setup = detectFoldSetup(CUBE).setup;
  const gen = generatorOf(CUBE, setup);

  it("builds the fold tree from the setup", () => {
    const g = gen.generate({});
    expect(g.foldTree.rootId).toBe(setup.rootId);
    expect(g.foldTree.panels.map((p) => p.id)).toEqual(setup.panels.map((p) => p.id));
    expect(g.foldTree.hinges).toHaveLength(5);
    g.foldTree.hinges.forEach((h, i) => {
      expect(h.foldAngleDeg).toBe(setup.hinges[i]!.angleDeg);
      expect(h.foldOrder).toBe(setup.hinges[i]!.order);
    });
    expect(g.checks.find((c) => c.name === "Folds into 3D")).toEqual({ name: "Folds into 3D", pass: true, detail: "6 panels, 5 hinges" });
    expect(g.checks.every((c) => c.pass)).toBe(true);
  });

  it("without a setup keeps the single sheet panel", () => {
    const g = createImportedGenerator("t", CUBE).generate({});
    expect(g.foldTree.panels.map((p) => p.id)).toEqual(["sheet"]);
    expect(g.foldTree.hinges).toHaveLength(0);
    expect(g.checks.find((c) => c.name === "Folds into 3D")).toBeUndefined();
    expect(g.checks.find((c) => c.name === "Imported shape")!.detail).toMatch(/No 3D fold/);
    expect(createImportedGenerator("t", CUBE, null).generate({}).foldTree.panels).toHaveLength(1);
  });

  it("attaches each guide to the panel that contains its first point", () => {
    const flat = flatOf(TWO.cut as FlatPath[], TWO.crease as FlatPath[], [rect(5, 5, 20, 20), rect(60, 10, 20, 20)]);
    const s = detectFoldSetup(flat).setup;
    const g = generatorOf(flat, s).generate({});
    const host = (x: number) => g.foldTree.panels.find((p) => p.polygon.every((v) => (x < 50 ? v.x <= 50 : v.x >= 50)))!.id;
    expect(g.safeAreas.map((a) => a.panelId)).toEqual([host(10), host(70)]);
    expect(g.safeAreas[0]!.panelId).not.toBe(g.safeAreas[1]!.panelId);
  });

  it("folded size scales with the width", () => {
    const base = foldedDims(gen.generate({}).foldTree);
    const big = foldedDims(gen.generate({ width: 225 }).foldTree); // original width is 150
    big.forEach((d, i) => expect(d).toBeCloseTo(base[i]! * 1.5, 6));

    const geo = generateDieline("tuck-end-carton", { width: 100, depth: 50, height: 150 });
    const flat = toFlat(geo);
    const s = detectFoldSetup(flat).setup;
    const g1 = generatorOf(flat, s).generate({});
    const w = g1.cutBounds.max.x - g1.cutBounds.min.x;
    const g2 = generatorOf(flat, s).generate({ width: w * 0.5 });
    const d1 = foldedDims(g1.foldTree);
    foldedDims(g2.foldTree).forEach((d, i) => expect(d).toBeCloseTo(d1[i]! * 0.5, 6));
  });

  it("rejects an invalid setup with the first problem", () => {
    const bad: FoldSetup = { ...setup, hinges: setup.hinges.map((h, i) => (i === 0 ? { ...h, angleDeg: 0 } : h)) };
    const problems = validateFoldSetup(bad);
    expect(problems.length).toBeGreaterThan(0);
    expect(() => generatorOf(CUBE, bad)).toThrow(ImportedDielineError);
    expect(() => generatorOf(CUBE, bad)).toThrow(problems[0]!);
  });
});

describe("fold direction", () => {
  const setup = detectFoldSetup(TWO).setup;
  const zRange = (angle: number) => {
    const s: FoldSetup = { ...setup, hinges: setup.hinges.map((h) => ({ ...h, angleDeg: angle })) };
    const tree = generatorOf(TWO, s).generate({}).foldTree;
    const world = foldTree(tree);
    const zs = tree.panels.flatMap((p) => p.polygon.map((v) => transformPoint(world.get(p.id)!, flatPoint(v)).z));
    return { min: Math.min(...zs), max: Math.max(...zs) };
  };

  it("a positive angle folds toward +z and a negative one the other way", () => {
    const up = zRange(90);
    const down = zRange(-90);
    expect(up.max).toBeCloseTo(50, 6);
    expect(up.min).toBeCloseTo(0, 6);
    expect(down.min).toBeCloseTo(-50, 6);
    expect(down.max).toBeCloseTo(0, 6);
  });

  it("accepts 180 degrees", () => {
    expect(zRange(180).max).toBeCloseTo(0, 6);
    expect(validateFoldSetup({ ...setup, hinges: setup.hinges.map((h) => ({ ...h, angleDeg: 180 })) })).toEqual([]);
  });
});

describe("staged fold order", () => {
  // Cube net with the root's hinges in step 1 and everything else in step 2.
  const base = detectFoldSetup(CUBE).setup;
  const staged: FoldSetup = { ...base, hinges: base.hinges.map((h) => ({ ...h, order: h.parentId === base.rootId ? 1 : 2 })) };
  const tree = generatorOf(CUBE, staged).generate({}).foldTree;
  const plain: FoldTree = { ...tree, hinges: tree.hinges.map(({ foldOrder: _ignored, ...h }) => h) };

  it("is undefined when no hinge has an order", () => {
    expect(stagedHingeProgress(plain, 0.5)).toBeUndefined();
  });

  it("runs the steps one after another", () => {
    const early = stagedHingeProgress(tree, 0.25)!;
    const mid = stagedHingeProgress(tree, 0.5)!;
    const late = stagedHingeProgress(tree, 0.75)!;
    for (const h of tree.hinges) {
      const [first, second] = h.foldOrder === 1 ? [true, false] : [false, true];
      expect(early[h.id]).toBeCloseTo(first ? 0.5 : 0, 9);
      expect(mid[h.id]).toBeCloseTo(first ? 1 : 0, 9);
      expect(late[h.id]).toBeCloseTo(first ? 1 : 0.5, 9);
      expect(stagedHingeProgress(tree, 1)![h.id]).toBe(1);
      expect(stagedHingeProgress(tree, 0)![h.id]).toBe(0);
      expect(second).toBe(!first);
    }
  });

  it("hinges without an order follow the first step, equal orders fold together", () => {
    const t: FoldTree = {
      ...tree,
      hinges: tree.hinges.map((h, i) => ({ ...h, foldOrder: i === 0 ? undefined : i === 1 ? 3 : i === 2 ? 3 : 7 })),
    };
    const p = stagedHingeProgress(t, 0.5)!;
    // Orders 3 and 7 are two steps; the hinge without an order and both order-3 hinges are in step 0.
    expect(p[t.hinges[0]!.id]).toBe(1);
    expect(p[t.hinges[1]!.id]).toBe(1);
    expect(p[t.hinges[2]!.id]).toBe(1);
    expect(p[t.hinges[3]!.id]).toBe(0);
  });

  it("foldTree uses the stages when only progress is given", () => {
    const world = foldTree(tree, { progress: 0.5 });
    const rootKids = tree.hinges.filter((h) => h.foldOrder === 2);
    expect(rootKids.length).toBeGreaterThan(0);
    for (const h of rootKids) {
      // Second-step children have not started: they sit in their parent's plane.
      const a = world.get(h.parentId)!;
      const b = world.get(h.childId)!;
      b.forEach((v, i) => expect(v).toBeCloseTo(a[i]!, 9));
    }
    const firstKids = tree.hinges.filter((h) => h.foldOrder === 1);
    for (const h of firstKids) {
      const rootWorld = world.get(h.parentId)!;
      expect(world.get(h.childId)).not.toEqual(rootWorld);
    }
  });

  it("an explicit hingeProgress still wins", () => {
    const explicit = Object.fromEntries(tree.hinges.map((h) => [h.id, 0]));
    const world = foldTree(tree, { progress: 0.5, hingeProgress: explicit });
    world.forEach((m) => m.forEach((v, i) => expect(v).toBeCloseTo(i % 5 === 0 ? 1 : 0, 9)));
  });

  it("progress 0 and 1 are identical with and without orders", () => {
    for (const p of [0, 1]) {
      const a = foldTree(tree, { progress: p });
      const b = foldTree(plain, { progress: p });
      for (const [id, m] of b) expect(a.get(id)).toEqual(m);
    }
    expect([...foldTree(tree).values()]).toEqual([...foldTree(plain).values()]);
  });

  it("the closed shape does not depend on the order", () => {
    const flipped: FoldTree = { ...tree, hinges: tree.hinges.map((h) => ({ ...h, foldOrder: 3 - (h.foldOrder ?? 1) })) };
    const a = foldTree(tree, { progress: 1 });
    const b = foldTree(flipped, { progress: 1 });
    for (const [id, m] of b) expect(a.get(id)).toEqual(m);
  });

  describe("a hinge that folds more than once", () => {
    const one = tree.hinges.find((h) => h.parentId === base.rootId);
    const other = tree.hinges.find((h) => h !== one);
    // Step 1: `one` up to 90. Step 2: `other`. Step 3: `one` over to the other side, -90.
    const twice: FoldTree = {
      ...tree,
      hinges: tree.hinges.map((h) => {
        const { foldOrder: _order, ...rest } = h;
        void _order;
        return h.id === one!.id ? { ...rest, foldOrder: 3, foldAngleDeg: -90, earlier: [{ order: 1, angleDeg: 90 }] } : { ...rest, foldOrder: 2 };
      }),
    };
    const at = (t: FoldTree, progress: number, id = one!.id) => foldAngles(t, { progress })[id]!;

    it("goes to each angle in its own step, through flat on the way back", () => {
      expect([0, 1 / 6, 1 / 3, 0.5, 2 / 3, 5 / 6, 1].map((p) => Math.round(at(twice, p)))).toEqual([0, 45, 90, 90, 90, 0, -90]);
      expect([1 / 3, 0.5, 2 / 3, 1].map((p) => Math.round(at(twice, p, other!.id)))).toEqual([0, 45, 90, 90]);
    });
    it("moves the panel to the other side of the sheet, and the closed box is its last angle alone", () => {
      const lowest = (world: ReadonlyMap<string, Mat4>) => {
        const zs = tree.panels.find((p) => p.id === one!.childId)!.polygon.map((v) => transformPoint(world.get(one!.childId)!, { ...v, z: 0 }).z);
        return [Math.min(...zs), Math.max(...zs)] as const;
      };
      expect(lowest(foldTree(twice, { progress: 1 / 3 }))[1]).toBeGreaterThan(1);
      expect(lowest(foldTree(twice, { progress: 1 }))[0]).toBeLessThan(-1);
      const plainOut: FoldTree = { ...plain, hinges: plain.hinges.map((h) => (h.id === one!.id ? { ...h, foldAngleDeg: -90 } : h)) };
      for (const [id, m] of foldTree(plainOut)) {
        m.forEach((v, i) => expect(foldTree(twice, { progress: 1 }).get(id)![i]).toBeCloseTo(v, 9));
        m.forEach((v, i) => expect(foldTree(twice).get(id)![i]).toBeCloseTo(v, 9));
      }
    });
    it("can come back to flat, and only counts its own steps when it folds alone", () => {
      const back: FoldTree = { ...twice, hinges: twice.hinges.map((h) => (h.id === one!.id ? { ...h, foldAngleDeg: 0 } : h)) };
      expect(at(back, 1 / 3)).toBeCloseTo(90, 9);
      expect(at(back, 1)).toBe(0);
      const alone = (p: number) => foldAngles(twice, { progress: p, onlyHinges: [one!.id] });
      expect([0.25, 0.5, 0.75, 1].map((p) => Math.round(alone(p)[one!.id]!))).toEqual([45, 90, 0, -90]);
      expect(alone(1)[other!.id]).toBe(0);
    });
    it("is kept by the generator, and absent for a hinge that folds once", () => {
      const setup: FoldSetup = { ...staged, hinges: staged.hinges.map((h) => (h.id === one!.id ? { ...h, order: 3, angleDeg: -90, earlier: [{ order: 1, angleDeg: 90 }] } : h)) };
      expect(validateFoldSetup(setup)).toEqual([]);
      const made = generatorOf(CUBE, setup).generate({}).foldTree.hinges;
      expect(made.find((h) => h.id === one!.id)!.earlier).toEqual([{ order: 1, angleDeg: 90 }]);
      expect(made.filter((h) => "earlier" in h)).toHaveLength(1);
    });
  });

  it("staging does not change engine cartons that have no orders", () => {
    const geo = generateDieline("tuck-end-carton", { width: 100, depth: 50, height: 150 });
    expect(stagedHingeProgress(geo.foldTree, 0.5)).toBeUndefined();
  });
});

describe("validateFoldSetup", () => {
  const good = detectFoldSetup(TWO).setup;
  const first = (s: FoldSetup) => validateFoldSetup(s)[0] ?? "";

  it("accepts a detected setup", () => {
    expect(validateFoldSetup(good)).toEqual([]);
  });

  it("reports plain problems", () => {
    const [pa, pb] = good.panels as [FoldSetup["panels"][number], FoldSetup["panels"][number]];
    const h = good.hinges[0]!;
    expect(first({ ...good, panels: [] })).toMatch(/no panels/);
    expect(first({ ...good, rootId: "nope" })).toMatch(/root panel/);
    expect(first({ ...good, panels: [pa, { ...pb, id: pa.id }] })).toMatch(/more than once/);
    expect(first({ ...good, hinges: [{ ...h, childId: "zz" }] })).toMatch(/does not exist/);
    expect(first({ ...good, hinges: [{ ...h, angleDeg: 0 }] })).toMatch(/angle/);
    expect(first({ ...good, hinges: [{ ...h, angleDeg: 181 }] })).toMatch(/angle/);
    expect(first({ ...good, hinges: [{ ...h, angleDeg: -181 }] })).toMatch(/angle/);
    expect(first({ ...good, hinges: [{ ...h, order: 0 }] })).toMatch(/fold step/);
    expect(first({ ...good, hinges: [{ ...h, order: 1.5 }] })).toMatch(/fold step/);
    expect(first({ ...good, hinges: [{ ...h, line: [0, 0, 100, 100] }] })).toMatch(/edge of both/);
    expect(first({ ...good, hinges: [{ ...h, line: [h.line[0] + 3, h.line[1], h.line[2], h.line[3]] }] })).toMatch(/edge of both/);
    expect(first({ ...good, panels: [pa, { ...pb, polygon: [0, 0, 10, 10] }] })).toMatch(/at least 3 points/);
    expect(first({ ...good, panels: [pa, { ...pb, polygon: [0, 0, 10, 10, 20, 20] }] })).toMatch(/no area/);
  });

  it("reports panels that are not part of one tree", () => {
    expect(first({ ...good, hinges: [] })).toMatch(/connected tree/);
    const h = good.hinges[0]!;
    // Cycle: the same two panels folded both ways, root unreachable from nothing.
    const cyc = validateFoldSetup({ ...good, hinges: [h, { ...h, id: "h2", parentId: h.childId, childId: h.parentId }] });
    expect(cyc.join(" ")).toMatch(/cannot also fold|different folds|connected tree/);
    const cube = detectFoldSetup(CUBE).setup;
    const loop = cube.hinges[0]!;
    expect(validateFoldSetup({ ...cube, hinges: [...cube.hinges.slice(1), { ...loop, parentId: loop.childId, childId: loop.parentId }] }).length).toBeGreaterThan(0);
  });

  it("accepts a hinge that covers part of a longer edge", () => {
    const h = good.hinges[0]!;
    const mid: [number, number, number, number] = [h.line[0], h.line[1] + 10, h.line[2], h.line[3] - 10];
    expect(validateFoldSetup({ ...good, hinges: [{ ...h, line: mid }] })).toEqual([]);
  });
});
