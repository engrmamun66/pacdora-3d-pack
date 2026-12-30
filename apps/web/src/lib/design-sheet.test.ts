import { describe, expect, it } from "vitest";
import { generateDieline, templateCatalog } from "@packaging/dieline-engine";
import type { FlatDielineData, PieceKind, SheetPiece } from "@packaging/svg-import";
import { designSheetOf, paperAt, startPanel } from "./design-sheet";
import { importedGenerator } from "./split-sheet";

/** A base (180 x 100, walls 40) and a wider lid: the boards on the left, their papers (15 mm bigger all around) on the right. */
function lidBox(papers = true) {
  const flat: FlatDielineData = { cut: [], crease: [], bleed: [], guide: [] };
  const pieces: SheetPiece[] = [];
  const tray = (kind: PieceKind, group: string, x: number, y: number, w: number, h: number, turn: number) => {
    const z = 40 + turn;
    const [W, H] = [w + 2 * z, h + 2 * z];
    flat.cut.push({ closed: true, pts: [x, y, x + W, y, x + W, y + H, x, y + H] });
    for (const a of [z, H - z]) flat.crease.push({ closed: false, pts: [x + turn, y + a, x + W - turn, y + a] });
    for (const a of [z, W - z]) flat.crease.push({ closed: false, pts: [x + a, y + turn, x + a, y + H - turn] });
    // A paper also folds around the edges of its board.
    if (turn > 0) for (const a of [turn, H - turn]) flat.crease.push({ closed: false, pts: [x, y + a, x + W, y + a] });
    if (turn > 0) for (const a of [turn, W - turn]) flat.crease.push({ closed: false, pts: [x + a, y, x + a, y + H] });
    pieces.push({ name: `${kind} of ${group}`, kind, group, area: { x, y, w: W, h: H } });
  };
  tray("board", "Bottom box", 0, 0, 180, 100, 0);
  tray("board", "Top box", 0, 300, 190, 110, 0);
  if (papers) {
    tray("outside", "Bottom box", 400, 0, 180, 100, 15);
    tray("outside", "Top box", 400, 300, 190, 110, 15);
  }
  const src = { templateId: "t", flat, pieces };
  return { src, geo: importedGenerator(src).generate({}) };
}

describe("designSheetOf", () => {
  it("shows the papers where they are on the sheet, without the boards beside them", () => {
    const { src, geo } = lidBox();
    const sheet = designSheetOf(src, geo)!;
    expect(sheet.papers.map((p) => [p.name, p.x, p.y, p.w, p.h])).toEqual([["Bottom box", 400, 0, 290, 210], ["Top box", 400, 300, 300, 220]]);
    expect(sheet.zero).toEqual({ x: 400, y: 0 });
    expect(sheet.bounds).toEqual({ min: { x: 400, y: 0 }, max: { x: 700, y: 520 } });
  });

  it("lays every board on its own paper", () => {
    const { src, geo } = lidBox();
    expect(designSheetOf(src, geo)!.boards.map(({ x, y }) => [Math.round(x), Math.round(y)]).sort()).toEqual([[415, 15], [415, 315]]);
  });

  it("finds the paper and its panel under a point", () => {
    const { src, geo } = lidBox();
    const sheet = designSheetOf(src, geo)!;
    expect(paperAt(sheet, { x: 500, y: 100 })).toEqual({ paper: { minX: 400, maxX: 690, minY: 0, maxY: 210 }, panel: { minX: 455, maxX: 635, minY: 55, maxY: 155 } });
    expect(paperAt(sheet, { x: 100, y: 100 })).toBeNull(); // where the file has a board
  });

  it("puts new artwork on the top of the lid", () => {
    const { src, geo } = lidBox();
    expect(startPanel(designSheetOf(src, geo)!)).toEqual({ minX: 455, maxX: 645, minY: 355, maxY: 465 });
  });

  it("leaves other dielines alone", () => {
    const { src, geo } = lidBox(false);
    expect(designSheetOf(src, geo)).toBeNull(); // no paper to design on
    const t = templateCatalog[0]!;
    expect(designSheetOf(null, generateDieline(t.generatorId, t.defaults))).toBeNull();
  });
});
