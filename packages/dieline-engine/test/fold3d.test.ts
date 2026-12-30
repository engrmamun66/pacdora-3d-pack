import { describe, expect, it } from "vitest";
import {
  IDENTITY,
  PRINTED_NORMAL,
  axisAngle,
  flatPoint,
  foldTree,
  generateDieline,
  multiply,
  sheetOrigin,
  transformDirection,
  transformPoint,
  translation,
  type FoldTree,
  type TuckEndParams,
  type Vec3,
} from "../src";

const close = (a: Vec3, b: Vec3, digits = 6) => {
  expect(a.x).toBeCloseTo(b.x, digits);
  expect(a.y).toBeCloseTo(b.y, digits);
  expect(a.z).toBeCloseTo(b.z, digits);
};

describe("matrix math", () => {
  it("identity leaves points unchanged", () => {
    close(transformPoint(IDENTITY, { x: 1, y: 2, z: 3 }), { x: 1, y: 2, z: 3 });
  });

  it("rotates 90 degrees about z (right-handed)", () => {
    const r = axisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2);
    close(transformPoint(r, { x: 1, y: 0, z: 0 }), { x: 0, y: 1, z: 0 });
  });

  it("composes translation after rotation in the right order", () => {
    const m = multiply(translation(10, 0, 0), axisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2));
    close(transformPoint(m, { x: 1, y: 0, z: 0 }), { x: 10, y: 1, z: 0 });
  });

  it("directions ignore translation", () => {
    close(transformDirection(translation(5, 5, 5), { x: 0, y: 0, z: 1 }), { x: 0, y: 0, z: 1 });
  });
});

describe("folding the tuck-end carton", () => {
  const geo = generateDieline("tuck-end-carton", { width: 100, depth: 50, height: 150 });
  const p = geo.params as TuckEndParams;
  const o = sheetOrigin(p);
  const tree = geo.foldTree;
  const vertexWorld = (id: string, m: Map<string, readonly number[]>) =>
    tree.panels.find((x) => x.id === id)!.polygon.map((v) => transformPoint(m.get(id)!, flatPoint(v)));

  it("progress 0 leaves every panel flat (identity)", () => {
    const flat = foldTree(tree, { progress: 0 });
    for (const panel of tree.panels) {
      for (const v of panel.polygon) close(transformPoint(flat.get(panel.id)!, flatPoint(v)), flatPoint(v));
    }
  });

  it("closed: front stays at z=0, back sits at z=depth, sides at x=0 and x=width", () => {
    const m = foldTree(tree);
    for (const v of vertexWorld("front", m)) expect(v.z).toBeCloseTo(0, 6);
    for (const v of vertexWorld("back", m)) expect(v.z).toBeCloseTo(50, 6);
    for (const v of vertexWorld("right", m)) expect(v.x).toBeCloseTo(o.x + 100, 6);
    for (const v of vertexWorld("left", m)) expect(v.x).toBeCloseTo(o.x, 6);
  });

  it("closed: top closure is the lid at the top face (y = origin.y)", () => {
    const m = foldTree(tree);
    for (const v of vertexWorld("top-closure", m)) expect(v.y).toBeCloseTo(o.y, 6);
  });

  it("closed: tuck flap hangs down inside, against the front panel", () => {
    const m = foldTree(tree);
    const tuck = vertexWorld("top-tuck", m);
    for (const v of tuck) {
      expect(v.z).toBeCloseTo(0, 6);
      expect(v.y).toBeGreaterThanOrEqual(o.y - 1e-6);
      expect(v.y).toBeLessThanOrEqual(o.y + p.tuckDepth + 1e-6);
    }
  });

  it("closed: glue flap lies in the plane of the left panel (glued inside it)", () => {
    const m = foldTree(tree);
    for (const v of vertexWorld("glue", m)) {
      expect(v.x).toBeCloseTo(o.x, 6);
      expect(v.z).toBeGreaterThanOrEqual(-1e-6);
      expect(v.z).toBeLessThanOrEqual(50 + 1e-6);
    }
  });

  it("closed: printed side of the front faces the viewer (-z)", () => {
    const m = foldTree(tree);
    close(transformDirection(m.get("front")!, PRINTED_NORMAL), { x: 0, y: 0, z: -1 });
    close(transformDirection(m.get("back")!, PRINTED_NORMAL), { x: 0, y: 0, z: 1 });
  });

  it("half-way: the right panel is at 45 degrees", () => {
    const m = foldTree(tree, { progress: 0.5 });
    const n = transformDirection(m.get("right")!, PRINTED_NORMAL);
    // Printed normal starts at -z and rotates 45 degrees toward +x.
    close(n, { x: Math.SQRT1_2, y: 0, z: -Math.SQRT1_2 });
  });

  it("per-hinge override keeps one flap open while the rest close", () => {
    const m = foldTree(tree, { progress: 1, hingeProgress: { "h-top-closure": 0 } });
    // Lid stays flat relative to the back panel: coplanar with the back (z = depth).
    for (const v of vertexWorld("top-closure", m)) expect(v.z).toBeCloseTo(50, 6);
  });

  it("all closed-box checks are part of normal generation", () => {
    const names = geo.checks.map((c) => c.name);
    for (const n of ["folded-box-size", "folded-seam-closes", "folded-top-closure-closes", "folded-bottom-closure-closes", "folded-print-outside"]) {
      expect(names).toContain(n);
    }
    expect(geo.checks.every((c) => c.pass)).toBe(true);
  });
});

describe("a part with an exact place", () => {
  const square = (id: string, x: number, y: number, w: number, h: number) => ({ id, role: "body" as const, label: id, printable: true, polygon: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] });
  /** A cover of two panels, and a plate that is set on the first one before the second one closes over it. */
  const tree: FoldTree = {
    rootId: "floor",
    panels: [square("floor", 0, 0, 100, 60), square("top", 0, 60, 100, 60), square("plate", 300, 0, 40, 90)],
    hinges: [{ id: "h", parentId: "floor", childId: "top", a: { x: 0, y: 60 }, b: { x: 100, y: 60 }, foldAngleDeg: 90, foldOrder: 2 }],
    parts: [{ rootId: "plate", placement: { mode: "inside" }, rest: { onId: "floor", at: { x: 50, y: 30, z: 5 }, turn: { z: 90 }, step: 1 } }],
  };
  const middle = (progress: number, id = "plate", at = { x: 320, y: 45 }) => transformPoint(foldTree(tree, { progress }).get(id)!, { ...at, z: 0 });

  it("starts where the sheet has it and is in place after its own step", () => {
    close(middle(0), { x: 320, y: 45, z: 0 });
    close(middle(0.5), { x: 50, y: 30, z: 5 });
    close(middle(1), { x: 50, y: 30, z: 5 });
    close(middle(0.5, "top", { x: 50, y: 120 }), { x: 50, y: 120, z: 0 }); // the cover still lies flat
    close(middle(1, "top", { x: 50, y: 120 }), { x: 50, y: 60, z: 60 });
  });

  it("is turned, and comes straight down at the end", () => {
    close(transformPoint(foldTree(tree, { progress: 1 }).get("plate")!, { x: 320, y: 90, z: 0 }), { x: 5, y: 30, z: 5 });
    const near = middle(0.45);
    expect(near.x).toBeCloseTo(50, 6);
    expect(near.y).toBeCloseTo(30, 6);
    expect(near.z).toBeGreaterThan(5);
  });

  it("moves without a jump", () => {
    let last = middle(0);
    for (let p = 0.005; p <= 1; p += 0.005) {
      const now = middle(p);
      expect(Math.hypot(now.x - last.x, now.y - last.y, now.z - last.z)).toBeLessThan(15);
      last = now;
    }
  });

  it("moves with the panel it lies on, also upside down", () => {
    const lid: FoldTree = { ...tree, parts: [{ rootId: "plate", placement: { mode: "inside" }, rest: { onId: "top", at: { x: 50, y: 90, z: 5 }, turn: { x: 180 }, step: 1 } }] };
    const world = foldTree(lid, { progress: 1 }).get("plate")!;
    close(transformPoint(world, { x: 320, y: 45, z: 0 }), { x: 50, y: 55, z: 30 });
    expect(transformDirection(world, PRINTED_NORMAL).y).toBeCloseTo(-1, 6); // its printed side looks away from the panel it lies on
  });

  it("stands on its lower edge and turns about the upright", () => {
    const stand = (spin: number): FoldTree => ({ ...tree, parts: [{ rootId: "plate", placement: { mode: "inside" }, rest: { onId: "floor", at: { x: 50, y: 30, z: 45 }, turn: { x: -90, spin }, step: 1 } }] });
    const at = (spin: number, x: number, y: number) => transformPoint(foldTree(stand(spin), { progress: 1 }).get("plate")!, { x, y, z: 0 });
    close(at(0, 320, 90), { x: 50, y: 30, z: 0 }); // its lower edge on the sheet is down
    close(at(0, 340, 45), { x: 70, y: 30, z: 45 });
    close(at(90, 340, 45), { x: 50, y: 50, z: 45 });
  });

  it("stays where the sheet has it while it is held back, and takes the whole fold when it is alone", () => {
    const at = (opts: Parameters<typeof foldTree>[1]) => transformPoint(foldTree(tree, opts).get("plate")!, { x: 320, y: 45, z: 0 });
    const top = (opts: Parameters<typeof foldTree>[1]) => transformPoint(foldTree(tree, opts).get("top")!, { x: 50, y: 120, z: 0 });
    for (const progress of [0, 0.5, 1]) {
      close(at({ progress, onlyHinges: ["h"], onlyParts: [] }), { x: 320, y: 45, z: 0 });
      close(at({ progress, onlyHinges: [] }), { x: 320, y: 45, z: 0 });
      close(top({ progress, onlyHinges: [], onlyParts: ["plate"] }), { x: 50, y: 120, z: 0 });
    }
    close(at({ progress: 1, onlyHinges: [], onlyParts: ["plate"] }), { x: 50, y: 30, z: 5 });
    close(top({ progress: 1, onlyHinges: ["h"], onlyParts: [] }), { x: 50, y: 60, z: 60 });
    // Alone it has the whole fold for its move; with the hinge the two share it as always.
    expect(at({ progress: 0.25, onlyHinges: [], onlyParts: ["plate"] })).toEqual(at({ progress: 0.125 }));
    expect([...foldTree(tree, { progress: 0.4, onlyHinges: ["h"], onlyParts: ["plate"] })]).toEqual([...foldTree(tree, { progress: 0.4 })]);
  });

  it("folds where it lies when it has no way to go", () => {
    const stays: FoldTree = { ...tree, parts: [{ rootId: "plate", placement: { mode: "inside" }, rest: { onId: "floor", at: { x: 320, y: 45, z: 0 }, step: 1, from: { z: 0 } } }] };
    for (const progress of [0, 0.2, 0.5, 1]) close(transformPoint(foldTree(stays, { progress }).get("plate")!, { x: 320, y: 45, z: 0 }), { x: 320, y: 45, z: 0 });
  });
});
