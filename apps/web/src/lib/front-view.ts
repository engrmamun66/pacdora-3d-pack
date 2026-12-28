import { createImportedGenerator, type FlatDieline } from "@packaging/dieline-engine";
import { modelTurnDeg } from "@packaging/model3d";
import { toFlatDieline } from "@packaging/svg-import";
import { importedStartParams } from "@/lib/imported-start";
import type { StoredGeometry } from "@/lib/template-geometry";
import type { ViewSettings } from "@/lib/view-settings";

/** Degrees the chosen front and the "Turn while folding" setting turn the box of a stored template at a fold amount. */
function turnOf(g: StoredGeometry, progress: number): number {
  if (!g.fold || (!g.fold.frontId && g.fold.turnWhileFolding !== false)) return 0;
  const flat = toFlatDieline(g.dieline, g.roles);
  return modelTurnDeg(createImportedGenerator("view", flat as FlatDieline, g.fold).generate(importedStartParams(flat, g.fold)), progress);
}

/**
 * The saved starting view after the front of the box or "Turn while folding" was changed. The box turned, so the camera
 * turns with it: clients keep seeing the side the admin saved. Null = the view stays as it is (nothing turned, or another
 * base or bottom, which is a new pose).
 */
export function viewAfterTurnChange(view: ViewSettings | null, before: StoredGeometry, after: StoredGeometry): ViewSettings | null {
  const a = before.fold;
  const b = after.fold;
  if (!view || !a || !b || a.rootId !== b.rootId || a.groundId !== b.groundId) return null;
  if (a.frontId === b.frontId && (a.turnWhileFolding ?? true) === (b.turnWhileFolding ?? true)) return null;
  const turn = turnOf(after, view.progress) - turnOf(before, view.progress);
  if (Math.abs(turn) < 0.01) return null;
  const azimuthDeg = Math.round(((((view.azimuthDeg + turn + 180) % 360) + 360) % 360) * 100) / 100 - 180;
  return { ...view, azimuthDeg };
}
