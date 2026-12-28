import { createImportedGenerator, type FlatDieline } from "@packaging/dieline-engine";
import { frontTurnDeg } from "@packaging/model3d";
import { toFlatDieline } from "@packaging/svg-import";
import { importedStartParams } from "@/lib/imported-start";
import type { StoredGeometry } from "@/lib/template-geometry";
import type { ViewSettings } from "@/lib/view-settings";

/** Degrees the chosen front turns the box of a stored template (0 = no front chosen). */
function frontTurnOf(g: StoredGeometry): number {
  if (!g.fold?.frontId) return 0;
  const flat = toFlatDieline(g.dieline, g.roles);
  return frontTurnDeg(createImportedGenerator("view", flat as FlatDieline, g.fold).generate(importedStartParams(flat, g.fold))) ?? 0;
}

/**
 * The saved starting view after the front of the box was changed. The box turned, so the camera turns with it: clients keep
 * seeing the side the admin saved. Null = the view stays as it is (same front, or another base or bottom, which is a new pose).
 */
export function viewAfterFrontChange(view: ViewSettings | null, before: StoredGeometry, after: StoredGeometry): ViewSettings | null {
  const a = before.fold;
  const b = after.fold;
  if (!view || !a || !b || a.frontId === b.frontId || a.rootId !== b.rootId || a.groundId !== b.groundId) return null;
  const turn = frontTurnOf(after) - frontTurnOf(before);
  if (Math.abs(turn) < 0.01) return null;
  const azimuthDeg = Math.round(((((view.azimuthDeg + turn + 180) % 360) + 360) % 360) * 100) / 100 - 180;
  return { ...view, azimuthDeg };
}
