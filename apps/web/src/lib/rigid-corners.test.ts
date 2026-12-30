import { describe, expect, it } from "vitest";
import type { Hinge, Vec2 } from "@packaging/dieline-engine";
import { boxOf } from "./rigid-boards";
import { closeCorners } from "./rigid-corners";

const T = 2;
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const fold = (parentId: string, childId: string, x1: number, y1: number, x2: number, y2: number, foldAngleDeg = 90): Hinge => ({ id: `${parentId}-${childId}`, parentId, childId, a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, foldAngleDeg, foldOrder: 1 });
const outline = (poly: readonly Vec2[]) => { const { x0, y0, x1, y1 } = boxOf(poly); return [x0, y0, x1, y1].map((v) => Math.round(v * 1000) / 1000 || 0); };
const close = (panels: Record<string, Vec2[]>, hinges: Hinge[]) => {
  const list = Object.entries(panels).map(([id, poly]) => ({ id, poly }));
  closeCorners(list, hinges, T);
  return Object.fromEntries(list.map((p) => [p.id, outline(p.poly)]));
};
/** A floor of 100 x 60 with walls of 30. `more` = how much longer the short walls are drawn at each end. */
const tray = (more = 0) => close(
  { floor: rect(0, 0, 100, 60), left: rect(-30, -more, 0, 60 + more), right: rect(100, -more, 130, 60 + more), back: rect(0, -30, 100, 0), front: rect(0, 60, 100, 90) },
  [fold("floor", "left", 0, 0, 0, 60), fold("floor", "right", 100, 0, 100, 60), fold("floor", "back", 0, 0, 100, 0), fold("floor", "front", 0, 60, 100, 60)],
);

describe("closeCorners", () => {
  it("lets the long walls of a tray reach over the short ones", () => {
    expect(tray()).toEqual({ floor: [0, 0, 100, 60], left: [-30, 0, 0, 60], right: [100, 0, 130, 60], back: [-2, -30, 102, 0], front: [-2, 60, 102, 90] });
  });

  it("leaves a tray alone whose short walls are drawn longer", () => {
    expect(tray(T)).toEqual({ floor: [0, 0, 100, 60], left: [-30, -2, 0, 62], right: [100, -2, 130, 62], back: [0, -30, 100, 0], front: [0, 60, 100, 90] });
  });

  /** A sleeve of 100 x 30, 80 long, its last side cut with fingers, and closed at the left by an end that hangs on the bottom. */
  const side: Vec2[] = [{ x: 0, y: 100 }, { x: 80, y: 100 }, { x: 80, y: 128 }, { x: 50, y: 128 }, { x: 50, y: 130 }, { x: 20, y: 130 }, { x: 20, y: 128 }, { x: 0, y: 128 }];
  const sleeve = (angle = 90) => close(
    { bottom: rect(0, 0, 80, 100), back: rect(0, -30, 80, 0), top: rect(0, -130, 80, -30), side, end: rect(-30, 0, 0, 100) },
    [fold("bottom", "back", 0, 0, 80, 0), fold("back", "top", 0, -30, 80, -30, angle), fold("bottom", "side", 0, 100, 80, 100), fold("bottom", "end", 0, 0, 0, 100)],
  );

  it("fills the fingers of a sleeve and closes it, with every corner covered once", () => {
    const { bottom, back, top, side: last, end } = sleeve();
    expect(bottom).toEqual([0, 0, 80, 100]);
    expect(top).toEqual([-2, -132, 80, -30]); // over the last side and over the end
    expect(last).toEqual([0, 100, 80, 130]); // no fingers, up to the inside of the top
    expect(end).toEqual([-30, -2, 0, 102]); // over both sides, and under the top
    expect(back).toEqual([0, -30, 80, 0]);
  });

  it("only joins boards that meet when the box is closed", () => {
    expect(sleeve(0).top).toEqual([0, -130, 80, -30]);
  });

  it("keeps a real cut", () => {
    const thumb: Vec2[] = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 8 }, { x: 60, y: 8 }, { x: 60, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }];
    const panels = [{ id: "a", poly: thumb }];
    closeCorners(panels, [], T);
    expect(panels[0]!.poly).toEqual(thumb);
  });
});
