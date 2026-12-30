import { describe, expect, it } from "vitest";
import { repeatCell } from "./repeat-cell";

/** A grey picture from a rule: 0 to 255 at each point. */
function picture(width: number, height: number, tone: (x: number, y: number) => number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) out.set([tone(x, y), tone(x, y), tone(x, y), 255], i);
  return out;
}
/** Random tones that are the same in every run. */
function noise(): () => number {
  let seed = 7;
  return () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return 40 + ((seed >>> 12) % 170);
  };
}

describe("repeatCell", () => {
  it("cuts a pattern after a whole number of its repeats", () => {
    // Checks of 35 px: the 300 px picture ends in the middle of one, so as a whole it does not fit next to itself.
    const c = repeatCell(picture(300, 300, (x, y) => ((Math.floor(x / 35) + Math.floor(y / 35)) % 2 ? 230 : 40)), 300, 300);
    expect(c).toMatchObject({ mirrorX: false, mirrorY: false });
    expect([c.width % 70, c.height % 70]).toEqual([0, 0]);
    expect(Math.min(c.width, c.height)).toBeGreaterThanOrEqual(150);
  });

  it("does not miss thin lines", () => {
    const c = repeatCell(picture(500, 500, (x, y) => (x % 46 < 2 || y % 31 === 0 ? 90 : 245)), 500, 500);
    expect([c.width % 46, c.height % 31, c.mirrorX, c.mirrorY]).toEqual([0, 0, false, false]);
  });

  it("finds each direction by itself", () => {
    const c = repeatCell(picture(400, 260, (x, y) => ((x % 90) / 90) * 200 + ((y % 52) / 52) * 50), 400, 260);
    expect([c.width % 90, c.height % 52, c.mirrorX, c.mirrorY]).toEqual([0, 0, false, false]);
  });

  it("keeps a picture that was made to repeat as a whole", () => {
    // One slow wave over the whole width and height: nothing inside comes back, but the edges meet.
    const wave = (v: number, size: number) => Math.sin((v / size) * Math.PI * 2);
    expect(repeatCell(picture(240, 240, (x, y) => 128 + 60 * wave(x, 240) + 50 * wave(y, 240)), 240, 240)).toEqual({ width: 240, height: 240, mirrorX: false, mirrorY: false });
  });

  it("mirrors a picture that does not repeat, only where it has to", () => {
    expect(repeatCell(picture(240, 240, (x, y) => (x + y) / 2), 240, 240)).toEqual({ width: 240, height: 240, mirrorX: true, mirrorY: true });
    expect(repeatCell(picture(240, 240, (_, y) => y), 240, 240)).toMatchObject({ height: 240, mirrorX: false, mirrorY: true });
  });

  it("copes with one flat colour, plain noise and a tiny picture", () => {
    expect(repeatCell(picture(100, 100, () => 90), 100, 100)).toMatchObject({ mirrorX: false, mirrorY: false });
    expect(repeatCell(picture(200, 200, noise()), 200, 200)).toEqual({ width: 200, height: 200, mirrorX: false, mirrorY: false });
    const tiny = repeatCell(picture(1, 1, () => 5), 1, 1);
    expect([tiny.width, tiny.height]).toEqual([1, 1]);
  });
});
