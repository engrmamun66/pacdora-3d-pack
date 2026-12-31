import { useCallback, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { foldTree, transformPoint, type DielineGeometry } from "@packaging/dieline-engine";
import { cameraToView, viewToCamera, type ViewSettings } from "@/lib/view-settings";
import type { CartonViewHandle } from "./carton-view";

/** The boards fill about as much of the picture while they lie apart as the closed box does. Less = they fill more of it. */
const ROOM = 0.95;

/** Size (mm) of the closed box: corner to corner, its longest side, and its height as it stands on its base panel. */
function closedSize(geo: DielineGeometry) {
  const world = foldTree(geo.foldTree, { progress: 1 });
  const box = new THREE.Box3();
  for (const q of geo.foldTree.panels) for (const v of q.polygon) box.expandByPoint(new THREE.Vector3().copy(transformPoint(world.get(q.id)!, { x: v.x, y: v.y, z: 0 }) as THREE.Vector3));
  const s = box.getSize(new THREE.Vector3());
  return { across: s.length(), side: Math.max(s.x, s.y, s.z), height: s.z };
}

/** How far the camera stepped back and which way (mm) it moved for boards that lie apart. */
interface Step {
  back: number;
  x: number;
  y: number;
  z: number;
}
const NO_STEP: Step = { back: 1, x: 0, y: 0, z: 0 };

/** The view with step `to` instead of step `from`. `side` = the longest side of the closed box, mm. */
function restep(v: ViewSettings, from: Step, to: Step, side: number): ViewSettings {
  const { position: p, target: t } = viewToCamera(v, [0, 0, 0], side);
  const at: [number, number, number] = [t[0] + to.x - from.x, t[1] + to.y - from.y, t[2] + to.z - from.z];
  const k = to.back / from.back;
  return cameraToView([at[0] + (p[0] - t[0]) * k, at[1] + (p[1] - t[1]) * k, at[2] + (p[2] - t[2]) * k], at, [0, 0, 0], side, v.progress, v.rollDeg);
}

export interface FollowFold {
  /** The starting view, for the fold amount as it is now ("reset camera"). */
  frame: () => void;
  /** The view on screen without that step back: what a template keeps as its starting view, so it is right at every fold amount. */
  own: (onScreen: ViewSettings) => ViewSettings;
  /** Such a view with that step back, as it is on screen for the fold amount now. */
  stepped: (own: ViewSettings) => ViewSettings;
  /** Show such a view. */
  show: (own: ViewSettings) => void;
  /** Before it is turned off while the box folds again: glide to the view without that step back, over `ms`. */
  leave: (ms: number) => void;
}

/**
 * For boxes of several boards. Open, the boards lie next to each other and take much more room than the closed box, so the camera steps
 * back and looks at their middle, and comes closer again while the box closes. A zoom or a shift the person chose is kept on top of it.
 * Off, the camera is left alone and `own` and `show` take the view as it is. A box that is only opened for a while turns it on for that while (`leave`).
 * `held` = what else decides how far the boards lie apart (the folds and parts of `onlyHinges` and `onlyParts`): the camera looks again when it changes.
 */
export function useFollowFold(viewRef: React.RefObject<CartonViewHandle | null>, geo: DielineGeometry | null, progress: number, on: boolean, held: unknown = null, room = ROOM): FollowFold {
  const closed = useMemo(() => (on && geo ? closedSize(geo) : null), [on, geo]);
  /** What was added to the view last time, and the size of the box it was for. */
  const added = useRef(NO_STEP);
  const side = useRef(1);
  const follow = useCallback(() => {
    const view = viewRef.current;
    const model = view?.getModelObject();
    const v = view?.getView();
    if (!closed || !view || !model || !v) return;
    const box = new THREE.Box3().setFromObject(model);
    const c = box.getCenter(new THREE.Vector3());
    const next = { back: Math.max(1, (box.getSize(new THREE.Vector3()).length() / closed.across) * room), x: c.x, y: c.y - closed.height / 2, z: c.z };
    const was = added.current;
    if (Math.abs(next.back - was.back) + Math.abs(next.x - was.x) + Math.abs(next.y - was.y) + Math.abs(next.z - was.z) < 1e-3) return;
    side.current = closed.side;
    added.current = next; // before the camera moves, so whoever is told about the new view can take the step off
    view.setView(restep(v, was, next, closed.side));
  }, [viewRef, closed, room]);
  useEffect(() => {
    if (on) follow();
  }, [on, follow, progress, held]);
  const frame = useCallback(() => {
    viewRef.current?.resetView();
    added.current = NO_STEP;
    if (on) follow();
  }, [viewRef, on, follow]);
  const own = useCallback((v: ViewSettings) => (closed ? restep(v, added.current, NO_STEP, closed.side) : v), [closed]);
  const stepped = useCallback((v: ViewSettings) => (closed ? restep(v, NO_STEP, added.current, closed.side) : v), [closed]);
  const show = useCallback((v: ViewSettings) => viewRef.current?.setView(stepped(v)), [viewRef, stepped]);
  const leave = useCallback((ms: number) => {
    const v = viewRef.current?.getView();
    const was = added.current;
    added.current = NO_STEP;
    if (v && was !== NO_STEP) viewRef.current?.setViewSmooth(restep(v, was, NO_STEP, side.current), ms);
  }, [viewRef]);
  return useMemo(() => ({ frame, own, stepped, show, leave }), [frame, own, stepped, show, leave]);
}
