import { describe, expect, it } from "vitest";
import { openStepAfter, swapSteps } from "./quick-sort";

const queue = [{ id: "a", step: 1 }, { id: "b", step: 2 }, { id: "c", step: 2 }, { id: "d", step: 4 }];
const show = (q: { id: string; step: number }[]) => q.map((x) => `${x.id}${x.step}`).join(" ");

describe("openStepAfter", () => {
  it("moves the later steps on by one", () => {
    expect(show(openStepAfter(queue, 1))).toBe("a1 b3 c3 d5");
    expect(show(openStepAfter(queue, 2))).toBe("a1 b2 c2 d5");
  });
  it("changes nothing after the last step", () => {
    expect(show(openStepAfter(queue, 4))).toBe("a1 b2 c2 d4");
  });
});

describe("swapSteps", () => {
  it("swaps two steps with all their lines, and lists them in step order", () => {
    expect(show(swapSteps(queue, 1, 2))).toBe("b1 c1 a2 d4");
  });
  it("moves a step past an empty one", () => {
    expect(show(swapSteps(queue, 4, 3))).toBe("a1 b2 c2 d3");
  });
});
