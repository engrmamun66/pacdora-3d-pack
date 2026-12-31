import { describe, expect, it } from "vitest";
import { foldAtPercent, foldPercent } from "./fold-range";

describe("the part of the fold a slider goes through", () => {
  it("is the fold amount itself when it starts at the flat sheet", () => {
    expect([0, 0.25, 1].map((p) => foldPercent(p, 0))).toEqual([0, 25, 100]);
    expect(foldAtPercent(25, 0)).toBe(0.25);
  });

  it("goes from where the pieces start to go together to the closed box", () => {
    expect([0.3, 0.8, 0.9, 1].map((p) => foldPercent(p, 0.8))).toEqual([0, 0, 50, 100]);
    expect(foldAtPercent(0, 0.8)).toBe(0.8);
    expect(foldAtPercent(100, 0.8)).toBe(1);
  });

  it("comes back to the same number for every step of the slider", () => {
    for (const from of [0, 0.2, 0.8, 6 / 7]) for (let n = 0; n <= 100; n++) expect(foldPercent(foldAtPercent(n, from), from)).toBe(n);
  });
});
