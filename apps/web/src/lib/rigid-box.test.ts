import { describe, expect, it } from "vitest";
import { foldTree, insideOutline, movePiece, pieceBoxes, transformPoint, type DielineGeometry, type Panel } from "@packaging/dieline-engine";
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

const corners = (geo: DielineGeometry, progress: number, only?: (id: string) => boolean, outline: (p: Panel) => Panel["polygon"] = (p) => p.polygon) => {
  const world = foldTree(geo.foldTree, { progress });
  const pts = geo.foldTree.panels.filter((p) => !only || only(p.id)).flatMap((p) => outline(p).map((v) => transformPoint(world.get(p.id)!, { x: v.x, y: v.y, z: 0 })));
  const range = (k: "x" | "y" | "z") => [Math.min(...pts.map((p) => p[k])), Math.max(...pts.map((p) => p[k]))] as const;
  return { x: range("x"), y: range("y"), z: range("z") };
};
/** Only the inside faces: they end where the boards of the next walls begin. */
const inside = (geo: DielineGeometry, progress: number, only?: (id: string) => boolean) => corners(geo, progress, only, insideOutline);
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
      expect(around.z[0]).toBeCloseTo(0.4, 3); // on its edges: nothing of it lies under them
      expect(around.z[1]).toBeCloseTo(58.4, 3);
      expect(top.z[1]).toBeCloseTo(88.4, 3); // on the rim: 50 + 40, and its board above it
      // The boards are 2 mm thick to the outside, so there are 0.4 mm left to the walls of the box.
      expect(around.x[0] - floor.x[0]).toBeCloseTo(2.4, 3);
      expect(floor.x[1] - around.x[1]).toBeCloseTo(2.4, 3);
      // It is in the box while the lid is still off.
      const open = corners(geo, openAt, frame);
      expect(open.z[1]).toBeCloseTo(58.4, 3);
      expect(corners(geo, openAt, bottom).z[1]).toBeCloseTo(48, 3); // 50 with the board under its floor
    });

    it("closes the corners between its halves: cut at a slant, no wall is longer than drawn", () => {
      const { geo } = boxWith(58);
      const wall = (id: string) => corners(geo, 1, (q) => q === id);
      const [a, aSide, b, bSide] = ["3-p1", "3-p2", "4-p1", "4-p2"].map(wall) as [ReturnType<typeof wall>, ReturnType<typeof wall>, ReturnType<typeof wall>, ReturnType<typeof wall>];
      expect(size(a.x)).toBeCloseTo(179.2, 3);
      expect(size(aSide.y)).toBeCloseTo(99.2, 3);
      expect(size(bSide.y)).toBeCloseTo(99.2, 3);
      for (const id of ["3-p1", "4-p1"]) expect(size(inside(geo, 1, (q) => q === id).x)).toBeCloseTo(175.2, 3); // 2 mm of each wall it meets
      expect(Math.abs(a.y[0] - b.y[0])).toBeCloseTo(95.2, 3); // the drawing has the outside, one board further out on both sides
      expect(Math.abs(aSide.x[0] - bSide.x[0])).toBeCloseTo(175.2, 3);
    });

    it("carries the lid when it is higher than both", () => {
      const { geo } = boxWith(96);
      expect(corners(geo, 1, frame).z[1]).toBeCloseTo(96.4, 3);
      expect(corners(geo, 1, lid).z[1]).toBeCloseTo(96.8, 3);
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
    expect(corners(box.geo, 1).z[1]).toBeCloseTo(78.4, 3); // 50 + 30, measured outside; the board is above its inside face
  });

  it("closes a cover around its tray: spine, top, flap", () => {
    const box = rigidBox([tray("Interior box", 184, 104, 42), cover(190, [43, 109, 47, 109])])!;
    const all = corners(box.geo, 1);
    expect([size(all.x), size(all.z)].map((v) => Math.round(v))).toEqual([190, 47]);
    const inTray = inside(box.geo, 1, (id) => id.startsWith("1-"));
    expect(inTray.z[0]).toBeCloseTo(2.4, 3); // on the floor of the cover, one board up
    expect(inTray.z[1]).toBeLessThan(47);
    expect(inTray.y[0]).toBeGreaterThan(all.y[0]);
    expect(inTray.y[1]).toBeLessThan(all.y[1]);
  });

  describe("drawn from outside or from inside", () => {
    const board = tray("Bottom box", 184, 104, 42);
    /** The outside paper of it: `off` = how much further out its folds are. */
    const paper = (off: number) => {
      const [l, r, t, b] = [57 - off, 241 + off, 57 - off, 161 + off];
      return piece("outside", "Bottom box", 298, 218, [rect(0, 0, 298, 218)], [line(l, 0, l, 218), line(r, 0, r, 218), line(15, 0, 15, 218), line(283, 0, 283, 218), line(0, t, 298, t), line(0, b, 298, b), line(0, 15, 298, 15), line(0, 203, 298, 203)]);
    };
    const made = (...more: PieceDrawing[]) => rigidBox([board, ...more])!.geo;
    /** The room inside: between the inside faces of two walls that stand across each other. */
    const room = (geo: DielineGeometry) => {
      const floor = geo.foldTree.rootId;
      const walls = geo.foldTree.panels.filter((p) => p.id !== floor).map((p) => inside(geo, 1, (id) => id === p.id));
      return (["x", "y"] as const).map((k) => { const at = walls.filter((w) => size(w[k]) < 0.01).map((w) => w[k][0]); return Math.round((Math.max(...at) - Math.min(...at)) * 100) / 100; });
    };

    it("has the outside when the paper bends on the folds of the board, and when no paper tells", () => {
      for (const geo of [made(paper(0)), made()]) {
        expect(geo.foldTree.hinges.map((h) => h.depth)).toEqual([2, 2, 2, 2]);
        expect(room(geo)).toEqual([180, 100]);
      }
    });

    it("has the inside when the paper bends one board further out", () => {
      const geo = made(paper(2.1));
      expect(geo.foldTree.hinges.every((h) => h.depth === undefined)).toBe(true);
      expect(geo.foldTree.panels.every((p) => p.inset === undefined)).toBe(true);
      expect(room(geo)).toEqual([184, 104]);
    });

    it("fits a box of the same outside size into the opening it has", () => {
      const geo = rigidBox([tray("Interior box", 184, 104, 42), cover(190, [43, 110, 48, 110])])!.geo;
      const is = (n: string) => (id: string) => id.startsWith(n);
      expect(size(corners(geo, 1, is("2-")).z)).toBeCloseTo(48, 3);
      const opening = inside(geo, 1, is("2-")).z;
      expect(size(opening)).toBeCloseTo(44, 3);
      // The tray of 42 stands on 0.4, so 1.6 is left above its rim.
      expect(opening[1] - corners(geo, 1, is("1-")).z[1]).toBeCloseTo(1.6, 3);
    });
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
    expect(inside(box.geo, box.openAt, (id) => id.startsWith("1-")).z[0]).toBeCloseTo(2.4, 3);
    expect(size(corners(box.geo, 0).z)).toBeCloseTo(0, 6); // everything lies flat at the start
  });

  it("turns the wall with the magnets to the flap", () => {
    const magnets = [rect(60, 20, 8, 8), rect(200, 20, 8, 8)]; // in the upper wall of the drawing, the flap closes at the lower side
    const { geo } = rigidBox([tray("Interior box", 184, 104, 42, magnets), cover(190, [43, 109, 47, 109])])!;
    const front = corners(geo, 1, (id) => id === geo.foldTree.frontId);
    const inTray = inside(geo, 1, (id) => id.startsWith("1-"));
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
    const [cut, all] = [bare.geo.cutBounds, boards.geo.bleedBounds]; // and a little over its edges
    expect([cut.min.x - all.min.x, cut.min.y - all.min.y, all.max.x - cut.max.x, all.max.y - cut.max.y]).toEqual([1, 1, 1, 1].map((v) => expect.closeTo(v, 6)));
  });

  describe("a paper that joins the box to its lid", () => {
    /** The paper of a tray, which ends short (30 mm) on the wall at the bottom of the drawing. */
    const short = (group: string, z: number) => {
      const [x1, x2, y1, y2] = [15 + z, 199 + z, 15 + z, 119 + z];
      return piece("outside", group, x2 + z + 15, y2 + 30, [rect(0, 0, x2 + z + 15, y2 + 30)], [line(x1, 0, x1, y2 + 30), line(x2, 0, x2, y2 + 30), line(15, 0, 15, y2 + 30), line(x2 + z, 0, x2 + z, y2 + 30), line(0, y1, x2 + z + 15, y1), line(0, y2, x2 + z + 15, y2), line(0, 15, x2 + z + 15, 15)]);
    };
    const joining = (w = 183.6) => piece("outside", "Interior frame", w, 91.4, [rect(0, 0, w, 91.4)], [line(0, 39.7, w, 39.7)]);
    const make = (paper: PieceDrawing) => [tray("Bottom box", 184, 104, 52), short("Bottom box", 52), tray("Top box", 184, 104, 40), short("Top box", 40), paper];

    it("lies with its upper half on the lid and with the other one, upside down, on the box", () => {
      const paper = joining();
      const box = rigidBox(make(paper))!;
      const [lid, base, ...more] = box.prints.filter((p) => p.joins);
      expect(more).toEqual([]);
      expect([lid!.joins, base!.joins]).toEqual(["upright", "turned"]);
      // Each half is as big as the wall it covers, and both begin at the fold; 1 mm goes over the cut edges, none onto the floor.
      expect([lid!.w, lid!.h, lid!.y + lid!.h]).toEqual([186, 41, 40.7].map((v) => expect.closeTo(v, 1)));
      expect([base!.w, base!.h, base!.y]).toEqual([186, 53, 38.7].map((v) => expect.closeTo(v, 1)));
      for (const p of [lid!, base!]) expect([p.toX - p.board.x0, p.toY - p.board.y0]).toEqual([expect.closeTo(-1, 6), expect.closeTo(0, 6)]);
      expect(lid!.x + lid!.w / 2).toBeCloseTo(paper.x + paper.w / 2, 3);
      expect(box.geo.foldTree.panels.find((p) => p.id === box.panelOf.get(4))!.label).toBe("Top box");
      expect(box.left).toEqual([]);
    });

    it("stays on its walls when the admin moved the lid", () => {
      const pieces = make(joining());
      const plain = rigidBox(pieces)!;
      const now = rigidBox(pieces, 2, { setup: movePiece(plain.setup, 1, { x: 30, y: 400 }) })!;
      const [before, after] = [plain, now].map((b) => b.prints.filter((p) => p.joins)) as [typeof now.prints, typeof now.prints];
      expect(after.map((p) => p.joins)).toEqual(["upright", "turned"]);
      expect([after[0]!.toX - before[0]!.toX, after[0]!.toY - before[0]!.toY]).toEqual([expect.closeTo(30, 3), expect.closeTo(400, 3)]);
    });

    it("is left alone when it is not as big as the walls", () => {
      const box = rigidBox(make(joining(150)))!;
      expect(box.prints.some((p) => p.joins)).toBe(false);
      expect(box.left).toEqual([4]);
    });

    it("leaves no part of a wall without the one picture of the product images", () => {
      const only = outsideOnly(rigidBox(make(joining()))!);
      expect(only.prints.some((p) => p.joins)).toBe(false); // one picture over everything, not the halves of a design
      for (const { polygon } of only.geo.foldTree.panels) {
        const [xs, ys] = [polygon.map((v) => v.x), polygon.map((v) => v.y)];
        expect(only.prints.some((p) => p.x <= Math.min(...xs) + 0.05 && p.x + p.w >= Math.max(...xs) - 0.05 && p.y <= Math.min(...ys) + 0.05 && p.y + p.h >= Math.max(...ys) - 0.05)).toBe(true);
      }
    });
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
