import { describe, expect, it } from "vitest";
import { FOLD_STEP, foldAtPercent, foldPercent, isAtFold } from "./fold-range";

describe("the part of the fold a slider goes through", () => {
  it("is the fold amount itself when it starts at the flat sheet", () => {
    expect([0, 0.25, 1].map((p) => foldPercent(p, 0))).toEqual([0, 25, 100]);
    expect(foldAtPercent(25, 0)).toBe(0.25);
  });

  it("is shown in the steps of the slider", () => {
    expect([0.1225, 0.1237, 0.1239, 0.3333, 0.9999].map((p) => foldPercent(p))).toEqual([12.25, 12.25, 12.5, 33.25, 100]);
  });

  it("knows a stop from the steps beside it", () => {
    const stop = 6 / 7; // between two steps
    expect(isAtFold(foldAtPercent(foldPercent(stop), 0), stop)).toBe(true);
    expect(isAtFold(0.5, 0.5)).toBe(true);
    for (const p of [0.4975, 0.5025]) expect(isAtFold(p, 0.5)).toBe(false);
  });

  it("goes from where the pieces start to go together to the closed box", () => {
    expect([0.3, 0.8, 0.9, 1].map((p) => foldPercent(p, 0.8))).toEqual([0, 0, 50, 100]);
    expect(foldAtPercent(0, 0.8)).toBe(0.8);
    expect(foldAtPercent(100, 0.8)).toBe(1);
  });

  it("comes back to the same number for every step of the slider", () => {
    for (const from of [0, 0.2, 0.8, 6 / 7]) for (let n = 0; n <= 100; n += FOLD_STEP) expect(foldPercent(foldAtPercent(n, from), from)).toBe(n);
  });
});
