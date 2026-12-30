import { describe, expect, it } from "vitest";
import { arrowSizes, findPieces, importSvg, pieceDrawings, planSplit, resizeSplit, sheetPieces, stackPieces, suggestRoles, toFlatDieline, type BoxSize, type SheetPiece } from "../src";

type Pt = [number, number];
const rect = (w: number, h: number) => `M0 0H${w}V${h}H0Z`;
const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
/** One piece whose stretches between the fold lines are given, across and down. */
const piece = (name: string, at: Pt, x: number[], y: number[], extra = "") => {
  const [w, h] = [sum(x), sum(y)];
  const fold = (list: number[], line: (v: number) => string) => list.slice(0, -1).map((_, i) => `<path d="${line(sum(list.slice(0, i + 1)))}" stroke="#0000ff" stroke-dasharray="2 1" fill="none"/>`).join("");
  return `<g data-name="${name}" transform="translate(${at[0]} ${at[1]})"><path d="${rect(w, h)}" stroke="#ff0000" fill="none"/>${fold(x, (v) => `M${v} 0V${h}`)}${fold(y, (v) => `M0 ${v}H${w}`)}${extra}</g>`;
};
const circle = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" stroke="#ff0000" fill="none"/>`;

// A book box of 200 x 120 x 40 in 2 mm board, drawn like the files: the cover is the box + 6, its papers a little more.
const FILE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2000 2000">${[
  piece("Hard board paper of interior box", [0, 0], [40, 200, 40], [40, 120, 40], circle(20, 60, 5)),
  piece("Wrapping paper of interior box", [330, 0], [20, 2.5, 40.3, 200.7, 40.3, 2.5, 20], [20, 2.5, 40.3, 120.7, 40.3, 2.5, 20]),
  piece("Inside - Wrapping paper of interior box", [700, 0], [195], [115]),
  piece("Hard board paper of cover box", [0, 300], [206], [42.5, 125.5, 45.5, 125.5]),
  piece("Outside - Wrapping paper of cover box", [330, 300], [20, 2.5, 206, 2.5, 20], [20, 2.5, 42.5, 125.5, 45.5, 125.5, 2.5, 20]),
].join("")}</svg>`;

function open(svg: string) {
  const d = importSvg(svg, { unit: "mm", scale: 1, pxPerInch: 96 });
  const roles = suggestRoles(d.styles);
  const flat = toFlatDieline(d, roles);
  const sheet = sheetPieces(d, roles, findPieces(d, roles))!;
  return { d, flat, sheet, plan: planSplit(flat, sheet)! };
}
const { flat, sheet, plan } = open(FILE);
const DRAWN: BoxSize = { length: 200, width: 120, height: 40, thickness: 2 };
const at = (size: Partial<BoxSize>) => resizeSplit(plan, { ...DRAWN, ...size });
const sizes = (pieces: readonly SheetPiece[]) => pieces.map(({ area }) => [area.w, area.h].map((v) => Math.round(v * 100) / 100));

describe("planSplit", () => {
  it("reads the size of the box from its tray, and the thickness of the board from the papers", () => {
    expect(plan.size).toEqual(DRAWN);
    expect(plan.walls).toBe("on");
    expect(plan.tray).toBe(0);
  });

  it("gives up on a box with a long stretch that is none of the sizes", () => {
    const odd = FILE.replace("</svg>", `${piece("Hard board paper of cover box", [900, 700], [321], [77])}</svg>`);
    expect(open(odd).plan).toBeNull();
  });

  it("lets a shallow lid keep its own height, also a wall of more than 45 mm", () => {
    const lid = open(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3000 3000">${[
      piece("Hard board paper of bottom box", [0, 0], [180, 200, 180], [180, 150, 180]),
      piece("Wrapping paper of bottom box", [700, 0], [15, 2.1, 181.26, 204.15, 181.26, 2.1, 15], [15, 2.1, 181.26, 154.15, 181.26, 2.1, 15]),
      piece("Hard board paper of top box", [0, 800], [55, 205.8, 55], [55, 155.8, 55]),
      piece("Wrapping paper of top box", [700, 800], [15, 2.1, 56.3, 209.95, 56.3, 2.1, 15], [15, 2.1, 56.3, 159.95, 56.3, 2.1, 15]),
    ].join("")}</svg>`);
    expect(lid.plan.size).toMatchObject({ length: 200, width: 150, height: 180 });
    expect(lid.plan.least.height).toBe(55); // the base is never lower than its lid
    const [base, , top] = sizes(resizeSplit(lid.plan, { length: 240, width: 160, height: 100, thickness: 2 }).pieces);
    expect(base).toEqual([440, 360]);
    expect(top).toEqual([355.8, 275.8]);
  });
});

describe("resizeSplit", () => {
  it("gives the drawing itself at its own size", () => {
    const same = at({});
    expect(sizes(same.pieces)).toEqual(sizes(sheet));
    same.pieces.forEach((p, i) => expect(p.area.x).toBeCloseTo(sheet[i]!.area.x, 6));
  });

  it("makes every piece longer where it lies along the length, and nowhere else", () => {
    expect(sizes(at({ length: 260 }).pieces)).toEqual(sizes(sheet).map(([w, h]) => [w! + 60, h]));
  });

  it("follows the width and the height", () => {
    // Tray and paper: two walls; cover: spine and flap; the inside paper lies on the floor only.
    expect(sizes(at({ height: 60 }).pieces)).toEqual(sizes(sheet).map(([w, h], i) => [w! + (i < 2 ? 40 : 0), h! + (i === 2 ? 0 : 40)]));
    expect(sizes(at({ width: 100 }).pieces)).toEqual(sizes(sheet).map(([w, h], i) => [w, h! - (i > 2 ? 40 : 20)]));
  });

  it("makes the cover bigger for a thicker board, not the tray, and the inside paper smaller", () => {
    const [tray, , lining, cover] = sizes(at({ thickness: 4 }).pieces);
    expect(tray).toEqual([280, 200]);
    expect(lining).toEqual([191, 111]);
    expect(cover).toEqual([208, 343]);
  });

  it("keeps the turn-ins and the size of holes", () => {
    const big = at({ length: 260, width: 200, height: 80 });
    const drawings = pieceDrawings({ ...flat, ...big }, big.pieces);
    const xs = drawings[1]!.crease.filter((l) => l.pts[0] === l.pts[2]).map((l) => l.pts[0]!).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(20, 6);
    expect(xs[1]).toBeCloseTo(22.5, 6);
    const hole = drawings[0]!.cut.filter((l) => l.closed)[1]!.pts;
    const [hx, hy] = [0, 1].map((k) => hole.filter((_, i) => i % 2 === k)) as [number[], number[]];
    expect(Math.max(...hx) - Math.min(...hx)).toBeCloseTo(10, 1);
    expect(Math.max(...hy) - Math.min(...hy)).toBeCloseTo(10, 1);
    expect((Math.max(...hx) + Math.min(...hx)) / 2).toBeCloseTo(40, 0); // still in the middle of its wall
  });

  it("keeps the pieces apart, and lays them on each other as before", () => {
    const names = (pieces: readonly SheetPiece[], lines: Pick<typeof flat, "cut" | "crease" | "bleed">, thickness: number) => stackPieces(pieceDrawings({ ...flat, ...lines }, pieces), thickness).map((s) => s.pieces.map((q) => q.piece.name));
    for (const size of [{ length: 400, width: 300, height: 120 }, { length: 90, width: 60, height: 20 }, { thickness: 4 }, { thickness: 0.5 }]) {
      const out = at(size);
      out.pieces.forEach(({ area: a }, i) => out.pieces.slice(i + 1).forEach(({ area: b }) => expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)));
      expect(names(out.pieces, out, size.thickness ?? 2)).toEqual(names(sheet, flat, 2));
    }
  });

  it("says where the points of a piece go", () => {
    const { moves, pieces } = at({ length: 260, height: 50 });
    // The tray: 40 + 200 + 40 across becomes 50 + 260 + 50. Points are measured from the corner of the piece.
    expect(moves[0]!([0, 0, 40, 40, 240, 160, 280, 200]).map((v) => Math.round(v * 100) / 100)).toEqual([0, 0, 50, 50, 310, 170, 360, 220]);
    pieces.forEach((p, i) => {
      const drawn = plan.pieces[i]!.piece.area;
      expect(moves[i]!([0, 0, drawn.w, drawn.h]).map(Math.round)).toEqual([0, 0, p.area.w, p.area.h].map(Math.round));
    });
  });

  it("shows where the sizes are on the tray", () => {
    const { arrows } = at({ length: 260, height: 50 });
    const long = ([x1, y1, x2, y2]: [number, number, number, number]) => Math.round(Math.hypot(x2 - x1, y2 - y1) * 100) / 100;
    expect([long(arrows!.length), long(arrows!.width), long(arrows!.height)]).toEqual([260, 120, 50]);
  });
});

describe("arrowSizes", () => {
  const tick = (pts: string) => `<path d="M${pts}" stroke="#731eff" fill="none"/>`;
  it("reads length, height and width from the size arrows of the file", () => {
    const arrows = tick("0 -5V5") + tick("184 -5V5") + tick("200 -5V5") + tick("242 -5V5") + tick("-5 20H5") + tick("-5 124H5");
    const all = FILE.replace("</svg>", `${arrows}</svg>`);
    expect(arrowSizes(importSvg(all, { unit: "mm", scale: 1, pxPerInch: 96 }))).toEqual({ length: 184, height: 42, width: 104 });
  });
  it("is null without arrows", () => expect(arrowSizes(open(FILE).d)).toBeNull());
});
