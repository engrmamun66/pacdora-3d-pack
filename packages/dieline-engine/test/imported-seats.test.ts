import { describe, expect, it } from "vitest";
import { MAX_FOLD_PARTS, detectFoldSetup, validateFoldSetup, type FlatDieline, type FoldSetup, type PartSeat } from "../src";

const box = (x: number, y: number, w: number, h: number) => ({ closed: true, pts: [x, y, x + w, y, x + w, y + h, x, y + h] });
const line = (...pts: number[]) => ({ closed: false, pts });
const flat = (cut: FlatDieline["cut"], crease: FlatDieline["crease"] = []): FlatDieline => ({ cut, crease, bleed: [], guide: [] });

describe("validateFoldSetup: the seats of the parts", () => {
  const panel = (id: string, x: number) => ({ id, label: id, role: "body" as const, printable: true, polygon: box(x, 0, 10, 10).pts });
  const setup = (seats: Record<string, PartSeat>): FoldSetup => ({
    rootId: "a",
    panels: [panel("a", 0), panel("b", 20), panel("c", 40)],
    hinges: [],
    parts: Object.entries(seats).map(([rootId, seat]) => ({ rootId, placement: { mode: "inside" }, seat })),
  });
  const on = (onId: string, more: Partial<PartSeat> = {}): PartSeat => ({ onId, level: "floor", step: 1, ...more });

  it("takes parts on the main part and on each other", () => {
    expect(validateFoldSetup(setup({ b: on("a"), c: on("b", { level: "over", pose: "down", turn: 90, x: "in-end", from: "left", shift: { z: 3 }, step: 2 }) }))).toEqual([]);
    expect(validateFoldSetup(setup({ b: on("a", { level: "hidden" }), c: on("a", { level: "stay" }) }))).toEqual([]);
  });

  it("refuses circles, a part on itself, and a part on one that is not in the box", () => {
    expect(validateFoldSetup(setup({ b: on("b"), c: on("a") }))).toEqual([expect.stringContaining("cannot be put on itself")]);
    expect(validateFoldSetup(setup({ b: on("c"), c: on("b") }))[0]).toContain("goes on it again");
    expect(validateFoldSetup(setup({ b: on("a", { level: "hidden" }), c: on("b") }))[0]).toContain("not in the 3D box");
    expect(validateFoldSetup(setup({ b: on("x"), c: on("a") }))[0]).toContain("does not exist");
  });

  it("refuses words, steps and shifts that are not known", () => {
    for (const more of [{ level: "up" }, { pose: "side" }, { turn: 45 }, { x: "left" }, { from: "below" }, { step: 0 }, { step: 1.5 }, { shift: { x: Number.NaN } }]) {
      expect(validateFoldSetup(setup({ b: on("a", more as Partial<PartSeat>), c: on("a") })), JSON.stringify(more)).toHaveLength(1);
    }
  });

  it("has room for a board on every wall", () => expect(MAX_FOLD_PARTS).toBeGreaterThanOrEqual(24));
});

describe("detectFoldSetup: every panel", () => {
  // A board cut right through at x = 50, one half with a fold line, and a hole in the other half.
  const cut = [box(0, 0, 100, 40), line(50, 0, 50, 40), box(70, 15, 8, 8)];
  const found = detectFoldSetup(flat(cut, [line(20, 0, 20, 40)]), { everyPanel: true }).setup;

  it("keeps the boards that are cut apart, and leaves the hole out", () => {
    expect(found.panels).toHaveLength(3);
    expect(found.hinges).toHaveLength(1);
    expect(found.parts).toHaveLength(1);
    expect(found.panels.some((p) => p.polygon.every((v, i) => (i % 2 ? v >= 15 && v <= 23 : v >= 70 && v <= 78)))).toBe(false);
  });
});
