import { describe, expect, it } from "vitest";
import { wheelSteps } from "./live-number";

/** The steps of several turns of the wheel, one after the other. */
const turn = (deltas: number[], mode = 0) => {
  let rest = 0;
  return deltas.map((d) => {
    const r = wheelSteps(rest, d, mode);
    rest = r.rest;
    return r.steps;
  });
};

describe("wheelSteps", () => {
  it("makes one step of a notch of a mouse wheel: up is more, down is less", () => {
    expect(turn([-100, -120, 100])).toEqual([1, 1, -1]);
    expect(turn([-3, 3], 1)).toEqual([1, -1]); // counted in lines (Firefox)
  });

  it("adds up the small turns of a trackpad", () => {
    expect(turn([-10, -10, -10, -10, -10])).toEqual([0, 0, 0, 1, 0]);
  });

  it("starts afresh when the wheel turns back", () => {
    expect(turn([-30, 30, 10])).toEqual([0, 0, -1]);
  });
});
