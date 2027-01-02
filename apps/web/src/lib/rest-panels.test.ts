import { describe, expect, it } from "vitest";
import { restingPanels } from "./rest-panels";

const rect = (w: number, h: number) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];

describe("restingPanels", () => {
  it("leaves out the small corner flaps of a lock bottom, and nothing else", () => {
    const set = restingPanels([
      { id: "wall", polygon: rect(120, 160) },
      { id: "bottom", polygon: rect(120, 48) },
      { id: "top tuck", polygon: rect(120, 15) },
      { id: "corner", polygon: [{ x: 0, y: 0 }, { x: 34, y: 0 }, { x: 0, y: 34 }] },
    ]);
    expect([...set].sort()).toEqual(["bottom", "top tuck", "wall"]);
  });

  it("keeps every panel of a box whose panels are all about the same size, and copes with no panels", () => {
    expect(restingPanels([{ id: "a", polygon: rect(50, 50) }, { id: "b", polygon: rect(50, 40) }]).size).toBe(2);
    expect(restingPanels([]).size).toBe(0);
  });
});
