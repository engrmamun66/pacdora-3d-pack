import * as THREE from "three";
import {
  type DielineGeometry,
  type FoldOptions,
  type Mat4,
  type Vec3,
  PRINTED_NORMAL,
  flatPoint,
  flattenOutline,
  panelOutline,
  foldAngles,
  foldTree,
  insideEdges,
  insideOutline,
  transformDirection,
  transformPoint,
} from "@packaging/dieline-engine";

/** Region of the flat sheet (mm) that the outside texture image covers. */
export interface TextureRect {
  readonly minX: number;
  readonly minY: number;
  readonly width: number;
  readonly height: number;
}

export interface CartonModelOptions extends FoldOptions {
  /** Artwork for the printed (outside) side, laid out in flat dieline space. */
  readonly outsideTexture?: THREE.Texture | null;
  /** Required when `outsideTexture` is given. */
  readonly textureRect?: TextureRect;
  /** Picture for the inside face, laid out in flat dieline space over `textureRect` (also needs `textureRect`). */
  readonly insideTexture?: THREE.Texture | null;
  readonly outsideColor?: THREE.ColorRepresentation;
  /** Colour of the board's cut edge (with a thickness). Default: the outside colour a little darker. */
  readonly boardEdgeColor?: THREE.ColorRepresentation;
  /** Picture of the cut edge (e.g. corrugation), repeated every `edgePitchMm` along the edge; its height is the thickness. */
  readonly boardEdgeTexture?: THREE.Texture | null;
  readonly edgePitchMm?: number;
  /** Hard board wrapped in paper: the outside paper goes around the cut edges, so they look like the outside, and the folds are sharp corners. */
  readonly wrappedEdges?: boolean;
  readonly insideColor?: THREE.ColorRepresentation;
  readonly edgeColor?: THREE.ColorRepresentation;
  /**
   * Visual-only gap (mm) per layer that moves inner flaps (glue, tuck, dust,
   * lock) toward the box centre so they do not z-fight with the panel below.
   * Not part of the engineering geometry.
   */
  readonly layerGap?: number;
  /**
   * Board thickness (mm). The flat dieline is the INSIDE face of the board (folds turn about it, as real board
   * does); the board grows from it toward the printed side, with edge walls, and every fold gets a rounded
   * outside corner of radius = thickness. Flaps are stacked clear of it. Default 0 = paper-thin panels.
   * Visual only: the engineering geometry stays zero-thickness.
   */
  readonly thickness?: number;
  /** How the surface takes the light. Default: plain matt paper. */
  readonly surface?: PaperSurface;
}

/** The surface of the paper: matt or glossy, flat or with fibres that can be felt. Needs `textureRect` for the relief. */
export interface PaperSurface {
  /** Printed side: 0 = mirror, 1 = fully matt. Default 0.75. */
  readonly roughness?: number;
  /** Unprinted side. Default 0.9. */
  readonly insideRoughness?: number;
  /** Gloss of a coated paper, 0 to 1. Default 0. */
  readonly gloss?: number;
  /** Height picture over `textureRect` (its `repeat` sets the real size) and how strong it is. */
  readonly relief?: THREE.Texture | null;
  readonly reliefScale?: number;
}

export interface CartonModel {
  /** Root object, y-up, centred on the closed carton. Add this to a scene. */
  readonly object: THREE.Group;
  /** Closed carton size in mm (x, y, z after the y-up rotation). */
  readonly size: THREE.Vector3;
  /** The panel that lies on the floor at every fold amount. Null: none does (the sheet stands upright), the lowest point rests on the floor. */
  readonly base: CartonBase | null;
}

export interface CartonBase {
  /** Name of the panel's group in `object`. */
  readonly panelId: string;
  /** How far (mm) the open sheet or the closed box reaches under this panel: only that much may lift it off the floor. */
  readonly under: number;
}

/** Visual stacking layer per role: 0 = outer skin, higher = further inside. */
const LAYER: Readonly<Partial<Record<string, number>>> = {
  "glue-flap": 1,
  tuck: 1,
  "dust-flap": 1,
  // Crash-lock bottom: outer flap (0) < glue tab (1) < lock flap (2).
  "lock-flap": 2,
};

/** The fold step at which each panel reaches its place: the latest step among its own hinge and the hinges above it. */
function settleSteps(tree: DielineGeometry["foldTree"]): Map<string, number> {
  const byChild = new Map(tree.hinges.map((h) => [h.childId, h]));
  const out = new Map<string, number>();
  const stepOf = (id: string, seen: Set<string>): number => {
    const known = out.get(id);
    if (known !== undefined) return known;
    const h = byChild.get(id);
    if (!h || seen.has(id)) return 0;
    seen.add(id);
    const v = Math.max(h.foldOrder ?? 0, stepOf(h.parentId, seen));
    out.set(id, v);
    return v;
  };
  for (const p of tree.panels) stepOf(p.id, new Set());
  return out;
}

/** True when the interior of the 2D polygon `a` and the interior of `b` share an area (checked on a grid of sample points). */
function polygonsOverlap(a: readonly { x: number; y: number }[], b: readonly { x: number; y: number }[]): boolean {
  const inside = (pt: { x: number; y: number }, poly: readonly { x: number; y: number }[]) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const p = poly[i]!;
      const q = poly[j]!;
      if (p.y > pt.y !== q.y > pt.y && pt.x < ((q.x - p.x) * (pt.y - p.y)) / (q.y - p.y) + p.x) c = !c;
    }
    return c;
  };
  const xs = a.map((v) => v.x);
  const ys = a.map((v) => v.y);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const w = Math.max(...xs) - x0;
  const h = Math.max(...ys) - y0;
  const N = 9;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const pt = { x: x0 + ((i + 0.5) / N) * w, y: y0 + ((j + 0.5) / N) * h };
      if (inside(pt, a) && inside(pt, b)) return true;
    }
  }
  return false;
}

/**
 * The panels that line the box: the inner half of a double wall (folded flat back over a wall that already stands, so it
 * lies on the wall's inside face), and whatever hangs from it. A glue flap is not one, its role says where it goes.
 */
function liningPanels(geo: DielineGeometry, closed: Map<string, Mat4>, steps: Map<string, number>): { over: Set<string>; all: Set<string> } {
  const { hinges, panels } = geo.foldTree;
  const role = new Map(panels.map((p) => [p.id, p.role]));
  const over = new Set(
    hinges
      .filter((h) => {
        const parent = closed.get(h.parentId);
        const child = closed.get(h.childId);
        if (!parent || !child || role.get(h.childId) === "glue-flap" || (h.foldOrder ?? 0) <= (steps.get(h.parentId) ?? 0)) return false;
        const p = transformDirection(parent, PRINTED_NORMAL);
        const c = transformDirection(child, PRINTED_NORMAL);
        return p.x * c.x + p.y * c.y + p.z * c.z < -0.999;
      })
      .map((h) => h.childId),
  );
  const all = new Set(over);
  for (let size = -1; size !== all.size; ) {
    size = all.size;
    for (const h of hinges) if (all.has(h.parentId)) all.add(h.childId);
  }
  return { over, all };
}

/**
 * The layer of every panel in the closed box: 0 = outer skin, each next one further inside. It starts from the panel's role;
 * panels that end up on top of each other in the same plane are then sorted:
 * - on the same role layer (e.g. flaps that all say "tuck") by fold step: the one folded last stays outermost, the ones folded
 *   before it go one layer further in each;
 * - a lining (see `liningPanels`) goes over the rim into the box, so it covers what was there before it: the wall, and the
 *   side flaps that lie on the wall. Of two linings the later one is further in.
 * Other panels on different role layers (a wall and a flap) are left to their roles.
 */
function panelLayers(geo: DielineGeometry, closed: Map<string, Mat4>, steps: Map<string, number>, lining: ReadonlySet<string>): Map<string, number> {
  const items = geo.foldTree.panels
    .filter((p) => closed.has(p.id))
    .map((p) => {
      const m = closed.get(p.id)!;
      return { id: p.id, layer: LAYER[p.role] ?? 0, step: steps.get(p.id) ?? 0, n: transformDirection(m, PRINTED_NORMAL), pts: p.polygon.map((v) => transformPoint(m, flatPoint(v))) };
    });
  const outside = new Map<string, string[]>(); // panel -> panels in its plane that overlap it and lie further out
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!;
      const b = items[j]!;
      const lined = lining.has(a.id) || lining.has(b.id);
      if (lined ? lining.has(a.id) && lining.has(b.id) && a.step === b.step : a.step === b.step || a.layer !== b.layer) continue;
      const dot = a.n.x * b.n.x + a.n.y * b.n.y + a.n.z * b.n.z;
      if (Math.abs(dot) < 0.999) continue;
      const p = a.pts[0]!;
      const q = b.pts[0]!;
      if (Math.abs((p.x - q.x) * a.n.x + (p.y - q.y) * a.n.y + (p.z - q.z) * a.n.z) > 0.05) continue;
      // Flatten both into the plane: two axes at right angles to the normal.
      const ref: Vec3 = Math.abs(a.n.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
      const u = { x: a.n.y * ref.z - a.n.z * ref.y, y: a.n.z * ref.x - a.n.x * ref.z, z: a.n.x * ref.y - a.n.y * ref.x };
      const ul = Math.hypot(u.x, u.y, u.z) || 1;
      u.x /= ul; u.y /= ul; u.z /= ul;
      const v = { x: a.n.y * u.z - a.n.z * u.y, y: a.n.z * u.x - a.n.x * u.z, z: a.n.x * u.y - a.n.y * u.x };
      const flat = (pts: readonly Vec3[]) => pts.map((t) => ({ x: t.x * u.x + t.y * u.y + t.z * u.z, y: t.x * v.x + t.y * v.y + t.z * v.z }));
      if (!polygonsOverlap(flat(a.pts), flat(b.pts))) continue;
      const [first, last] = a.step < b.step ? [a, b] : [b, a];
      let inner = first;
      if (lining.has(a.id) && lining.has(b.id)) inner = last;
      else if (lined) {
        const [lin, other] = lining.has(a.id) ? [a, b] : [b, a];
        // Only a flap that comes later still goes over the lining; an outer panel (a lid's front) stays outside.
        inner = other.step > lin.step && other.layer > 0 ? other : lin;
      }
      const outer = inner === a ? b : a;
      outside.set(inner.id, [...(outside.get(inner.id) ?? []), outer.id]);
    }
  }
  // A lining is never on layer 0: its board grows into the box, away from the wall it lies on.
  const least = new Map(items.map((it) => [it.id, lining.has(it.id) ? Math.max(1, it.layer) : it.layer]));
  const level = new Map<string, number>();
  const levelOf = (id: string, seen: ReadonlySet<string>): number => {
    const known = level.get(id);
    if (known !== undefined) return known;
    const path = new Set(seen).add(id); // fold steps that contradict each other must not loop
    const v = Math.max(least.get(id)!, ...(outside.get(id) ?? []).filter((o) => !path.has(o)).map((o) => 1 + levelOf(o, path)));
    level.set(id, v);
    return v;
  };
  for (const it of items) levelOf(it.id, new Set());
  return level;
}

/**
 * How far each panel is folded at its own hinge now, against the closed box: 0 (in the plane of its parent) to 1.
 * A flap goes to its layer by as much, so a sheet that is still flat is flat all over, and a flap that is bent the other way
 * first is not moved then. Base panels are not listed.
 */
function foldShares(geo: DielineGeometry, angles: Readonly<Record<string, number>>): Map<string, number> {
  return new Map(geo.foldTree.hinges.map((h) => [h.childId, h.foldAngleDeg === 0 ? 0 : Math.min(1, Math.max(0, (angles[h.id] ?? 0) / h.foldAngleDeg))]));
}

function foldedBounds(geo: DielineGeometry, world: Map<string, Mat4>, turn?: THREE.Quaternion, only?: ReadonlySet<string>) {
  const box = new THREE.Box3();
  for (const p of geo.foldTree.panels) {
    if (only && !only.has(p.id)) continue;
    for (const v of p.inset ? insideOutline(p) : flattenOutline(panelOutline(p))) {
      const q = transformPoint(world.get(p.id)!, flatPoint(v));
      const point = new THREE.Vector3(q.x, q.y, q.z);
      box.expandByPoint(turn ? point.applyQuaternion(turn) : point);
    }
  }
  return box;
}

/**
 * Turn that puts the chosen ground panel flat on the floor, printed side down, starting from the
 * usual "flat frame is y-down" flip so the front keeps facing the viewer. Null if no ground panel is set.
 */
function groundTurn(geo: DielineGeometry, closed: Map<string, Mat4>): THREE.Quaternion | null {
  const id = geo.foldTree.groundId;
  const m = id ? closed.get(id) : undefined;
  if (!m) return null;
  const n = transformDirection(m, PRINTED_NORMAL);
  const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
  const down = new THREE.Vector3(n.x, n.y, n.z).normalize().applyQuaternion(flip);
  return new THREE.Quaternion().setFromUnitVectors(down, new THREE.Vector3(0, -1, 0)).multiply(flip);
}

const UP = new THREE.Vector3(0, 1, 0);

/** How the closed carton stands before a chosen front turns it: on its ground panel, else as described in buildCartonModel. */
function closedStand(geo: DielineGeometry, closed: Map<string, Mat4>): THREE.Quaternion {
  const standUp = (geo.foldTree.parts?.length ?? 0) > 0;
  return groundTurn(geo, closed) ?? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), standUp ? -Math.PI / 2 : Math.PI);
}

/** The turn of a panel itself (its fold, without where it is). */
function panelTurn(m: Mat4): THREE.Quaternion {
  const axis = (x: number, y: number, z: number) => {
    const d = transformDirection(m, { x, y, z });
    return new THREE.Vector3(d.x, d.y, d.z).normalize();
  };
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(axis(1, 0, 0), axis(0, 1, 0), axis(0, 0, 1)));
}

/**
 * The turn that lays the ground panel on the floor at this fold amount (`closedTurn` = the same for the closed box).
 * Null without a ground panel.
 *
 * Following the ground panel as it folds away from the base also swings the box about the vertical. With
 * `turnWhileFolding: false` the ground panel lies exactly as it does in the closed box, so that swing is gone.
 */
function groundTurnNow(geo: DielineGeometry, world: Map<string, Mat4>, closed: Map<string, Mat4>, closedTurn: THREE.Quaternion | null): THREE.Quaternion | null {
  if (!closedTurn) return null;
  const id = geo.foldTree.groundId;
  const now = id ? world.get(id) : undefined;
  const end = id ? closed.get(id) : undefined;
  if (geo.foldTree.turnWhileFolding === false && now && end) return closedTurn.clone().multiply(panelTurn(end)).multiply(panelTurn(now).invert());
  const facing = frontTurn(geo, closed);
  const turn = groundTurn(geo, world);
  if (!turn) return closedTurn;
  return facing === null ? turn : new THREE.Quaternion().setFromAxisAngle(UP, facing).multiply(turn);
}

/** Turn about the vertical (radians) that brings the front panel's printed side to the viewer (+z). Null: none chosen, or it faces up or down. */
function frontTurn(geo: DielineGeometry, closed: Map<string, Mat4>): number | null {
  const m = geo.foldTree.frontId ? closed.get(geo.foldTree.frontId) : undefined;
  if (!m) return null;
  const d = transformDirection(m, PRINTED_NORMAL);
  const n = new THREE.Vector3(d.x, d.y, d.z).normalize().applyQuaternion(closedStand(geo, closed));
  return Math.hypot(n.x, n.z) < 0.1 ? null : -Math.atan2(n.x, n.z);
}

/**
 * How far (degrees about the vertical) the model is turned so that the chosen front panel, or `panelId`, faces the viewer.
 * Null when there is no such panel, or when it faces up or down in the closed box and so cannot be a front.
 */
export function frontTurnDeg(geo: DielineGeometry, panelId = geo.foldTree.frontId): number | null {
  if (!panelId) return null;
  const turn = frontTurn({ ...geo, foldTree: { ...geo.foldTree, frontId: panelId } }, foldTree(geo.foldTree, { progress: 1 }));
  return turn === null ? null : (turn * 180) / Math.PI;
}

/** How the model stands at a fold amount: the turn `buildCartonModel` gives it. */
function standAt(geo: DielineGeometry, progress: number): THREE.Quaternion {
  const closed = foldTree(geo.foldTree, { progress: 1 });
  const facing = frontTurn(geo, closed);
  const stand = closedStand(geo, closed);
  const closedTurn = facing === null ? stand : new THREE.Quaternion().setFromAxisAngle(UP, facing).multiply(stand);
  return groundTurn(geo, closed) ? groundTurnNow(geo, foldTree(geo.foldTree, { progress }), closed, closedTurn)! : closedTurn;
}

/** Degrees about the vertical (-180 to 180) from one way the model stands to another. */
function turnBetween(from: THREE.Quaternion, to: THREE.Quaternion): number {
  const q = to.clone().multiply(from.clone().invert());
  const deg = THREE.MathUtils.radToDeg(2 * Math.atan2(q.y, q.w));
  return deg > 180 ? deg - 360 : deg <= -180 ? deg + 360 : deg;
}

/**
 * How far (degrees about the vertical) the chosen front and `turnWhileFolding: false` turn the model at this fold amount,
 * compared with the same box without them. Seen from below, the open sheet then reads as drawn from this side.
 */
export function modelTurnDeg(geo: DielineGeometry, progress: number): number {
  const { frontId: _front, turnWhileFolding: _turn, ...plain } = geo.foldTree;
  void _front;
  void _turn;
  return turnBetween(standAt({ ...geo, foldTree: plain }, progress), standAt(geo, progress));
}

/** Whether the box turns about the vertical while it folds unless `turnWhileFolding` is false, so that the setting does something. */
export function turnsWhileFolding(geo: DielineGeometry): boolean {
  if (!geo.foldTree.groundId || geo.foldTree.groundId === geo.foldTree.rootId) return false;
  const still = { ...geo, foldTree: { ...geo.foldTree, turnWhileFolding: false } };
  const free = { ...geo, foldTree: { ...geo.foldTree, turnWhileFolding: true } };
  return [0, 0.2, 0.4, 0.6, 0.8].some((p) => Math.abs(turnBetween(standAt(still, p), standAt(free, p))) > 0.5);
}

/**
 * Build a three.js model of the carton from validated dieline geometry.
 * Every panel is a flat polygon placed by the engine's fold transforms; UVs are
 * the panel's own flat-sheet coordinates, so artwork drawn on the 2D dieline
 * appears on exactly the same panel in 3D.
 */
/**
 * The outside of every fold is a rounded corner of radius `board`, centred on the hinge line (which lies on the
 * board's inside face): a strip along the hinge with a sector cap at each end. A stacked flap (moved off its hinge to
 * clear the layer below) is joined by a strip that drifts from the hinge line to the flap's own, so it stays smooth.
 */
type Vec2Like = { readonly x: number; readonly y: number };

/** Radius (mm) of the paper around a sharp corner: just enough to catch the light. */
const PAPER_BEND = 0.35;

/** The points of a fold's outside from the parent's side to the child's, around the hinge, with the way each looks. `psi` = how far it is folded. */
function foldProfile(board: number, psi: number, sharp: boolean): { x: number; y: number; nx: number; ny: number }[] {
  const at = (angle: number) => ({ x: Math.cos(angle), y: Math.sin(angle) });
  const arc = (radius: number, cx: number, cy: number) => {
    const steps = Math.max(2, Math.ceil(Math.abs(psi) / (Math.PI / 16)));
    return Array.from({ length: steps + 1 }, (_, i) => { const d = at((psi * i) / steps); return { x: cx + d.x * radius, y: cy + d.y * radius, nx: d.x, ny: d.y }; });
  };
  // Folded further than this the sharp corner would run off to a spike.
  if (!sharp || Math.abs(psi) > (Math.PI * 2) / 3) return arc(board, 0, 0);
  const bend = Math.min(PAPER_BEND, board / 2);
  const middle = at(psi / 2);
  const off = (board - bend) / Math.cos(psi / 2);
  const [first, last] = [at(0), at(psi)];
  return [{ x: first.x * board, y: first.y * board, nx: first.x, ny: first.y }, ...arc(bend, middle.x * off, middle.y * off), { x: last.x * board, y: last.y * board, nx: last.x, ny: last.y }];
}

/** How far (mm) a point is from the line of a fold. */
const offLine = (p: Vec2Like, { a, b }: { a: Vec2Like; b: Vec2Like }) => Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / (Math.hypot(b.x - a.x, b.y - a.y) || 1);

/** From where to where the edge of a panel runs on this line, in mm from `a` toward `b`. */
function edgeOnLine(poly: readonly Vec2Like[], a: Vec2Like, b: Vec2Like): [number, number] {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const [ux, uy] = [(b.x - a.x) / length, (b.y - a.y) / length];
  const on = poly.filter((p) => Math.abs((p.x - a.x) * uy - (p.y - a.y) * ux) < 0.1).map((p) => (p.x - a.x) * ux + (p.y - a.y) * uy);
  return [Math.min(0, ...on), Math.max(length, ...on)];
}

/**
 * The ends of a wrapped fold. A fold line can be drawn shorter than the edge it is on, and a wall that reaches around the corner of
 * its floor (by one board) takes the fold with it: then the corner where three boards meet is closed.
 */
function foldEnds(h: { a: Vec2Like; b: Vec2Like }, parent: readonly Vec2Like[], child: readonly Vec2Like[], board: number): [Vec2Like, Vec2Like] {
  const length = Math.hypot(h.b.x - h.a.x, h.b.y - h.a.y) || 1;
  const [p, c] = [edgeOnLine(parent, h.a, h.b), edgeOnLine(child, h.a, h.b)];
  const from = Math.max(c[0], Math.max(p[0], c[0]) - board);
  const to = Math.min(c[1], Math.min(p[1], c[1]) + board);
  const at = (d: number) => ({ x: h.a.x + ((h.b.x - h.a.x) * d) / length, y: h.a.y + ((h.b.y - h.a.y) * d) / length });
  return [at(from), at(to)];
}

function addRoundedFolds(
  inner: THREE.Group,
  geo: DielineGeometry,
  world: Map<string, Mat4>,
  angles: Readonly<Record<string, number>>,
  board: number,
  color: THREE.ColorRepresentation,
  rect: TextureRect | null,
  face: THREE.MeshStandardMaterial,
  sharp: boolean,
): void {
  // The rounded corner looks like the board next to it: same picture (sampled along the hinge line, so the colour runs on
  // without a seam), else the same colour.
  const mat = face.clone();
  mat.color.set(face.map ? 0xffffff : color);
  mat.side = THREE.DoubleSide;
  const uvAt = (x: number, y: number): [number, number] => (rect ? [(x - rect.minX) / rect.width, 1 - (y - rect.minY) / rect.height] : [0, 0]);
  const panels = new Map(geo.foldTree.panels.map((p) => [p.id, p]));
  for (const h of geo.foldTree.hinges) {
    const parent = panels.get(h.parentId);
    const child = panels.get(h.childId);
    // Cut at a slant, turning about its outside: the boards themselves meet in the corner.
    if (h.depth) continue;
    const mP = world.get(h.parentId);
    const mC = world.get(h.childId);
    if (!parent || !child || !mP || !mC) continue;
    const vec3 = (m: Mat4, p: Vec2Like) => {
      const q = transformPoint(m, { x: p.x, y: p.y, z: 0 });
      return new THREE.Vector3(q.x, q.y, q.z);
    };
    const [ha, hb] = sharp ? foldEnds(h, parent.polygon, child.polygon, board) : [h.a, h.b];
    const A = vec3(mP, ha);
    const B = vec3(mP, hb);
    // A stacked flap was moved off its hinge to clear the layer below: the strip drifts from the parent's hinge line to the flap's own.
    const A2 = vec3(mC, ha).sub(A);
    const B2 = vec3(mC, hb).sub(B);
    const axis = B.clone().sub(A);
    if (axis.length() < 1e-9) continue;
    axis.normalize();
    const nP = new THREE.Vector3(...(Object.values(transformDirection(mP, PRINTED_NORMAL)) as [number, number, number]));
    const nC = new THREE.Vector3(...(Object.values(transformDirection(mC, PRINTED_NORMAL)) as [number, number, number]));
    let psi = Math.atan2(axis.dot(new THREE.Vector3().crossVectors(nP, nC)), nP.dot(nC));
    if (Math.abs(psi) > Math.PI - 1e-4) {
      // A full fold back: which way it turned follows the side of the hinge the child lies on.
      const dx = h.b.x - h.a.x;
      const dy = h.b.y - h.a.y;
      const cx = child.polygon.reduce((a, q) => a + q.x, 0) / child.polygon.length - h.a.x;
      const cy = child.polygon.reduce((a, q) => a + q.y, 0) / child.polygon.length - h.a.y;
      psi = Math.sign(dx * cy - dy * cx) * Math.sign(angles[h.id] || h.foldAngleDeg || 1) * Math.PI;
    }
    if (Math.abs(psi) < 0.02) continue;
    const profile = foldProfile(board, psi, sharp);
    const steps = profile.length - 1;
    const around = new THREE.Vector3().crossVectors(axis, nP);
    const turned = (x: number, y: number) => nP.clone().multiplyScalar(x).addScaledVector(around, y);
    const rims = profile.map((q) => turned(q.x, q.y));
    // How far around the corner each point is, as the paper runs.
    const run = profile.map((q, i) => (i === 0 ? 0 : Math.hypot(q.x - profile[i - 1]!.x, q.y - profile[i - 1]!.y)));
    run.forEach((_, i) => { if (i > 0) run[i]! += run[i - 1]!; });
    const part = (i: number) => (sharp ? run[i]! / run[steps]! : i / steps);
    const arc = sharp ? run[steps]! : board * Math.abs(psi);
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    // The picture runs on around the corner: the strip samples the flat sheet from the parent's side of the hinge to the child's,
    // over the length of the outside.
    const hx = h.b.x - h.a.x;
    const hy = h.b.y - h.a.y;
    const hl = Math.hypot(hx, hy) || 1;
    let nfx = -hy / hl;
    let nfy = hx / hl;
    const cc = child.polygon.reduce((acc, q) => ({ x: acc.x + q.x / child.polygon.length, y: acc.y + q.y / child.polygon.length }), { x: 0, y: 0 });
    if ((cc.x - h.a.x) * nfx + (cc.y - h.a.y) * nfy < 0) {
      nfx = -nfx;
      nfy = -nfy;
    }
    const uvOf = (end: Vec2Like, k: number) => uvAt(end.x + nfx * (k - 0.5) * arc, end.y + nfy * (k - 0.5) * arc);
    for (let i = 0; i <= steps; i++) {
      const k = part(i);
      const r = rims[i]!;
      const a = A.clone().addScaledVector(A2, k).add(r);
      const b = B.clone().addScaledVector(B2, k).add(r);
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      uv.push(...uvOf(ha, k), ...uvOf(hb, k));
      if (i > 0) {
        const o = (i - 1) * 2;
        idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      }
    }
    // Sector caps: a fan from the hinge line to the rim, at each end.
    for (const [end, drift, flat] of [[A, A2, ha], [B, B2, hb]] as const) {
      const c = pos.length / 3;
      const mid = end.clone().addScaledVector(drift, 0.5);
      pos.push(mid.x, mid.y, mid.z);
      uv.push(...uvOf(flat, 0.5));
      for (let i = 0; i <= steps; i++) {
        const k = part(i);
        const r = end.clone().addScaledVector(drift, k).add(rims[i]!);
        pos.push(r.x, r.y, r.z);
        uv.push(...uvOf(flat, k));
      }
      for (let i = 0; i < steps; i++) idx.push(c, c + 1 + i, c + 2 + i);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    if (sharp) {
      // Flat up to the bend: each point looks where its part of the profile looks, on the side the triangles are drawn from.
      const normal = g.getAttribute("normal");
      profile.forEach((q, i) => {
        const n = turned(q.nx, q.ny);
        for (const v of [2 * i, 2 * i + 1]) {
          const side = Math.sign(n.x * normal.getX(v) + n.y * normal.getY(v) + n.z * normal.getZ(v)) || 1;
          normal.setXYZ(v, n.x * side, n.y * side, n.z * side);
        }
      });
    }
    const mesh = new THREE.Mesh(g, mat);
    // The faces next to it are drawn into the shadows from their inside, one board deeper. A sharp fold in them would shade its own flat sides.
    mesh.castShadow = !sharp;
    mesh.receiveShadow = true;
    mesh.name = `fold-${h.id}`;
    inner.add(mesh);
  }
}

/** The panels of the main body: every panel reachable from the root without going into an extra part. */
function mainBodyPanels(tree: DielineGeometry["foldTree"]): Set<string> {
  const partRoots = new Set((tree.parts ?? []).map((q) => q.rootId));
  const main = new Set<string>([tree.rootId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const h of tree.hinges) {
      if (main.has(h.parentId) && !main.has(h.childId) && !partRoots.has(h.childId)) {
        main.add(h.childId);
        grew = true;
      }
    }
  }
  return main;
}

/** The panel that lies on the floor: the ground panel, else (a box with extra parts stands on its base) the main base. */
function restingBase(geo: DielineGeometry, closed: Map<string, Mat4>): CartonBase | null {
  const tree = geo.foldTree;
  const panelId = tree.groundId && closed.has(tree.groundId) ? tree.groundId : (tree.parts?.length ?? 0) > 0 ? tree.rootId : null;
  if (panelId === null) return null;
  const only = new Set([panelId]);
  const under = [foldTree(tree, { progress: 0 }), closed].map((world) => {
    const turn = tree.groundId === panelId ? groundTurn(geo, world)! : closedStand(geo, closed);
    return foldedBounds(geo, world, turn, only).min.y - foldedBounds(geo, world, turn).min.y;
  });
  return { panelId, under: Math.max(0, ...under) };
}

export function buildCartonModel(geo: DielineGeometry, opts: CartonModelOptions = {}): CartonModel {
  if ((opts.outsideTexture || opts.insideTexture) && !opts.textureRect) throw new Error("textureRect is required with outsideTexture or insideTexture");
  const world = foldTree(geo.foldTree, opts);
  // Centre on the CLOSED carton so the model does not jump while animating.
  const closedWorld = foldTree(geo.foldTree, { progress: 1 });
  const closedBox = foldedBounds(geo, closedWorld);
  const centre = closedBox.getCenter(new THREE.Vector3());
  const flatSize = closedBox.getSize(new THREE.Vector3());
  // A chosen ground panel decides which way is down. Otherwise, with extra parts (a lid on a box) the
  // parts are stacked along the sheet's normal, so that is "up": the model stands on its base.
  // Without parts the sheet's own y axis is up, as always.
  // A chosen front then turns the standing box about the vertical, by the same amount at every fold amount.
  const facing = frontTurn(geo, closedWorld);
  const yaw = facing === null ? null : new THREE.Quaternion().setFromAxisAngle(UP, facing);
  const faced = (q: THREE.Quaternion | null) => (q && yaw ? yaw.clone().multiply(q) : q);
  const closedTurn = faced(groundTurn(geo, closedWorld));
  const turnedBox = closedTurn ? foldedBounds(geo, closedWorld, closedTurn) : null;
  // The ground panel is what lies on the floor at every fold amount, so the turn follows where it is NOW. When it is the
  // base nothing changes; when it is another panel the flat sheet still lies on the floor (it is not hung from the closed box).
  const turn = groundTurnNow(geo, world, closedWorld, closedTurn);
  const standUp = !turn && (geo.foldTree.parts?.length ?? 0) > 0;
  const facedBox = turnedBox ?? (yaw ? foldedBounds(geo, closedWorld, faced(closedStand(geo, closedWorld))!) : null);
  const sizeFlat = facedBox ? facedBox.getSize(new THREE.Vector3()) : standUp ? new THREE.Vector3(flatSize.x, flatSize.z, flatSize.y) : flatSize;
  const board = Number.isFinite(opts.thickness) && (opts.thickness as number) > 0 ? (opts.thickness as number) : 0;
  const layerGap = opts.layerGap ?? 0.3;
  const steps = settleSteps(geo.foldTree);
  const lining = liningPanels(geo, closedWorld, steps);
  const layers = panelLayers(geo, closedWorld, steps, lining.all);
  const angles = foldAngles(geo.foldTree, opts);
  const shares = foldShares(geo, angles);
  // The board sits outside the dieline's (inside-face) plane on every side.
  const size = sizeFlat.clone().addScalar(2 * board);
  const rect = opts.textureRect;

  const paper = opts.surface ?? {};
  const relief = rect && paper.relief ? { bumpMap: paper.relief, bumpScale: paper.reliefScale ?? 1 } : {};
  const outsideLook = {
    color: opts.outsideColor ?? 0xffffff,
    map: opts.outsideTexture ?? null,
    roughness: paper.roughness ?? 0.75,
    metalness: 0,
    side: THREE.BackSide, // printed side faces -z in the flat frame
    ...relief,
  };
  // Gloss is a clear coat over the print; only then the heavier material is worth it.
  const outsideMat = paper.gloss ? new THREE.MeshPhysicalMaterial({ ...outsideLook, clearcoat: paper.gloss, clearcoatRoughness: 0.28 }) : new THREE.MeshStandardMaterial(outsideLook);
  const insideMat = new THREE.MeshStandardMaterial({
    color: opts.insideTexture ? 0xffffff : (opts.insideColor ?? 0xc8a97e),
    map: opts.insideTexture ?? null,
    roughness: paper.insideRoughness ?? 0.9,
    metalness: 0,
    side: THREE.FrontSide,
    ...relief,
  });
  const edgeMat = new THREE.LineBasicMaterial({ color: opts.edgeColor ?? 0x444444 });
  // The cut edge of the board (only with a thickness).
  const edgeTexture = opts.boardEdgeTexture ?? null;
  if (edgeTexture) edgeTexture.wrapS = THREE.RepeatWrapping;
  const edgePitch = opts.edgePitchMm && opts.edgePitchMm > 0 ? opts.edgePitchMm : 8;
  const wrapped = Boolean(opts.wrappedEdges);
  const wallMat = wrapped ? outsideMat.clone() : new THREE.MeshStandardMaterial({
    color: edgeTexture ? 0xffffff : opts.boardEdgeColor ?? new THREE.Color(opts.outsideTexture ? (opts.insideColor ?? 0xc8a97e) : (opts.outsideColor ?? 0xffffff)).multiplyScalar(0.9),
    map: edgeTexture,
    roughness: 0.95,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  wallMat.side = THREE.DoubleSide;
  const grooveMat = insideMat.clone();
  grooveMat.side = THREE.DoubleSide;

  const inner = new THREE.Group();
  if (turn && closedTurn && turnedBox) {
    // Centre the turned carton on the closed box, with the ground panel held where it sits in the closed box.
    const anchor = (w: Map<string, Mat4>, q: THREE.Quaternion) => {
      const id = geo.foldTree.groundId;
      const panel = geo.foldTree.panels.find((x) => x.id === id);
      const m = id ? w.get(id) : undefined;
      if (!panel || !m) return null;
      const pts = panel.polygon.map((v) => transformPoint(m, flatPoint(v)));
      const mean = pts.reduce<THREE.Vector3>((a, t) => a.add(new THREE.Vector3(t.x, t.y, t.z)), new THREE.Vector3()).divideScalar(Math.max(1, pts.length));
      return mean.applyQuaternion(q);
    };
    const now = anchor(world, turn);
    const closed = anchor(closedWorld, closedTurn);
    const want = closed ? closed.sub(turnedBox.getCenter(new THREE.Vector3())) : turnedBox.getCenter(new THREE.Vector3()).negate();
    const offset = now ? want.sub(now) : turnedBox.getCenter(new THREE.Vector3()).negate();
    const c = offset.applyQuaternion(turn.clone().invert());
    inner.position.set(c.x, c.y, c.z);
  } else {
    // With extra parts (a lid) the MAIN BODY sits at the middle of the grid, at every fold amount, not the middle of the body and the parts together.
    // Height stays with the whole box; the viewer rests the model on the floor itself.
    let at = centre;
    if ((geo.foldTree.parts?.length ?? 0) > 0) {
      const mainBox = foldedBounds(geo, closedWorld, undefined, mainBodyPanels(geo.foldTree));
      if (!mainBox.isEmpty()) {
        const mc = mainBox.getCenter(new THREE.Vector3());
        at = new THREE.Vector3(mc.x, mc.y, centre.z);
      }
    }
    inner.position.set(-at.x, -at.y, -at.z);
  }

  /** Where each panel finally stands (its fold, plus the shift of a stacked flap), for the rounded folds. */
  const placed = new Map<string, Mat4>();
  for (const panel of geo.foldTree.panels) {
    const outline = flattenOutline(panelOutline(panel), 0.05); // arcs as fine polylines for display
    const shape = new THREE.Shape(outline.map((v) => new THREE.Vector2(v.x, v.y)));
    // Window holes: the shape has real holes, so the box can be seen through them.
    const holes = (panel.holes ?? []).filter((h) => h.length >= 3);
    for (const h of holes) shape.holes.push(new THREE.Path(h.map((v) => new THREE.Vector2(v.x, v.y))));
    const faceOf = (of: THREE.Shape) => {
      const geom = new THREE.ShapeGeometry(of);
      const pos = geom.getAttribute("position");
      const uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        uv[i * 2] = rect ? (x - rect.minX) / rect.width : 0;
        uv[i * 2 + 1] = rect ? 1 - (y - rect.minY) / rect.height : 0; // image rows go down, v goes up
      }
      geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      return geom;
    };
    // A hard board can be cut at a slant: then its inside face is smaller.
    const slants = board > 0 ? insideEdges(panel) : null;
    const innerShape = slants ? new THREE.Shape(insideOutline(panel).map((v) => new THREE.Vector2(v.x, v.y))) : shape;
    if (slants) innerShape.holes.push(...shape.holes);

    const outside = new THREE.Mesh(faceOf(shape), outsideMat);
    const insideMesh = new THREE.Mesh(slants ? faceOf(innerShape) : outside.geometry, insideMat);
    // With a thickness the dieline is the inside face; the printed face sits one board thickness outside it.
    if (board > 0) outside.position.z = -board;
    outside.castShadow = insideMesh.castShadow = true;
    outside.receiveShadow = insideMesh.receiveShadow = true;
    const edges = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(outline.map((v) => new THREE.Vector3(v.x, v.y, 0))),
      edgeMat,
    );

    const m = world.get(panel.id)!;
    const matrix = new THREE.Matrix4().fromArray(m as number[]);
    const layer = layers.get(panel.id) ?? 0;
    if (layer > 0 && layerGap + board > 0) {
      // Push the flap toward the box centre along its own normal, so it stacks on the layer below.
      const n: Vec3 = transformDirection(m, PRINTED_NORMAL);
      const c = panel.polygon.reduce<Vec3>(
        (acc, v) => {
          const q = transformPoint(m, flatPoint(v));
          const k = panel.polygon.length;
          return { x: acc.x + q.x / k, y: acc.y + q.y / k, z: acc.z + q.z / k };
        },
        { x: 0, y: 0, z: 0 },
      );
      const toCentre = (centre.x - c.x) * n.x + (centre.y - c.y) * n.y + (centre.z - c.z) * n.z;
      // The inner half of a double wall always lies on the side its print looks to, also in a box that closes flat.
      const toward = lining.over.has(panel.id) ? 1 : Math.sign(toCentre);
      // Distance of the flap's board from the layer below: a small gap per layer plus the boards between.
      const d = layerGap * layer + board * (layer - 1);
      // The board grows from the flap's plane toward the printed normal. Facing the centre, it grows toward the
      // centre already; facing away, it grows toward the wall, so the plane moves one thickness further in.
      const s = toward * (d + (toward < 0 ? board : 0)) * (shares.get(panel.id) ?? 1);
      matrix.premultiply(new THREE.Matrix4().makeTranslation(n.x * s, n.y * s, n.z * s));
    }

    placed.set(panel.id, matrix.elements.slice() as Mat4);
    const g = new THREE.Group();
    g.name = panel.id;
    g.matrixAutoUpdate = false;
    g.matrix.copy(matrix);
    // With a real thickness the board's own silhouette shows the edge; the thin dark outline only belongs to paper-thin panels.
    g.add(outside, insideMesh);
    if (board === 0) g.add(edges);
    if (board > 0) {
      // Walls along the outline, from the printed face to the inside face (each edge has its own vertices: its picture runs along it).
      const wall: number[] = [];
      const wallUv: number[] = [];
      const idx: number[] = [];
      // The slants at a fold, seen while the box is open: the paper of the inside is over them.
      const groove: number[] = [];
      const grooveUv: number[] = [];
      const atFold = (a: Vec2Like, b: Vec2Like) => geo.foldTree.hinges.some((h) => h.depth && (h.parentId === panel.id || h.childId === panel.id) && [a, b].every((p) => offLine(p, h) < 0.15));
      let run = 0;
      // The outline, and the edge of each hole (the board's cut edge shows there too).
      for (const loop of [outline, ...holes]) {
      run = 0;
      // Which way is out, seen along the outline: the paper goes on there, over the edge.
      const out = Math.sign(loop.reduce((a, v, i) => a + v.x * loop[(i + 1) % loop.length]!.y - loop[(i + 1) % loop.length]!.x * v.y, 0)) * (loop === outline ? 1 : -1);
      loop.forEach((v, i) => {
        const w = loop[(i + 1) % loop.length]!;
        const len = Math.hypot(w.x - v.x, w.y - v.y);
        const own = loop === outline ? slants?.[i] : undefined;
        const [v0, w0] = own ? [own.from, own.to] : [v, w];
        // A straight edge that is slanted in one part only has a step there.
        const next = loop === outline ? slants?.[(i + 1) % loop.length] : undefined;
        if (next && Math.hypot(next.from.x - w0.x, next.from.y - w0.y) > 1e-6) {
          const d = wall.length / 3;
          wall.push(w.x, w.y, -board, w0.x, w0.y, 0, next.from.x, next.from.y, 0);
          for (const p of [w, w0, next.from]) wallUv.push(...(wrapped && rect ? [(p.x - rect.minX) / rect.width, 1 - (p.y - rect.minY) / rect.height] : [run / edgePitch, 0]));
          idx.push(d, d + 1, d + 2);
        }
        if (own && (panel.inset![i] ?? 0) > 0 && atFold(v, w)) {
          for (const [p, z] of [[v, -board], [v0, 0], [w, -board], [v0, 0], [w0, 0], [w, -board]] as const) {
            groove.push(p.x, p.y, z);
            if (rect) grooveUv.push((p.x - rect.minX) / rect.width, 1 - (p.y - rect.minY) / rect.height);
            else grooveUv.push(0, 0);
          }
          return;
        }
        const c = wall.length / 3;
        wall.push(v.x, v.y, -board, v0.x, v0.y, 0, w.x, w.y, -board, w0.x, w0.y, 0);
        if (wrapped && rect) {
          const [ox, oy] = len > 0 ? [((w.y - v.y) / len) * out * board, (-(w.x - v.x) / len) * out * board] : [0, 0];
          for (const p of [v, { x: v.x + ox, y: v.y + oy }, w, { x: w.x + ox, y: w.y + oy }]) wallUv.push((p.x - rect.minX) / rect.width, 1 - (p.y - rect.minY) / rect.height);
        } else wallUv.push(run / edgePitch, 0, run / edgePitch, 1, (run + len) / edgePitch, 0, (run + len) / edgePitch, 1);
        idx.push(c, c + 1, c + 2, c + 1, c + 3, c + 2);
        run += len;
      });
      }
      const wallGeom = new THREE.BufferGeometry();
      wallGeom.setAttribute("position", new THREE.Float32BufferAttribute(wall, 3));
      wallGeom.setAttribute("uv", new THREE.Float32BufferAttribute(wallUv, 2));
      wallGeom.setIndex(idx);
      wallGeom.computeVertexNormals();
      const wallMesh = new THREE.Mesh(wallGeom, wallMat);
      wallMesh.castShadow = !wrapped; // as for the sharp folds
      wallMesh.receiveShadow = true;
      g.add(wallMesh);
      if (groove.length > 0) {
        const grooveGeom = new THREE.BufferGeometry();
        grooveGeom.setAttribute("position", new THREE.Float32BufferAttribute(groove, 3));
        grooveGeom.setAttribute("uv", new THREE.Float32BufferAttribute(grooveUv, 2));
        grooveGeom.computeVertexNormals();
        const mesh = new THREE.Mesh(grooveGeom, grooveMat);
        mesh.receiveShadow = true;
        g.add(mesh);
      }
    }
    inner.add(g);
  }

  if (board > 0) addRoundedFolds(inner, geo, placed, angles, board, opts.outsideColor ?? 0xffffff, rect ?? null, outsideMat, Boolean(opts.wrappedEdges));

  const object = new THREE.Group();
  object.name = "carton";
  // Flat frame is y-down. Make it y-up with the print facing +z, or (with parts) stand it on its base.
  if (turn) object.quaternion.copy(turn);
  else if (yaw) object.quaternion.copy(faced(closedStand(geo, closedWorld))!);
  else object.rotation.x = standUp ? -Math.PI / 2 : Math.PI;
  object.add(inner);
  // The turn the model was built with, so a viewer that re-aims the object (a layout) can keep it standing the right way up.
  object.userData.stand = object.quaternion.clone();
  return { object, size, base: restingBase(geo, closedWorld) };
}

/** Free GPU resources of a model built by buildCartonModel. */
export function disposeCartonModel(model: CartonModel): void {
  const materials = new Set<THREE.Material>();
  model.object.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
      o.geometry.dispose();
      const m = o.material;
      (Array.isArray(m) ? m : [m]).forEach((x) => materials.add(x));
    }
  });
  materials.forEach((m) => m.dispose());
}
