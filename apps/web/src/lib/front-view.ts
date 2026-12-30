import { createImportedGenerator, type DielineGeometry, type FlatDieline, type FoldSetup } from "@packaging/dieline-engine";
import { modelTurnDeg } from "@packaging/model3d";
import { pieceDrawings, toFlatDieline } from "@packaging/svg-import";
import { importedStartParams } from "@/lib/imported-start";
import { drawnBoxOf, rigidBox } from "@/lib/rigid-box";
import { splitSource } from "@/lib/split-sheet";
import type { StoredGeometry } from "@/lib/template-geometry";
import type { ViewSettings } from "@/lib/view-settings";

/** How the box of a stored template folds, and the box itself (made only when it is needed). Null = no 3D. */
function boxOf(g: StoredGeometry): { setup: FoldSetup; geo: () => DielineGeometry } | null {
  if (g.pieces?.length) {
    const { flat, pieces } = splitSource(g.dieline, g.full ?? g.dieline, g.roles, g.pieces, g.referenceStyles);
    if (!pieces) return null;
    const drawn = drawnBoxOf({ flat, pieces });
    const box = rigidBox(pieceDrawings(flat, pieces), drawn.thickness, { setup: g.assembly, drawn: { box: drawn } });
    return box && { setup: box.setup, geo: () => box.geo };
  }
  const { fold } = g;
  if (!fold) return null;
  const flat = toFlatDieline(g.dieline, g.roles);
  return { setup: fold, geo: () => createImportedGenerator("view", flat as FlatDieline, fold).generate(importedStartParams(flat, fold)) };
}

/** Degrees the chosen front and the "Turn while folding" setting turn a box at a fold amount. */
const turnOf = ({ setup, geo }: NonNullable<ReturnType<typeof boxOf>>, progress: number): number => (!setup.frontId && setup.turnWhileFolding !== false ? 0 : modelTurnDeg(geo(), progress));

/**
 * The saved starting view after the front of the box or "Turn while folding" was changed. The box turned, so the camera
 * turns with it: clients keep seeing the side the admin saved. Null = the view stays as it is (nothing turned, or another
 * base or bottom, which is a new pose).
 */
export function viewAfterTurnChange(view: ViewSettings | null, before: StoredGeometry, after: StoredGeometry): ViewSettings | null {
  if (!view) return null;
  const [was, now] = [boxOf(before), boxOf(after)];
  if (!was || !now) return null;
  const [a, b] = [was.setup, now.setup];
  if (a.rootId !== b.rootId || a.groundId !== b.groundId) return null;
  if (a.frontId === b.frontId && (a.turnWhileFolding ?? true) === (b.turnWhileFolding ?? true)) return null;
  const turn = turnOf(now, view.progress) - turnOf(was, view.progress);
  if (Math.abs(turn) < 0.01) return null;
  const azimuthDeg = Math.round(((((view.azimuthDeg + turn + 180) % 360) + 360) % 360) * 100) / 100 - 180;
  return { ...view, azimuthDeg };
}
