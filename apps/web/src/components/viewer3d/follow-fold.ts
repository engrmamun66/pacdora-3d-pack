import { useCallback, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { foldTree, transformPoint, type DielineGeometry } from "@packaging/dieline-engine";
import { cameraToView, viewToCamera } from "@/lib/view-settings";
import type { CartonViewHandle } from "./carton-view";

/** The boards fill about as much of the picture while they lie apart as the closed box does. */
const ROOM = 0.95;

/** Size (mm) of the closed box: corner to corner, its longest side, and its height as it stands on its base panel. */
function closedSize(geo: DielineGeometry) {
  const world = foldTree(geo.foldTree, { progress: 1 });
  const box = new THREE.Box3();
  for (const q of geo.foldTree.panels) for (const v of q.polygon) box.expandByPoint(new THREE.Vector3().copy(transformPoint(world.get(q.id)!, { x: v.x, y: v.y, z: 0 }) as THREE.Vector3));
  const s = box.getSize(new THREE.Vector3());
  return { across: s.length(), side: Math.max(s.x, s.y, s.z), height: s.z };
}

/**
 * For boxes of several boards. Open, the boards lie next to each other and take much more room than the closed box, so the camera steps
 * back and looks at their middle, and comes closer again while the box closes. A zoom or a shift the person chose is kept on top of it.
 * Returns the standard view for the fold amount as it is now ("reset camera").
 */
export function useFollowFold(viewRef: React.RefObject<CartonViewHandle | null>, geo: DielineGeometry | null, progress: number, on: boolean): () => void {
  const closed = useMemo(() => (on && geo ? closedSize(geo) : null), [on, geo]);
  /** What was added to the view last time. */
  const added = useRef({ back: 1, x: 0, y: 0, z: 0 });
  const follow = useCallback(() => {
    const view = viewRef.current;
    const model = view?.getModelObject();
    const v = view?.getView();
    if (!closed || !view || !model || !v) return;
    const box = new THREE.Box3().setFromObject(model);
    const c = box.getCenter(new THREE.Vector3());
    const next = { back: Math.max(1, (box.getSize(new THREE.Vector3()).length() / closed.across) * ROOM), x: c.x, y: c.y - closed.height / 2, z: c.z };
    const was = added.current;
    if (Math.abs(next.back - was.back) + Math.abs(next.x - was.x) + Math.abs(next.y - was.y) + Math.abs(next.z - was.z) < 1e-3) return;
    const { position: p, target: t } = viewToCamera(v, [0, 0, 0], closed.side);
    const to = [t[0] + next.x - was.x, t[1] + next.y - was.y, t[2] + next.z - was.z] as const;
    const k = next.back / was.back;
    view.setView(cameraToView([to[0] + (p[0] - t[0]) * k, to[1] + (p[1] - t[1]) * k, to[2] + (p[2] - t[2]) * k], [...to], [0, 0, 0], closed.side, v.progress, v.rollDeg));
    added.current = next;
  }, [viewRef, closed]);
  useEffect(() => {
    if (on) follow();
  }, [on, follow, progress]);
  return useCallback(() => {
    viewRef.current?.resetView();
    added.current = { back: 1, x: 0, y: 0, z: 0 };
    if (on) follow();
  }, [viewRef, on, follow]);
}
