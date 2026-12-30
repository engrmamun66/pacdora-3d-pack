import { describe, expect, it } from "vitest";
import { foldTree, transformPoint, type DielineGeometry } from "@packaging/dieline-engine";
import type { PieceDrawing, PieceKind } from "@packaging/svg-import";
import { closeBridges, rigidBox } from "./rigid-box";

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

  it("has no 3D when the cover is too low for the tray", () => {
    expect(rigidBox([tray("Interior box", 184, 104, 60), cover(190, [43, 109, 47, 109])])).toBeNull();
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

  it("has no 3D for boxes it does not know", () => {
    expect(rigidBox([])).toBeNull();
    expect(rigidBox([tray("Interior box", 184, 104, 42)])).toBeNull();
    expect(rigidBox([tray("Bottom box", 184, 104, 42), tray("Top box", 60, 60, 44)])).toBeNull(); // too small for a lid
  });
});
