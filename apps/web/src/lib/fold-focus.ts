import { viewToCamera, type ViewSettings } from "@/lib/view-settings";

/**
 * Auto focus of the 3D views: while a box folds, the camera looks at the middle of everything that is shown and steps back as far as it
 * takes to keep it in the picture. The camera itself is moved by `CartonView`; here is how far it steps back, and what that means for
 * the starting view an admin saved.
 */

/** What the camera looks at: the middle of the box as it is folded (mm), and how much further away it is than for the closed box. */
export interface Focus {
  center: [number, number, number];
  back: number;
}
/** The middle of the closed box and its longest side (mm). */
export interface ClosedBox {
  base: [number, number, number];
  r: number;
}

/** What lies open fills about as much of the picture as the closed box does. Less = it fills more of it. */
const ROOM = 0.95;

/** How much further away the camera is than for the closed box. `takes` and `closed` = the box now and closed, corner to corner (mm). */
export const stepBack = (takes: number, closed: number): number => Math.max(1, (takes / Math.max(1, closed)) * ROOM);

/** How far (mm) the camera is from a point, along the way it looks. `at` = what the zoom and shift of the view are measured against. */
function depthOf(v: ViewSettings, at: ClosedBox, point: readonly number[]): number {
  const { position, target } = viewToCamera(v, at.base, at.r);
  const away = position.map((n, i) => n - target[i]!);
  const far = Math.hypot(...away);
  return position.reduce((sum, n, i) => sum + ((n - point[i]!) * away[i]!) / far, 0);
}
const zoomAt = (depth: number, r: number): number => (3 * r) / Math.max(r * 0.3, depth);

/**
 * A starting view is stored with the camera's distance measured from the closed box, as it was before there was auto focus. On screen the
 * view is measured against the box as it is folded in that view. These two go from one to the other: the box is as large on screen as it was
 * when the view was saved, and in the middle (or beside it, when the admin shifted it).
 */
export function shownView(stored: ViewSettings, closed: ClosedBox, f: Focus): ViewSettings {
  return { ...stored, zoom: zoomAt(depthOf(stored, closed, f.center), closed.r * f.back), panX: stored.panX / f.back, panY: stored.panY / f.back, panZ: 0 };
}
export function storedView(shown: ViewSettings, closed: ClosedBox, f: Focus): ViewSettings {
  return { ...shown, zoom: zoomAt(depthOf(shown, { base: f.center, r: closed.r * f.back }, closed.base), closed.r), panX: shown.panX * f.back, panY: shown.panY * f.back, panZ: 0 };
}

/**
 * The zoom on screen of a starting view when the box is folded further or less far than in that view. `stored` and `shown` = its zoom,
 * `open` and `back` = how far the camera steps back in that view and now. A camera close to an open sheet would be too close to the box it
 * becomes, so it goes back to the usual zoom while the box closes.
 */
export function startZoom(stored: number, shown: number, open: number, back: number): number {
  const closed = Math.min(shown, Math.max(1, stored));
  return open <= 1 ? shown : closed + (shown - closed) * Math.min(1, Math.max(0, (back - 1) / (open - 1)));
}
