import { describe, expect, it } from "vitest";
import { ParamValidationError, type DielineGeometry } from "@packaging/dieline-engine";
import type { FlatDielineData, PieceKind, SheetPiece } from "@packaging/svg-import";
import { rigidBoxOf } from "./rigid-box";
import { importedGenerator, splitPlanOf, splitSheet, splitSizes } from "./split-sheet";

/** A lid (190 x 110, walls 44) on a base (184 x 104, walls 42), drawn for 2 mm board. */
function lidBox() {
  const flat: FlatDielineData = { cut: [], crease: [], bleed: [], guide: [] };
  const pieces: SheetPiece[] = [];
  const tray = (kind: PieceKind, group: string, x: number, w: number, h: number, z: number) => {
    const [W, H] = [w + 2 * z, h + 2 * z];
    const line = (...pts: number[]) => ({ closed: false, pts: pts.map((v, i) => (i % 2 ? v : v + x)) });
    flat.cut.push({ closed: true, pts: [x, 0, x + W, 0, x + W, H, x, H] });
    for (const a of [z, H - z]) for (const [from, to] of [[0, z], [W - z, W]] as const) flat.cut.push(line(from, a, to, a));
    for (const a of [z, W - z]) for (const [from, to] of [[0, z], [H - z, H]] as const) flat.cut.push(line(a, from, a, to));
    for (const a of [z, H - z]) flat.crease.push(line(z, a, W - z, a));
    for (const a of [z, W - z]) flat.crease.push(line(a, z, a, H - z));
    pieces.push({ name: `Hard board of ${group}`, kind, group, area: { x, y: 0, w: W, h: H } });
  };
  tray("board", "Bottom box", 0, 184, 104, 42);
  tray("board", "Top box", 300, 190, 110, 44);
  return { templateId: "t", flat, pieces };
}
const src = lidBox();
const gen = importedGenerator(src);
const params = (geo: DielineGeometry) => geo.params as Record<string, unknown>;
const problems = (input: unknown) => {
  try {
    gen.generate(input);
    return [];
  } catch (e) {
    return e instanceof ParamValidationError ? e.issues.map((i) => `${i.path} ${i.message}`) : [String(e)];
  }
};

describe("importedGenerator of a split template", () => {
  it("offers length, width, height, size mode and board", () => {
    expect(gen.params.map((p) => p.key)).toEqual(["boxLength", "boxWidth", "boxHeight", "sizeMode", "board", "bleed"]);
    expect(gen.schemaKeys).toEqual(gen.params.map((p) => p.key));
  });

  it("starts with the file as it is, also for projects that were saved before sizes could change", () => {
    for (const saved of [{}, { width: 700, thickness: 0.5, bleed: 3 }]) {
      const geo = gen.generate(saved);
      expect(params(geo)).toMatchObject({ boxLength: 184, boxWidth: 104, boxHeight: 42, board: 2, sizeMode: "manufacture" });
      expect(splitSheet(src, params(geo)).flat).toBe(src.flat);
    }
  });

  it("measures the size as the size mode says", () => {
    // Walls on the fold lines: outside = fold to fold, inside = one board less on every side.
    expect(splitSizes(src, params(gen.generate({ boxLength: 200, board: 3 })))).toEqual({ manufacture: [200, 104, 42], inner: [194, 98, 39], outer: [200, 104, 42] });
    expect(splitSizes(src, params(gen.generate({ boxLength: 200, board: 3, sizeMode: "inner" })))).toMatchObject({ inner: [200, 100, 40], manufacture: [206, 106, 43] });
    expect(params(gen.generate({ sizeMode: "inner" }))).toMatchObject({ boxLength: 180, boxWidth: 100, boxHeight: 40 });
    expect(splitSheet(src, { sizeMode: "inner" }).flat).toBe(src.flat); // another way to say the same box
  });

  it("says what does not fit", () => {
    expect(problems({ boxLength: 5 })).toEqual(["boxLength must be between 30 and 1000 mm"]);
    expect(problems({ board: 9 })).toEqual(["board must be between 0.5 and 4 mm"]);
    expect(problems({ board: 90, boxLength: 5, sizeMode: "inner" })).toEqual(["board must be between 0.5 and 4 mm", "boxLength must be between 22 and 1000 mm"]);
    expect(problems({ sizeMode: "x" })).toEqual(["sizeMode must be manufacture, inner, outer"]);
    expect(problems({ boxWidth: "wide" })).toEqual(["boxWidth must be a number"]);
  });

  it("puts the 3D box together in the new size and board", () => {
    const geo = gen.generate({ boxLength: 250, board: 4 });
    const box = rigidBoxOf(src, geo)!;
    expect(box.thickness).toBe(4);
    const wide = (i: number) => { const xs = box.geo.foldTree.panels.filter((p) => p.id.startsWith(`${i}-`)).flatMap((p) => p.polygon.map((v) => v.x)); return Math.max(...xs) - Math.min(...xs); };
    expect(wide(1)).toBeCloseTo(250 + 2 * 42, 1);
    expect(wide(2)).toBeCloseTo(250 + 6 + 4 + 2 * 46, 1); // two boards of 2 mm more, its walls one
  });
});

describe("importedGenerator of an ordinary template", () => {
  it("is the usual one", () => {
    const plain = { ...src, pieces: null };
    expect(splitPlanOf(plain)).toBeNull();
    expect(importedGenerator(plain).params.map((p) => p.key)).toEqual(["width", "thickness", "bleed"]);
  });
});
