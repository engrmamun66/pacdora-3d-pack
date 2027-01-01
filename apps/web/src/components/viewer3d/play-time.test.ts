import { describe, expect, it } from "vitest";
import { generateDieline, type FoldTree } from "@packaging/dieline-engine";
import { MIN_PLAY_MS, playMs, playPace, playSteps, STEP_MS } from "./play-time";

const panel = (id: string) => ({ id, label: id, role: "body", polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] });
const hinge = (parentId: string, childId: string, foldOrder?: number, earlier?: { order: number; angleDeg: number }[]) => ({ id: childId, parentId, childId, a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, foldAngleDeg: 90, ...(foldOrder ? { foldOrder } : {}), ...(earlier ? { earlier } : {}) });
const tree = (hinges: ReturnType<typeof hinge>[], parts?: unknown[]) => ({ rootId: "a", panels: ["a", "b", "c", "d", "t", "u"].map(panel), hinges, ...(parts ? { parts } : {}) }) as unknown as FoldTree;

describe("playSteps", () => {
  it("counts the steps, not the folds", () => {
    expect(playSteps(tree([hinge("a", "b", 1), hinge("a", "c", 1), hinge("c", "d", 4)]))).toBe(2);
    expect(playSteps(tree([hinge("a", "b", 3, [{ order: 1, angleDeg: 45 }])]))).toBe(2);
    expect(playSteps(tree([hinge("a", "b"), hinge("a", "c")]))).toBe(1);
  });

  it("counts a piece that waits for the one before on its own, and the moves to a place", () => {
    const folds = [hinge("a", "b", 1), hinge("t", "u", 1)];
    const simple = { rootId: "t", placement: { mode: "closed" } };
    expect(playSteps(tree(folds, [simple]))).toBe(2); // fold together, then go there
    expect(playSteps(tree(folds, [{ ...simple, timing: "after" }]))).toBe(3);
    expect(playSteps(tree(folds, [{ ...simple, rest: { step: 2 } }]))).toBe(2);
  });
});

describe("playMs", () => {
  it("gives every step the same time, between a shortest and a longest play", () => {
    const row = (n: number) => tree(Array.from({ length: n }, (_, i) => hinge("a", `p${i}`, i + 1)));
    expect(playMs(row(1))).toBe(MIN_PLAY_MS);
    expect(playMs(row(4))).toBe(4 * STEP_MS);
    expect(playMs(row(4), 0.5)).toBe(2 * STEP_MS);
    expect(playMs(row(40))).toBe(20_000);
  });

  it("is slower than the 1.8 s every box took before", () => {
    expect(playMs(generateDieline("tuck-end-carton", { width: 100, depth: 50, height: 150 }).foldTree)).toBeGreaterThanOrEqual(MIN_PLAY_MS);
  });
});

describe("playPace", () => {
  it("goes from 0 to 1 at an even pace, soft at both ends", () => {
    expect([playPace(0), playPace(0.5), playPace(1)].map((n) => Number(n.toFixed(6)))).toEqual([0, 0.5, 1]);
    const speeds = Array.from({ length: 100 }, (_, i) => (playPace((i + 1) / 100) - playPace(i / 100)) * 100);
    expect(Math.min(...speeds)).toBeGreaterThan(0);
    expect(Math.max(...speeds)).toBeLessThan(1.1);
  });
});
