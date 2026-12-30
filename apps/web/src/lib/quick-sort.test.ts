import { describe, expect, it } from "vitest";
import { addToStep, dropStep, foldNote, moveChip, openStepAfter, removeChip, swapSteps, type QueuedLine } from "./quick-sort";

const chip = (id: string, step: number, angleDeg?: number, n = 1): QueuedLine => ({ key: `${id}#${n}`, id, step, ...(angleDeg === undefined ? {} : { angleDeg }) });
const queue = [chip("a", 1), chip("b", 2), chip("c", 2), chip("d", 4)];
const show = (q: readonly QueuedLine[] | null) => q?.map((x) => `${x.id}${x.step}${x.angleDeg === undefined ? "" : `(${x.angleDeg})`}`).join(" ");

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

describe("a line in several steps", () => {
  it("adds a new line without an angle of its own", () => {
    expect(show(addToStep([], "a", 1, 90))).toBe("a1");
  });
  it("stays where it was and keeps its angle and direction in the new step", () => {
    const twice = addToStep([chip("a", 1)], "a", 3, 90);
    expect(show(twice)).toBe("a1(90) a3(90)");
    expect(show(addToStep([chip("a", 1)], "a", 2, -45))).toBe("a1(-45) a2(-45)");
    expect(show(addToStep(twice, "a", 5, 90))).toBe("a1(90) a3(90) a5(90)");
    expect(new Set(addToStep(twice, "a", 5, 90).map((x) => x.key)).size).toBe(3);
  });
  it("takes the step before it, the step after it when it is added in front, and passes over a flat step", () => {
    expect(show(addToStep([chip("a", 3, -120)], "a", 1, -120))).toBe("a3(-120) a1(-120)");
    expect(show(addToStep([chip("a", 1, 90), chip("a", 3, -45, 2)], "a", 4, 90))).toBe("a1(90) a3(-45) a4(-45)");
    expect(show(addToStep([chip("a", 1, -45), chip("a", 2, 0, 2)], "a", 4, 90))).toBe("a1(-45) a2(0) a4(-45)");
    expect(show(addToStep([chip("a", 1, 90), chip("a", 2, 0, 2)], "a", 4, 90))).toBe("a1(90) a2(0) a4(90)");
  });
  it("is in a step once", () => {
    expect(show(addToStep([chip("a", 1)], "a", 1, 90))).toBe("a1");
    expect(moveChip([chip("a", 1, 90), chip("a", 2, -90, 2)], "a#1", 2)).toBeNull();
  });
  it("keeps the key of a chip its own after one was removed", () => {
    const q = removeChip(addToStep(addToStep([chip("a", 1)], "a", 2, 90), "a", 3, 90), "a#1");
    const keys = addToStep(q, "a", 1, 90).map((x) => x.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it("leaves the other steps when one chip or step is removed", () => {
    const q = [chip("a", 1, 90), chip("b", 1), chip("a", 3, -90, 2)];
    expect(show(removeChip(q, "a#1"))).toBe("b1 a3(-90)");
    expect(show(dropStep(q, 1))).toBe("a2(-90)");
    expect(show(removeChip(q, "zzz"))).toBe(show(q));
  });
  it("does not leave a line with only a flat step", () => {
    const q = [chip("a", 1, 90), chip("a", 2, 0, 2)];
    expect(show(removeChip(q, "a#1"))).toBe("a2");
    expect(show(dropStep(q, 1))).toBe("a1");
  });
});

describe("moveChip", () => {
  it("puts a chip in another step, last or before another chip", () => {
    expect(show(moveChip(queue, "a#1", 2))).toBe("b2 c2 a2 d4");
    expect(show(moveChip(queue, "a#1", 2, "c#1"))).toBe("b2 a2 c2 d4");
    expect(show(moveChip(queue, "a#1", 0))).toBe("a1 b2 c2 d4");
  });
});

describe("foldNote", () => {
  it("says the angle and the way", () => {
    expect([90, -45, 0].map(foldNote)).toEqual(["90° in", "45° out", "flat"]);
  });
});
