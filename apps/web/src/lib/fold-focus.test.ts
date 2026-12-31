import { describe, expect, it } from "vitest";
import { STANDARD_VIEW, viewToCamera, type ViewSettings } from "./view-settings";
import { shownView, startZoom, stepBack, storedView, type Focus } from "./fold-focus";

const closed = { base: [0, 60, 0] as [number, number, number], r: 120 };
/** An open sheet: its middle lies on the floor, off to one side. */
const open: Focus = { center: [70, 1, 90], back: 1.8 };
const stored: ViewSettings = { ...STANDARD_VIEW, zoom: 0.72, progress: 0 };

describe("auto focus", () => {
  it("steps back for a box that lies open and never comes closer than for the closed one", () => {
    expect(stepBack(100, 100)).toBe(1);
    expect(stepBack(50, 100)).toBe(1);
    expect(stepBack(300, 100)).toBeGreaterThan(stepBack(200, 100));
  });

  it("shows a starting view from the same distance, with the box in the middle", () => {
    const was = viewToCamera(stored, closed.base, closed.r);
    const v = shownView(stored, closed, open);
    const now = viewToCamera(v, open.center, closed.r * open.back);
    now.target.forEach((n, i) => expect(n).toBeCloseTo(open.center[i]!, 6));
    // Along the way the camera looks, it did not come closer or go away: only sideways.
    const away = was.position.map((n, i) => n - was.target[i]!);
    expect(away.reduce((sum, n, i) => sum + n * (now.position[i]! - was.position[i]!), 0)).toBeCloseTo(0, 3);
    expect(v.azimuthDeg).toBe(stored.azimuthDeg);
  });

  it("goes from the screen to what is saved and back", () => {
    for (const v of [stored, { ...stored, zoom: 1.6, panX: 0.2, panY: -0.15, azimuthDeg: -120, elevationDeg: 60 }]) {
      const back = storedView(shownView(v, closed, open), closed, open);
      for (const k of ["zoom", "panX", "panY", "azimuthDeg", "elevationDeg"] as const) expect(back[k]).toBeCloseTo(v[k], 6);
    }
  });

  it("goes back to the usual zoom while a box closes that was saved open and close by", () => {
    expect(startZoom(0.8, 1.6, 2, 2)).toBeCloseTo(1.6); // as saved
    expect(startZoom(0.8, 1.6, 2, 1)).toBe(1);
    const half = startZoom(0.8, 1.6, 2, 1.5);
    expect(half).toBeGreaterThan(1);
    expect(half).toBeLessThan(1.6);
    expect(startZoom(1.4, 2.8, 2, 1)).toBeCloseTo(1.4); // closer than usual on purpose
    expect(startZoom(0.3, 0.6, 2, 1)).toBeCloseTo(0.6); // far away on purpose
  });
});
