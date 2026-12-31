import { describe, expect, it } from "vitest";
import { foldTree, movePiece, pieceBoxes, transformPoint, type DielineGeometry } from "@packaging/dieline-engine";
import type { PieceDrawing, PieceKind } from "@packaging/svg-import";
import { assemblySteps, placeItem, setLevel, setSeat } from "./assembly-edit";
import { updateHinge } from "./fold-edit";
import { outsideOnly } from "./rigid-art";
import { closeBridges, drawnBox, rigidBox, rigidStops } from "./rigid-box";

type Lines = PieceDrawing["cut"];
const line = (...pts: number[]) => ({ closed: false, pts });
const rect = (x: number, y: number, w: number, h: number) => ({ closed: true, pts: [x, y, x + w, y, x + w, y + h, x, y + h] });

let sheetX = 0;
const piece = (kind: PieceKind, group: string, w: number, h: number, cut: Lines, crease: Lines = []): PieceDrawing => {
  sheetX += 1000;
  return { name: `${kind} of ${group}`, kind, group, area: { x: sheetX, y: 0, w, h }, cut, crease, bleed: [], x: sheetX, y: 0, w, h };
};
/** A board with a floor of w x h and walls of height z. The corners are cut with small bridges, as the files have them. */
const tray = (group: string, w: number, h: number, z: number, holes: Lines = []) => {
  const [W, H] = [w + 2 * z, h + 2 * z];
  const corner = (x: number, y: number, dx: number, dy: number) => [line(x, y, x + dx * 4, y), line(x + dx * 8, y, x + dx * z, y), line(x + dx * z, y, x + dx * z, y - dy * (z - 8)), line(x + dx * z, y - dy * (z - 4), x + dx * z, y - dy * z)];
  const cut = [rect(0, 0, W, H), ...corner(0, z, 1, 1), ...corner(W, z, -1, 1), ...corner(0, H - z, 1, -1), ...corner(W, H - z, -1, -1), ...holes];
  return piece("board", group, W, H, cut, [line(z, z, W - z, z), line(z, H - z, W - z, H - z), line(z, z, z, H - z), line(W - z, z, W - z, H - z)]);
};
/** Half of a frame: two walls next to each other, with fingers of 2 mm at both ends that go into the other half. */
const half = (group: string, a: number, b: number, h: number, first: 0 | 1) => {
  const [W, u, v] = [a + b, h / 4, (3 * h) / 4];
  const [l, r] = first === 0 ? [0, W] : [2, W - 2];
  const [li, ri] = first === 0 ? [2, W - 2] : [0, W];
  return piece("board", group, W, h, [{ closed: true, pts: [l, 0, r, 0, r, u, ri, u, ri, v, r, v, r, h, l, h, l, v, li, v, li, u, l, u] }], [line(a, 0, a, h)]);
};
/** A board with panels of these heights below each other. */
const cover = (w: number, sizes: number[]) => {
  const total = sizes.reduce((a, b) => a + b, 0);
  const folds = sizes.slice(0, -1).map((_, i) => sizes.slice(0, i + 1).reduce((a, b) => a + b, 0));
  return piece("board", "Cover box", w, total, [rect(0, 0, w, total)], folds.map((y) => line(0, y, w, y)));
};

const corners = (geo: DielineGeometry, progress: number, only?: (id: string) => boolean) => {
  const world = foldTree(geo.foldTree, { progress });
  const pts = geo.foldTree.panels.filter((p) => !only || only(p.id)).flatMap((p) => p.polygon.map((v) => transformPoint(world.get(p.id)!, { x: v.x, y: v.y, z: 0 })));
  const range = (k: "x" | "y" | "z") => [Math.min(...pts.map((p) => p[k])), Math.max(...pts.map((p) => p[k]))] as const;
  return { x: range("x"), y: range("y"), z: range("z") };
};
const size = ([a, b]: readonly [number, number]) => b - a;

describe("closeBridges", () => {
  it("joins lines with a small gap and leaves big gaps open", () => {
    expect(closeBridges([line(0, 5, 4, 5), line(8, 5, 40, 5), line(80, 5, 90, 5)])).toEqual([line(0, 5, 40, 5), line(80, 5, 90, 5)]);
  });
});

describe("rigidBox", () => {
  it("puts a lid upside down over its base", () => {
    const box = rigidBox([tray("Bottom box", 184, 104, 42), tray("Top box", 190, 110, 44)])!;
    expect(box.geo.foldTree.panels).toHaveLength(10); // the corners are waste
    expect(box.geo.foldTree.hinges).toHaveLength(8);
    const base = corners(box.geo, 1, (id) => id.startsWith("1-"));
    const lid = corners(box.geo, 1, (id) => id.startsWith("2-"));
    expect(size(base.z)).toBeCloseTo(42, 3);
    expect(lid.z[1]).toBeCloseTo(44.4, 3); // on top, open side down to the floor
    expect(lid.z[0]).toBeCloseTo(0.4, 3);
    for (const k of ["x", "y"] as const) expect((lid[k][0] + lid[k][1]) / 2).toBeCloseTo((base[k][0] + base[k][1]) / 2, 3);
  });

  describe("a frame of two boards between the box and its lid", () => {
    const boxWith = (h: number) => rigidBox([tray("Bottom box", 184, 104, 50), tray("Top box", 184, 104, 40), half("Left interior frame", 179.2, 99.2, h, 0), half("Right interior frame", 179.2, 99.2, h, 1)])!;
    const [bottom, lid, frame] = [/^1-/, /^2-/, /^[34]-/].map((r) => (id: string) => r.test(id)) as [(id: string) => boolean, (id: string) => boolean, (id: string) => boolean];

    it("stands in the box, higher than its rim, and the lid goes over it", () => {
      const { geo, by, openAt, setup } = boxWith(58);
      expect(by).toBe("system");
      expect(setup.parts!.map((p) => p.seat!.level)).toEqual(["floor", "floor", "rim"]);
      const [floor, around, top] = [corners(geo, 1, (id) => id === geo.foldTree.rootId), corners(geo, 1, frame), corners(geo, 1, lid)];
      expect(around.z[0]).toBeCloseTo(2.4, 3);
      expect(around.z[1]).toBeCloseTo(60.4, 3);
      expect(top.z[1]).toBeCloseTo(90.4, 3); // on the rim: 50 + 40
      // The boards are 2 mm thick to the outside, so there are 0.4 mm left to the walls of the box.
      expect(around.x[0] - floor.x[0]).toBeCloseTo(2.4, 3);
      expect(floor.x[1] - around.x[1]).toBeCloseTo(2.4, 3);
      // It is in the box while the lid is still off.
      const open = corners(geo, openAt, frame);
      expect(open.z[1]).toBeCloseTo(60.4, 3);
      expect(corners(geo, openAt, bottom).z[1]).toBeCloseTo(50, 3);
    });

    it("closes the corners between its halves: each reaches over the other one at one end", () => {
      const { geo } = boxWith(58);
      const wall = (id: string) => corners(geo, 1, (q) => q === id);
      const [a, aSide, b, bSide] = ["3-p1", "3-p2", "4-p1", "4-p2"].map(wall) as [ReturnType<typeof wall>, ReturnType<typeof wall>, ReturnType<typeof wall>, ReturnType<typeof wall>];
      expect(size(a.x)).toBeCloseTo(179.2, 3);
      expect(size(aSide.y)).toBeCloseTo(101.2, 3); // 99.2 and the 2 mm of the board it meets
      expect(size(bSide.y)).toBeCloseTo(101.2, 3);
      expect(Math.abs(a.y[0] - b.y[0])).toBeCloseTo(99.2, 3); // the walls stand where the drawing has them
      expect(Math.abs(aSide.x[0] - bSide.x[0])).toBeCloseTo(179.2, 3);
    });

    it("carries the lid when it is higher than both", () => {
      const { geo } = boxWith(96);
      expect(corners(geo, 1, frame).z[1]).toBeCloseTo(98.4, 3);
      expect(corners(geo, 1, lid).z[1]).toBeCloseTo(98.8, 3);
    });

    it("is left out when it does not fit the box", () => {
      const other = rigidBox([tray("Bottom box", 184, 104, 50), tray("Top box", 184, 104, 40), half("Left interior frame", 120, 60, 58, 0), half("Right interior frame", 120, 60, 58, 1)])!;
      expect(other.setup.parts!.map((p) => p.seat!.level)).toEqual(["rim", "hidden", "hidden"]);
    });
  });

  it("turns a lid that is drawn the other way round", () => {
    const box = rigidBox([tray("Bottom box", 184, 104, 42), tray("Top box", 110, 190, 44)])!;
    const lid = corners(box.geo, 1, (id) => id.startsWith("2-"));
    expect(size(lid.x)).toBeGreaterThan(size(lid.y));
  });

  it("rests a lid of the same size on the rim", () => {
    const box = rigidBox([tray("Bottom box", 100, 100, 50), tray("Top box", 100, 100, 30)])!;
    expect(corners(box.geo, 1).z[1]).toBeCloseTo(80.4, 3);
  });

  it("closes a cover around its tray: spine, top, flap", () => {
    const box = rigidBox([tray("Interior box", 184, 104, 42), cover(190, [43, 109, 47, 109])])!;
    const all = corners(box.geo, 1);
    expect([size(all.x), size(all.z)].map((v) => Math.round(v))).toEqual([190, 47]);
    const inTray = corners(box.geo, 1, (id) => id.startsWith("1-"));
    expect(inTray.z[0]).toBeCloseTo(2.4, 3); // on the floor of the cover, one board up
    expect(inTray.z[1]).toBeLessThan(47);
    expect(inTray.y[0]).toBeGreaterThan(all.y[0]);
    expect(inTray.y[1]).toBeLessThan(all.y[1]);
  });

  it("finds the spine of a cube, where all the panels are as high", () => {
    const box = rigidBox([tray("Interior box", 180, 180, 180), cover(186, [88, 185.5, 185.5, 185.5, 88])])!;
    const all = corners(box.geo, 1);
    expect([size(all.x), size(all.z)]).toEqual([expect.closeTo(186, 3), expect.closeTo(185.5, 3)]);
    expect(corners(box.geo, 1, (id) => id.startsWith("1-")).z[1]).toBeLessThan(185.5);
  });

  it("only folds the boards where they lie when the cover is too low for the tray", () => {
    const box = rigidBox([tray("Interior box", 184, 104, 60), cover(190, [43, 109, 47, 109])])!;
    expect(box.by).toBe("loose");
    expect(box.openAt).toBe(0);
    expect(rigidStops(box).map((s) => s.label)).toEqual(["Flat", "Closed"]);
  });

  it("is open with the tray in place and the cover still flat", () => {
    const box = rigidBox([tray("Interior box", 184, 104, 42), cover(190, [43, 109, 47, 109])])!;
    expect(box.openAt).toBeCloseTo(0.4);
    expect(size(corners(box.geo, box.openAt, (id) => id.startsWith("2-")).z)).toBeCloseTo(0, 3);
    expect(corners(box.geo, box.openAt, (id) => id.startsWith("1-")).z[0]).toBeCloseTo(2.4, 3);
    expect(size(corners(box.geo, 0).z)).toBeCloseTo(0, 6); // everything lies flat at the start
  });

  it("turns the wall with the magnets to the flap", () => {
    const magnets = [rect(60, 20, 8, 8), rect(200, 20, 8, 8)]; // in the upper wall of the drawing, the flap closes at the lower side
    const { geo } = rigidBox([tray("Interior box", 184, 104, 42, magnets), cover(190, [43, 109, 47, 109])])!;
    const front = corners(geo, 1, (id) => id === geo.foldTree.frontId);
    const inTray = corners(geo, 1, (id) => id.startsWith("1-"));
    expect(size(front.y)).toBeCloseTo(0, 3);
    expect(front.y[0]).toBeCloseTo(inTray.y[1], 3);
    expect(corners(geo, 1, (id) => id.startsWith("2-")).y[1]).toBeGreaterThan(front.y[0]);
    expect(geo.foldTree.parts![0]!.rest!.turn).toEqual({ z: 180 });
  });

  it("knows where the papers lie and what is left out", () => {
    const board = tray("Bottom box", 184, 104, 42);
    const lid = tray("Top box", 190, 110, 44);
    const paper = piece("outside", "Bottom box", 268, 188, [rect(0, 0, 268, 188)], board.crease as Lines);
    const strip = piece("board", "Interior frame", 400, 50, [rect(0, 0, 400, 50)]);
    const box = rigidBox([board, paper, lid, strip])!;
    expect(box.left).toEqual([3]);
    expect(box.prints).toHaveLength(1);
    expect(box.prints[0]).toMatchObject({ side: "outside", x: paper.x, mirror: null });
    expect(box.prints[0]!.toX).toBeCloseTo(box.prints[0]!.board.x0, 1);
    expect(box.panelOf.get(1)).toBe(box.panelOf.get(0));
  });

  it("lays one picture over the outside papers as they lie on the boards", () => {
    const board = tray("Bottom box", 184, 104, 42);
    const paper = piece("outside", "Bottom box", 298, 218, [rect(0, 0, 298, 218)], [line(57, 0, 57, 218), line(241, 0, 241, 218), line(15, 0, 15, 218), line(283, 0, 283, 218), line(0, 57, 298, 57), line(0, 161, 298, 161), line(0, 15, 298, 15), line(0, 203, 298, 203)]);
    const inside = piece("inside", "Bottom box", 180, 100, [rect(0, 0, 180, 100)]);
    const box = rigidBox([board, paper, inside])!;
    expect(box.prints.map((p) => p.side).sort()).toEqual(["inside", "outside"]);
    const only = outsideOnly(box);
    expect(only.prints).toHaveLength(1);
    const [p] = only.prints;
    expect([p!.x, p!.y]).toEqual([p!.toX, p!.toY]);
    const { min, max } = only.geo.bleedBounds;
    expect([max.x - min.x, max.y - min.y]).toEqual([298, 218]); // the paper, wider than its board
    expect(min.x).toBeLessThan(box.geo.cutBounds.min.x);
    expect(only.geo.cutBounds).toEqual(box.geo.cutBounds);
    const bare = rigidBox([board])!;
    const boards = outsideOnly(bare); // no paper: the picture goes on the board, panel by panel
    expect(boards.prints).toHaveLength(bare.geo.foldTree.panels.length);
    expect(boards.geo.bleedBounds).toEqual(bare.geo.cutBounds);
  });

  it("lays a part where the admin moved it while the box is open, with its paper, and closes as before", () => {
    const paper = piece("outside", "Top box", 298, 218, [rect(0, 0, 298, 218)], [line(57, 0, 57, 218), line(241, 0, 241, 218), line(15, 0, 15, 218), line(283, 0, 283, 218), line(0, 57, 298, 57), line(0, 161, 298, 161), line(0, 15, 298, 15), line(0, 203, 298, 203)]);
    const pieces = [tray("Bottom box", 178, 98, 40), tray("Top box", 184, 104, 42), paper];
    const box = rigidBox(pieces)!;
    const setup = movePiece(movePiece(box.setup, 1, { x: -40, y: 500 }), 0, { x: 7, y: 0 });
    const now = rigidBox(pieces, 2, { setup })!;
    expect(now.by).toBe("admin");
    const is = (n: string) => (id: string) => id.startsWith(n);
    const [base, lid] = ["1-", "2-"].map((n) => [corners(box.geo, 0, is(n)), corners(now.geo, 0, is(n))] as const) as [readonly [ReturnType<typeof corners>, ReturnType<typeof corners>], readonly [ReturnType<typeof corners>, ReturnType<typeof corners>]];
    expect([base[1].x[0] - base[0].x[0], base[1].y[0] - base[0].y[0]].map(Math.round)).toEqual([7, 0]);
    expect([lid[1].x[0] - lid[0].x[0], lid[1].y[0] - lid[0].y[0]].map(Math.round)).toEqual([-40, 500]);
    // The setup that comes out lies where the drawing has it.
    pieceBoxes(now.setup).forEach((b, i) => { const s = pieceBoxes(setup)[i]!; for (const k of ["x0", "x1", "y0", "y1"] as const) expect(b[k]).toBeCloseTo(s[k], 3); });
    const [before, after] = [box.prints[0]!, now.prints[0]!];
    expect([after.toX - before.toX, after.toY - before.toY, after.board.x0 - before.board.x0, after.x - before.x]).toEqual([expect.closeTo(-40, 3), expect.closeTo(500, 3), expect.closeTo(-40, 3), 0]);
    expect([before.alone, after.alone]).toEqual([undefined, true]);
    const [was, is1] = [corners(box.geo, 1), corners(now.geo, 1)];
    for (const k of ["x", "y", "z"] as const) expect(size(is1[k])).toBeCloseTo(size(was[k]), 3);
  });

  it("folds the boards of a box it does not know where the sheet has them", () => {
    expect(rigidBox([])).toBeNull();
    expect(rigidBox([piece("outside", "Bottom box", 268, 188, [rect(0, 0, 268, 188)])])).toBeNull(); // paper only
    const box = rigidBox([tray("Bottom box", 184, 104, 42), tray("Top box", 60, 60, 44)])!; // too small for a lid
    expect(box.by).toBe("loose");
    expect(box.setup.parts!.map((p) => p.seat!.level)).toEqual(["stay"]);
    for (const at of [0, 1]) {
      const [a, b] = ["1-", "2-"].map((n) => corners(box.geo, at, (id) => id.startsWith(n))) as [ReturnType<typeof corners>, ReturnType<typeof corners>];
      expect((["x", "y"] as const).some((k) => a[k][1] < b[k][0] || b[k][1] < a[k][0])).toBe(true); // next to each other
    }
    expect(size(corners(box.geo, 1, (id) => id.startsWith("2-")).z)).toBeCloseTo(44, 3);
  });
});

describe("the kinds of boxes", () => {
  /** A sleeve: four walls in a row, folded to a tube. */
  const sleeve = (group: string, w: number, sizes: number[]) => ({ ...cover(w, sizes), group, name: `Hard board of ${group}` });
  const middle = ([a, b]: readonly [number, number]) => (a + b) / 2;

  it("slides a tray into a sleeve", () => {
    const box = rigidBox([tray("Interior box", 184, 104, 42), sleeve("Exterior box", 188, [109, 46, 109, 46])])!;
    expect(box.by).toBe("system");
    const [inner, outer] = ["1-", "2-"].map((n) => corners(box.geo, 1, (id) => id.startsWith(n))) as [ReturnType<typeof corners>, ReturnType<typeof corners>];
    expect(size(outer.z)).toBeCloseTo(46, 0);
    for (const k of ["y", "z"] as const) {
      expect(inner[k][0]).toBeGreaterThan(outer[k][0]);
      expect(inner[k][1]).toBeLessThan(outer[k][1]);
    }
    // Pulled out while it is open.
    expect(box.openAt).toBeGreaterThan(0);
    const before = corners(box.geo, box.openAt - 0.01, (id) => id.startsWith("1-"));
    expect(Math.hypot(middle(before.x) - middle(inner.x), middle(before.y) - middle(inner.y))).toBeGreaterThan(0);
  });

  it("keeps the numbers of the panels and the kind of box at another size", () => {
    const pieces = [tray("Interior box", 184, 104, 42), cover(190, [43, 109, 47, 109])];
    const drawn = { box: drawnBox(pieces), move: (_: number, pts: readonly number[]) => pts.map((v) => v * 1.5) };
    const next = [tray("Interior box", 276, 156, 63), cover(285, [64.5, 163.5, 70.5, 163.5])];
    const [small, big] = [rigidBox(pieces)!, rigidBox(next, 3, { drawn })!];
    expect(big.setup.panels.map((p) => p.id)).toEqual(small.setup.panels.map((p) => p.id));
    expect(big.setup.parts).toEqual(small.setup.parts);
    expect(size(corners(big.geo, 1).x)).toBeCloseTo(285, 3);
  });
});

describe("the 3D an admin set up", () => {
  const pieces = [tray("Bottom box", 184, 104, 42), tray("Top box", 190, 110, 44)];
  const auto = rigidBox(pieces)!;
  const lidOf = (box: NonNullable<ReturnType<typeof rigidBox>>, at = 1) => corners(box.geo, at, (id) => id.startsWith("2-"));

  it("is used when it is for these boards", () => {
    expect(auto.by).toBe("system");
    const lid = auto.setup.parts![0]!.rootId;
    const box = rigidBox(pieces, 2, { setup: setSeat(auto.setup, lid, { x: "after", pose: "up" }) })!;
    expect(box.by).toBe("admin");
    expect(lidOf(box).x[0]).toBeGreaterThan(corners(box.geo, 1, (id) => id.startsWith("1-")).x[1] - 45); // next to the floor, not over it
  });

  it("folds in the order and to the angle the admin chose", () => {
    const lid = auto.setup.parts![0]!.rootId;
    const last = auto.setup.hinges.find((h) => h.childId.startsWith("1-"))!;
    const steps = assemblySteps(auto.setup).length;
    const next = updateHinge(placeItem(auto.setup, last.id, steps + 0.5), last.id, { angleDeg: 45 });
    const box = rigidBox(pieces, 2, { setup: next })!;
    expect(box.by).toBe("admin");
    expect(box.geo.foldTree.hinges.find((h) => h.id === last.id)).toMatchObject({ foldOrder: steps + 1, foldAngleDeg: 45 });
    // It bends last: until then its panel is flat.
    const before = corners(box.geo, steps / (steps + 1), (id) => id === last.childId);
    expect(size(before.z)).toBeCloseTo(0, 3);
    expect(size(corners(box.geo, 1, (id) => id === last.childId).z)).toBeGreaterThan(20);
    expect(lid).toBeDefined();
  });

  it("leaves out a part that is hidden", () => {
    const box = rigidBox(pieces, 2, { setup: setLevel(auto.setup, auto.setup.parts![0]!.rootId, "hidden") })!;
    expect(box.geo.foldTree.panels.every((p) => p.id.startsWith("1-"))).toBe(true);
    expect(box.left).toEqual([1]);
    expect(box.setup.panels).toHaveLength(10); // still in the setup, so it can come back
  });

  it("is left alone when the boards are others", () => {
    const other = rigidBox([tray("Interior box", 184, 104, 42), cover(190, [43, 109, 47, 109])], 2, { setup: auto.setup })!;
    expect(other.by).toBe("system");
    expect(other.setup.panels).toHaveLength(9);
  });

  it("fits the box at another size", () => {
    const bigger = [tray("Bottom box", 284, 204, 62), tray("Top box", 290, 210, 64)];
    const box = rigidBox(bigger, 2, { setup: setSeat(auto.setup, auto.setup.parts![0]!.rootId, { shift: { z: 10 } }) })!;
    expect(box.by).toBe("admin");
    expect(lidOf(box).z[1]).toBeCloseTo(64.4 + 10, 3);
  });
});
