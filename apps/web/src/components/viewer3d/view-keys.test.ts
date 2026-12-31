import { describe, expect, it } from "vitest";
import { zoomAmounts, zoomEase, zoomKey } from "./view-keys";

const key = (k: string, mod: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...mod });

describe("zoomKey", () => {
  it("takes plus and minus with and without Shift", () => {
    expect(["+", "=", "-", "_"].map((k) => zoomKey(key(k)))).toEqual([1, 1, -1, -1]);
  });
  it("leaves other keys, and the zoom of the browser, alone", () => {
    expect(["f", "0", " ", "Shift"].map((k) => zoomKey(key(k)))).toEqual([0, 0, 0, 0]);
    expect([zoomKey(key("+", { metaKey: true })), zoomKey(key("-", { ctrlKey: true })), zoomKey(key("-", { altKey: true }))]).toEqual([0, 0, 0]);
  });
});

describe("zoomAmounts", () => {
  /** What holding the key for a second adds up to, with a repeat every `every` ms. */
  const held = (every: number) => {
    const next = zoomAmounts();
    let sum = next(1, false, 0);
    for (let t = every; t <= 1000; t += every) sum += next(1, true, t);
    return sum;
  };
  it("zooms as far at every speed of the keyboard", () => {
    expect(held(25)).toBeCloseTo(held(100), 5);
    expect(Math.exp(held(50))).toBeGreaterThan(2);
    expect(Math.exp(held(50))).toBeLessThan(5);
  });
  it("does not jump after the pause before a key starts to repeat, and goes back as far as it came", () => {
    const next = zoomAmounts();
    expect(next(1, false, 0)).toBeGreaterThan(next(1, true, 500));
    expect(next(-1, false, 900)).toBeCloseTo(-zoomAmounts()(1, false, 0), 10);
  });
});

it("zoomEase does the same in one long frame as in many short ones", () => {
  let left = 1;
  for (let i = 0; i < 6; i++) left -= left * zoomEase(8);
  expect(left).toBeCloseTo(1 - zoomEase(48), 10);
});
