import { describe, expect, it } from "vitest";
import { dragArtwork } from "./artwork-drag";

const picture = { width: 400, height: 200 };

describe("dragArtwork", () => {
  it("moves the artwork as far as the hand, whatever its size is", () => {
    expect(dragArtwork({ scale: 1, x: 0, y: 0 }, { x: 100, y: -50 }, picture, null)).toEqual({ scale: 1, x: 0.25, y: -0.25 });
    expect(dragArtwork({ scale: 0.5, x: 0.1, y: 0 }, { x: 20, y: 0 }, { width: 200, height: 100 }, null)).toEqual({ scale: 0.5, x: 0.2, y: 0 });
  });

  it("keeps to the steps and the range of the sliders", () => {
    expect(dragArtwork({ scale: 1, x: 0, y: 0 }, { x: 1.3, y: 900 }, picture, null)).toEqual({ scale: 1, x: 0.005, y: 1 });
  });

  it("goes on over a repeat past the end of the range", () => {
    const far = dragArtwork({ scale: 0.2, x: 0.9, y: -0.9 }, { x: 80, y: -240 }, picture, { x: 0.8, y: 2 });
    expect(far).toEqual({ scale: 0.2, x: 0.3, y: -0.1 });
  });
});
