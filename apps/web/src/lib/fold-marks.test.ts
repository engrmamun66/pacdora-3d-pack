import { describe, expect, it } from "vitest";
import { generateDieline, templateCatalog, type DielineGeometry } from "@packaging/dieline-engine";
import { dashPeriod, foldMarks, isDarkBoard, markOpacity } from "./fold-marks";

type Tree = DielineGeometry["foldTree"];
const poly = (...p: number[]) => Array.from({ length: p.length / 2 }, (_, i) => ({ x: p[2 * i]!, y: p[2 * i + 1]! }));
const tree = (a: number[], b: number[], line: [number, number, number, number]): Tree =>
  ({ rootId: "a", panels: [{ id: "a", polygon: poly(...a) }, { id: "b", polygon: poly(...b) }], hinges: [{ id: "h", parentId: "a", childId: "b", a: { x: line[0], y: line[1] }, b: { x: line[2], y: line[3] }, foldAngleDeg: 90 }] }) as unknown as Tree;

describe("foldMarks", () => {
  it("draws the whole fold line between two panels", () => {
    expect(foldMarks(tree([0, 0, 100, 0, 100, 50, 0, 50], [100, 0, 160, 0, 160, 50, 100, 50], [100, 0, 100, 50]))).toEqual([{ hingeId: "h", parentId: "a", childId: "b", lines: [[100, 0, 100, 50]] }]);
  });

  it("leaves out the part where one of the panels has a notch", () => {
    const marks = foldMarks(tree([0, 0, 100, 0, 100, 20, 90, 20, 90, 30, 100, 30, 100, 50, 0, 50], [100, 0, 160, 0, 160, 50, 100, 50], [100, 0, 100, 50]));
    expect(marks[0]!.lines).toEqual([[100, 0, 100, 20], [100, 30, 100, 50]]);
  });

  it("keeps the line of a fold whose panels are drawn a little off it", () => {
    expect(foldMarks(tree([0, 0, 99, 0, 99, 50, 0, 50], [101, 0, 160, 0, 160, 50, 101, 50], [100, 0, 100, 50]))[0]!.lines).toEqual([[100, 0, 100, 50]]);
  });

  it("has a line for every fold of every built-in box, on its fold", () => {
    for (const t of templateCatalog) {
      const { foldTree } = generateDieline(t.generatorId, t.defaults);
      const marks = foldMarks(foldTree);
      expect(marks.map((m) => m.hingeId)).toEqual(foldTree.hinges.map((h) => h.id));
      for (const m of marks) {
        const h = foldTree.hinges.find((x) => x.id === m.hingeId)!;
        const drawn = m.lines.reduce((s, [x1, y1, x2, y2]) => s + Math.hypot(x2 - x1, y2 - y1), 0);
        const whole = Math.hypot(h.b.x - h.a.x, h.b.y - h.a.y);
        expect(drawn).toBeLessThanOrEqual(whole + 0.001);
        expect(drawn).toBeGreaterThan(whole * 0.5);
      }
    }
  });
});

describe("the look of a fold line", () => {
  it("is full on a flat sheet and gone on a closed box", () => {
    expect([0, 10, 60, 90, -90, 180].map(markOpacity)).toEqual([1, 1, 0, 0, 0, 0]);
    expect(markOpacity(35)).toBeGreaterThan(0.4);
    expect(markOpacity(35)).toBeLessThan(0.7);
  });

  it("has dashes of about the same length on the screen at every zoom, in steps of two", () => {
    for (const mmPerPx of [0.05, 0.3, 0.31, 1, 2.7]) {
      const mm = dashPeriod(9, mmPerPx);
      expect(Number.isInteger(Math.log2(mm))).toBe(true);
      expect(mm / mmPerPx).toBeGreaterThan(6);
      expect(mm / mmPerPx).toBeLessThan(13);
    }
    expect(dashPeriod(9, 0)).toBe(8);
  });

  it("is lighter than a dark board and darker than any other", () => {
    expect(["#ffffff", "#c8a97e", "#9ca3af", "white"].map(isDarkBoard)).toEqual([false, false, false, false]);
    expect(["#1c1c1c", "#0f2a5c", "#000000"].map(isDarkBoard)).toEqual([true, true, true]);
  });
});
