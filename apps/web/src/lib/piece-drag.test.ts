import { describe, expect, it } from "vitest";
import type { Box2, FoldSetup } from "@packaging/dieline-engine";
import type { ImportedDieline } from "@packaging/svg-import";
import { BOARD_ROOM, carryWindows, dragStep, pieceGaps, placedSheet, spreadPieces, startOnSheet } from "./piece-drag";

const box = (x0: number, y0: number, w: number, h: number): Box2 => ({ x0, y0, x1: x0 + w, y1: y0 + h });
/** The main body, and a lid 20 mm to its right that starts 10 mm lower. */
const boxes = [box(0, 0, 100, 80), box(120, 10, 60, 50)];

describe("dragging a piece on the sheet", () => {
  it("goes with the pointer, in tenths of a millimetre", () => {
    expect(dragStep(boxes, 1, { x: 33.333, y: 20.06 }, 0)).toEqual({ by: { x: 33.3, y: 20.1 }, inLine: [] });
  });

  it("keeps the room that is asked for", () => {
    expect(dragStep(boxes, 1, { x: -18, y: 0 }, 0).by.x).toBe(-18);
    expect(dragStep(boxes, 1, { x: -18, y: 0 }, 0, BOARD_ROOM).by.x).toBe(-10);
  });

  it("snaps in line with the other piece", () => {
    const step = dragStep(boxes, 1, { x: 40, y: -8.5 }, 3);
    expect(step.by).toEqual({ x: 40, y: -10 });
    expect(step.inLine).toEqual([[0, 0, 220, 0]]);
    expect(dragStep(boxes, 1, { x: 40, y: 6 }, 3).by.y).toBe(5); // middle to middle
  });

  it("lies against a piece that is in its way, on the side nearest to the pointer", () => {
    expect(dragStep(boxes, 1, { x: -60, y: 5 }, 0).by).toEqual({ x: -19, y: 5 });
    expect(dragStep(boxes, 1, { x: -70, y: 60 }, 0).by).toEqual({ x: -70, y: 71 });
    expect(dragStep(boxes, 0, { x: 50, y: 0 }, 0).by).toEqual({ x: 19, y: 0 });
    expect(dragStep(boxes, 1, { x: -300, y: 5 }, 0).by).toEqual({ x: -300, y: 5 }); // past it
    // Between two others with too little room: on to the first place that is free.
    const three = [...boxes, box(230, 10, 60, 50)];
    expect(dragStep(three, 0, { x: 150, y: 0 }, 0).by).toEqual({ x: 150, y: 61 });
  });

  it("measures the room to the nearest piece", () => {
    expect(pieceGaps(boxes, 1)).toEqual([{ line: [100, 35, 120, 35], mm: 20 }]);
    expect(pieceGaps([boxes[0]!, box(130, 100, 10, 10)], 1).map((g) => g.mm)).toEqual([30, 20]);
  });

  it("lets a part start where it lies on the sheet", () => {
    const setup = (start?: { from?: "right"; x?: number; z?: number }): FoldSetup => ({ rootId: "a", panels: [], hinges: [], parts: [{ rootId: "b", placement: { mode: "open", gap: 2, ...(start ? { start } : {}) } }] });
    expect(startOnSheet(setup({ from: "right", x: 4 }))).toEqual(setup());
    expect(startOnSheet(setup({ from: "right", z: 6 }))).toEqual(setup({ z: 6 }));
    const lifted = setup({ z: 6 });
    expect(startOnSheet(lifted)).toBe(lifted);
  });

  it("gives the drawing with the pieces at their place, from the corner again", () => {
    const square = (x: number, y: number) => [x, y, x + 50, y, x + 50, y + 50, x, y + 50];
    const drawing = { widthMm: 120, heightMm: 50, styles: [], paths: [[0, 0], [70, 0]].map(([x, y]) => ({ closed: true, style: "s", pts: square(x!, y!) })) } as unknown as ImportedDieline;
    const panel = (id: string, x: number, y: number) => ({ id, label: id, role: "body" as const, printable: true, polygon: square(x, y) });
    const fold: FoldSetup = { rootId: "a", panels: [panel("a", 0, 0), panel("b", 90, -30)], hinges: [], parts: [{ rootId: "b", placement: { mode: "open" }, at: { x: 20, y: -30 } }] };
    const placed = placedSheet(drawing, fold);
    expect([placed.widthMm, placed.heightMm]).toEqual([140, 80]);
    expect(placed.paths.map((p) => p.pts.slice(0, 2))).toEqual([[0, 30], [90, 0]]);
    expect(placedSheet(drawing, { ...fold, parts: [{ rootId: "b", placement: { mode: "open" } }] })).toBe(drawing);
    expect(placedSheet(drawing, null)).toBe(drawing);
  });

  it("takes window holes along with their panel", () => {
    const sheet = (x: number) => ({ foldTree: { rootId: "a", hinges: [], panels: [["a", 0], ["b", x]].map(([id, at]) => ({ id: id as string, role: "body" as const, label: "", printable: true, polygon: [[0, 0], [50, 0], [50, 50], [0, 50]].map(([px, py]) => ({ x: px! + (at as number), y: py! })) })) } });
    const hole = (id: string, cx: number) => ({ id, shape: "rectangle" as const, cx, cy: 25, width: 10, height: 10, rotation: 0 });
    const [a, b] = [hole("1", 25), hole("2", 125)];
    const next = carryWindows([a, b], sheet(100), sheet(130));
    expect(next[0]).toBe(a);
    expect(next[1]).toEqual({ ...b, cx: 155 });
  });
});

describe("pieces that were laid out by hand, at another size", () => {
  const size = (b: Box2) => ({ w: b.x1 - b.x0, h: b.y1 - b.y0 });
  /** A tray, a lid under it that starts a bit further right, and a strip right of both. */
  const placed = [box(0, 0, 100, 80), box(20, 95, 100, 60), box(140, 40, 30, 100)];

  it("lie where they were put at the size they were drawn", () => {
    expect(spreadPieces(placed, placed.map(size))).toEqual([{ x: 0, y: 0 }, { x: 20, y: 95 }, { x: 140, y: 40 }]);
  });

  it("stay as far from what is above and left of them, bigger or smaller", () => {
    expect(spreadPieces(placed, [{ w: 300, h: 200 }, { w: 300, h: 60 }, { w: 30, h: 100 }])).toEqual([{ x: 0, y: 0 }, { x: 20, y: 215 }, { x: 340, y: 40 }]);
    expect(spreadPieces(placed, [{ w: 50, h: 40 }, { w: 50, h: 30 }, { w: 15, h: 50 }])).toEqual([{ x: 0, y: 0 }, { x: 20, y: 55 }, { x: 90, y: 40 }]);
  });
});
