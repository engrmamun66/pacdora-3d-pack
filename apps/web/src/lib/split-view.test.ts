import { describe, expect, it } from "vitest";
import { importSvg, sheetPieces, stackPieces, suggestRoles, findPieces, toFlatDieline } from "@packaging/svg-import";
import { buildStoredGeometry } from "./template-geometry";
import { layoutStacks, sheetDrawings, surfacePath } from "./split-view";

const rect = (x: number, y: number, w: number, h: number) => `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
const cut = (d: string) => `<path d="${d}" stroke="#ff0000" fill="none"/>`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">
<g data-name="Hard board of box">${cut(rect(0, 0, 200, 100))}${cut(rect(90, 40, 10, 10))}</g>
<g data-name="Outside - Wrapping paper of box">${cut(rect(220, 0, 230, 130))}<path d="M235 0V130M435 0V130M220 15H450M220 115H450" stroke="#0000ff" stroke-dasharray="2 1" fill="none"/></g>
<g data-name="Ribbon">${cut(rect(0, 160, 300, 12))}</g></svg>`;
const d = importSvg(svg, { unit: "mm", scale: 1, pxPerInch: 96 });
const roles = suggestRoles(d.styles);
const pieces = findPieces(d, roles);
const flat = toFlatDieline(d, roles);
const input = { options: { unit: "mm", scale: 1, pxPerInch: 96 }, excluded: [], roles, referenceStyles: [] };

describe("split templates", () => {
  it("are stored with their pieces and never fold", () => {
    const built = buildStoredGeometry(d, { ...input, pieces, fold: { rootId: "x" } });
    expect(built.ok && built.geometry.pieces?.map((p) => p.kind)).toEqual(["board", "outside", "other"]);
    expect(built.ok && built.geometry.fold).toBeNull();
    const plain = buildStoredGeometry(d, { ...input, pieces: null });
    expect(plain.ok && "pieces" in plain.geometry).toBe(false);
    expect(buildStoredGeometry(d, { ...input, pieces: pieces.slice(0, 2) }).ok).toBe(false);
  });

  it("keep the size of their pieces, and scale with the sheet", () => {
    const sheet = sheetPieces(d, roles, pieces)!;
    expect(sheetDrawings(flat, sheet, 450).map((p) => [p.x, p.y, p.w, p.h].map(Math.round))).toEqual([[0, 0, 200, 100], [220, 0, 230, 130], [0, 160, 300, 12]]);
    expect(sheetDrawings(flat, sheet, 900).map((p) => [p.w, p.h].map(Math.round))).toEqual([[400, 200], [460, 260], [600, 24]]);
  });

  it("are laid out side by side, apart or merged", () => {
    const { cells, width, height } = layoutStacks(stackPieces(sheetDrawings(flat, sheetPieces(d, roles, pieces)!, 450)));
    expect(cells.map((c) => c.stack.pieces.length)).toEqual([2, 1]);
    const boxes = cells.map((c) => ({ x0: c.x, y0: c.y, x1: c.x + c.box.w, y1: c.y + c.box.h }));
    for (const b of boxes) expect(b.x0 >= 0 && b.y0 > 0 && b.x1 <= width && b.y1 <= height).toBe(true);
    const [a, b] = boxes as [(typeof boxes)[0], (typeof boxes)[0]];
    expect(a.x1 <= b.x0 || a.y1 <= b.y0).toBe(true);
    // The pulled out paper stays inside the room of its stack.
    expect(cells[0]!.box.w).toBeGreaterThan(230);
    expect(cells[1]!.step).toEqual({ x: 0, y: 0 });
  });

  it("fill the whole rectangle when the outline is only loose lines", () => {
    const [p] = sheetDrawings(flat, sheetPieces(d, roles, pieces)!, 450);
    expect(surfacePath(p!).match(/M/g)).toHaveLength(2);
    expect(surfacePath({ ...p!, cut: p!.cut.slice(1) })).toBe("M0 0H200V100H0Z");
  });
});
