import { describe, expect, it } from "vitest";
import { canMovePieces, createImportedGenerator, foldTree, hasPieceMoves, importedDefaults, movePiece, pieceBoxes, placePieces, scaleImportedPaths, transformPoint, unmovePieces, validateFoldSetup, type FlatDieline, type FlatPath, type FoldSetup } from "../src";

const rect = (x: number, y: number, w: number, h: number): FlatPath => ({ closed: true, pts: [x, y, x + w, y, x + w, y + h, x, y + h] });
const panel = (id: string, x: number, y: number, w: number, h: number) => ({ id, label: id, role: "body" as const, printable: true, polygon: rect(x, y, w, h).pts });

/** A main body of two panels, 100 wide, and 20 mm to its right a lid of two panels. */
const flat: FlatDieline = {
  cut: [rect(0, 0, 100, 80), rect(120, 10, 60, 50), rect(130, 15, 5, 5)],
  crease: [{ closed: false, pts: [0, 50, 100, 50] }, { closed: false, pts: [120, 40, 180, 40] }],
  bleed: [rect(-3, -3, 106, 86), rect(117, 7, 66, 56)],
  guide: [rect(-10, -10, 200, 100)],
  reference: [{ closed: false, pts: [110, 8, 190, 8] }],
};
const fold: FoldSetup = {
  rootId: "a",
  panels: [panel("a", 0, 0, 100, 50), panel("a1", 0, 50, 100, 30), panel("b", 120, 10, 60, 30), panel("b1", 120, 40, 60, 20)],
  hinges: [
    { id: "h1", parentId: "a", childId: "a1", line: [0, 50, 100, 50], angleDeg: 90, order: 1 },
    { id: "h2", parentId: "b", childId: "b1", line: [120, 40, 180, 40], angleDeg: 90, order: 1 },
  ],
  parts: [{ rootId: "b", placement: { mode: "inside" } }],
};
const box = (s: FoldSetup, i: number) => Object.values(pieceBoxes(s)[i]!);

describe("moving a whole piece on the sheet", () => {
  it("takes the panels, fold lines and every line of the piece along, and nothing else", () => {
    const next = movePiece(fold, 1, { x: 30, y: -40 });
    expect(next.parts![0]!.at).toEqual({ x: 30, y: -40 });
    expect(box(next, 0)).toEqual(box(fold, 0));
    expect(pieceBoxes(next)[1]).toEqual({ x0: 150, x1: 210, y0: -30, y1: 20 });
    expect(next.hinges[1]!.line).toEqual([150, 0, 210, 0]);
    expect(validateFoldSetup(next)).toEqual([]);
    const placed = placePieces(flat, next);
    expect(placed.cut.map((p) => p.pts.slice(0, 2))).toEqual([[0, 0], [150, -30], [160, -25]]);
    expect(placed.crease.map((p) => p.pts)).toEqual([[0, 50, 100, 50], [150, 0, 210, 0]]);
    expect(placed.bleed.map((p) => p.pts.slice(0, 2))).toEqual([[-3, -3], [147, -33]]);
    expect(placed.guide).toEqual(flat.guide); // around both pieces
    expect(placed.reference![0]!.pts).toEqual([140, -32, 220, -32]);
  });

  it("keeps the size a saved box has, and folds it into the same box", () => {
    const next = movePiece(fold, 1, { x: 90, y: 25 });
    const [before, after] = [fold, next].map((s) => createImportedGenerator("t", flat, s));
    const saved = { width: importedDefaults(flat).width * 1.5 };
    const [was, now] = [before!.generate(saved), after!.generate(saved)];
    const size = (g: typeof was, id: string) => { const xs = g.foldTree.panels.find((p) => p.id === id)!.polygon.map((v) => v.x); return Math.max(...xs) - Math.min(...xs); };
    expect(size(now, "a")).toBeCloseTo(150, 6);
    expect(size(now, "b")).toBeCloseTo(size(was, "b"), 6);
    // The main body does not move on the sheet, the sheet itself is wider.
    expect(now.foldTree.panels[0]!.polygon).toEqual(was.foldTree.panels[0]!.polygon);
    expect(now.cutBounds.max.x - was.cutBounds.max.x).toBeCloseTo(135, 6);
    expect(now.cutLoops[1]!.points[0]).toEqual({ x: 315, y: 52.5 });
    // Folded, the lid is where it was; open, it lies further away.
    const at = (g: typeof was, progress: number) => transformPoint(foldTree(g.foldTree, { progress }).get("b")!, { ...g.foldTree.panels[2]!.polygon[0]!, z: 0 });
    for (const k of ["x", "y", "z"] as const) expect(at(now, 1)[k]).toBeCloseTo(at(was, 1)[k], 6);
    expect(at(now, 0).x - at(was, 0).x).toBeCloseTo(135, 6);
    expect(scaleImportedPaths(flat, saved.width, [flat.cut[1]!], next)[0]!.pts.slice(0, 2)).toEqual([315, 52.5]);
  });

  it("shows clients the width the sheet really has", () => {
    const width = (s: FoldSetup) => createImportedGenerator("t", flat, s).params.find((p) => p.key === "width")!;
    expect(width(fold)).not.toHaveProperty("shownTimes");
    const next = movePiece(fold, 1, { x: 90, y: 25 }); // 180 wide in the file, now 270
    expect(width(next)).toMatchObject({ shownTimes: 1.5 });
    expect(width(next).help).toContain("original 270 mm wide");
    const sheet = createImportedGenerator("t", flat, next).generate({ width: 360 / 1.5 }).cutBounds;
    expect(sheet.max.x - sheet.min.x).toBeCloseTo(360, 6);
  });

  it("moves the main body too, and brings every piece back", () => {
    const both = movePiece(movePiece(fold, 0, { x: -15.5, y: 4 }), 1, { x: 3, y: 0 });
    expect(both.mainAt).toEqual({ x: -15.5, y: 4 });
    expect(hasPieceMoves(both)).toBe(true);
    expect(unmovePieces(both)).toEqual(fold);
    expect(hasPieceMoves(fold)).toBe(false);
    expect(placePieces(flat, fold)).toBe(flat);
  });

  it("refuses pieces on each other, and pieces in one outline", () => {
    expect(validateFoldSetup(movePiece(fold, 1, { x: -60, y: 0 }))[0]).toContain("lie on each other on the sheet");
    expect(validateFoldSetup(movePiece(fold, 1, { x: 6000, y: 0 }))[0]).toContain("too far");
    expect(canMovePieces(flat, fold)).toBe(true);
    expect(canMovePieces(flat, { ...fold, parts: [] })).toBe(false);
    expect(canMovePieces({ ...flat, cut: [rect(0, 0, 180, 80)] }, fold)).toBe(false);
  });

  it("tells the lines apart when one piece lies in the corner of the other", () => {
    // An L of two panels, and a small piece in its corner: its lines are in the box of the L too.
    const l: FlatPath = { closed: true, pts: [0, 0, 100, 0, 100, 20, 20, 20, 20, 100, 0, 100] };
    const nested: FoldSetup = { rootId: "a", panels: [panel("a", 0, 0, 100, 20), panel("a1", 0, 20, 20, 80), panel("b", 40, 40, 30, 30)], hinges: [{ id: "h", parentId: "a", childId: "a1", line: [0, 20, 20, 20], angleDeg: 90, order: 1 }], parts: [{ rootId: "b", placement: { mode: "inside" } }] };
    const placed = placePieces({ cut: [l, rect(40, 40, 30, 30)], crease: [], bleed: [], guide: [] }, movePiece(nested, 1, { x: 200, y: 0 }));
    expect(placed.cut.map((p) => p.pts[0])).toEqual([0, 240]);
  });
});
