import type { Vec2 } from "../primitives/vec2";
import type { FoldTree, PartPlacement, PartRest } from "./types";

/**
 * 3D folding of a fold tree. Pure math, no rendering library.
 *
 * Frame: the flat sheet lies in the plane z = 0 using the SAME x/y as the
 * dieline (mm, x right, y down). With a right-handed frame this makes +z point
 * away from a viewer who sees the printed side (exactly like looking at the
 * SVG on screen). The printed side therefore faces -z, and folding moves child
 * panels toward +z so the unprinted faces come together and the print ends up
 * outside. Renderers that want y-up apply a fixed 180 degree rotation about x.
 */

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** 4x4 matrix, column-major (same layout as three.js Matrix4.fromArray). */
export type Mat4 = readonly number[];

export const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + row]! * b[col * 4 + k]!;
      out[col * 4 + row] = s;
    }
  }
  return out;
}

export const translation = (x: number, y: number, z: number): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

/** Rotation by `angle` radians about unit axis `u` through the origin (Rodrigues). */
export function axisAngle(u: Vec3, angle: number): Mat4 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  const { x, y, z } = u;
  return [
    t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0,
    t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0,
    t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0,
    0, 0, 0, 1,
  ];
}

export function transformPoint(m: Mat4, p: Vec3): Vec3 {
  return {
    x: m[0]! * p.x + m[4]! * p.y + m[8]! * p.z + m[12]!,
    y: m[1]! * p.x + m[5]! * p.y + m[9]! * p.z + m[13]!,
    z: m[2]! * p.x + m[6]! * p.y + m[10]! * p.z + m[14]!,
  };
}

export function transformDirection(m: Mat4, d: Vec3): Vec3 {
  return {
    x: m[0]! * d.x + m[4]! * d.y + m[8]! * d.z,
    y: m[1]! * d.x + m[5]! * d.y + m[9]! * d.z,
    z: m[2]! * d.x + m[6]! * d.y + m[10]! * d.z,
  };
}

export const flatPoint = (p: Vec2): Vec3 => ({ x: p.x, y: p.y, z: 0 });

/** Normal of the printed side in the flat frame (faces the viewer, i.e. -z). */
export const PRINTED_NORMAL: Vec3 = { x: 0, y: 0, z: -1 };

export interface FoldOptions {
  /** 0 = flat, 1 = fully closed (each hinge at its foldAngleDeg). Default 1. */
  readonly progress?: number;
  /** Optional per-hinge progress override (0..1). If absent and `progress` is given, hinges with a foldOrder are staged. */
  readonly hingeProgress?: Readonly<Record<string, number>>;
  /**
   * Only these hinges fold (at `progress` 1 they are at their full angle); every other hinge stays flat, and the steps are
   * shared out over these hinges alone. While a hinge is held flat like this, extra parts stay where the sheet has them.
   * Absent = every hinge folds.
   */
  readonly onlyHinges?: readonly string[];
  /**
   * Together with `onlyHinges`: of the parts with an exact place (`rest`), only these (by their base panel) go there; the others
   * stay where the sheet has them. Their steps count with those of the listed hinges. Absent = none of them, while a hinge is held flat.
   */
  readonly onlyParts?: readonly string[];
}

/** What takes part in the fold when not everything does. */
interface Only {
  readonly hinges: ReadonlySet<string>;
  /** Base panels of the parts that go to their place. */
  readonly parts: ReadonlySet<string>;
}

/** The hinges of every piece: the main body first, then each extra part. */
function pieceHingeGroups(tree: FoldTree): { rootId: string; hinges: FoldTree["hinges"] }[] {
  const childrenOf = new Map<string, FoldTree["hinges"][number][]>();
  for (const h of tree.hinges) {
    const list = childrenOf.get(h.parentId) ?? [];
    list.push(h);
    childrenOf.set(h.parentId, list);
  }
  const roots = [tree.rootId, ...(tree.parts ?? []).map((q) => q.rootId)];
  return roots.map((rootId) => {
    const hinges: FoldTree["hinges"][number][] = [];
    const seen = new Set([rootId]);
    const queue = [rootId];
    for (let i = 0; i < queue.length; i++) {
      for (const h of childrenOf.get(queue[i]!) ?? []) {
        if (seen.has(h.childId)) continue;
        seen.add(h.childId);
        hinges.push(h);
        queue.push(h.childId);
      }
    }
    return { rootId, hinges };
  });
}

/**
 * When each piece folds. Pieces share the whole fold by default (their step numbers say what comes first); a part with
 * timing "after" starts when the piece before it has finished, whatever its numbers. Returns, per piece, the window [from, to] of the whole fold (0..1).
 */
export function foldWindows(tree: FoldTree): Map<string, { from: number; to: number }> {
  return windowsOf(tree, () => true);
}

/** foldWindows, with time only for the pieces that fold (the others get the whole fold, which they do not use). */
function windowsOf(tree: FoldTree, folds: (rootId: string) => boolean): Map<string, { from: number; to: number }> {
  const parts = tree.parts ?? [];
  const group = new Map<string, number>([[tree.rootId, 0]]);
  let g = 0;
  for (const q of parts) {
    if (q.timing === "after") g += 1;
    group.set(q.rootId, g);
  }
  const used = [...new Set([...group].filter(([root]) => folds(root)).map(([, k]) => k))].sort((a, b) => a - b);
  const n = used.length;
  return new Map(
    [...group].map(([root, k]) => {
      const at = used.indexOf(k);
      return [root, at < 0 ? { from: 0, to: 1 } : { from: at / n, to: (at + 1) / n }];
    }),
  );
}

/** The numbers of the fold steps some hinges use, and those of the parts that move among them (`moves`), lowest first. */
const stepsOf = (hinges: FoldTree["hinges"], moves: readonly number[] = []) =>
  [...new Set([...hinges.flatMap((h) => [...(h.earlier ?? []).map((f) => f.order), h.foldOrder]).filter((o): o is number => typeof o === "number" && Number.isFinite(o)), ...moves])].sort((a, b) => a - b);

/** Without any step number everything folds at the same time. */
const hasSteps = (tree: FoldTree) => tree.hinges.some((h) => typeof h.foldOrder === "number" && Number.isFinite(h.foldOrder));

/**
 * How far every fold of every hinge is (0..1), for a whole-fold progress 0..1: one number per fold, the `earlier` ones first.
 * Hinges with the same foldOrder fold together, also when they belong to different pieces; lower numbers fold first. So a part
 * whose steps go on where the main body's end (8, 9... after 1 to 7) folds after it. Every step in use takes the same share of
 * the window (see foldWindows) its pieces fold in. Undefined when no hinge has a foldOrder.
 * With `only`, just those hinges fold: they share the whole fold among them and every other hinge stays at 0.
 */
function stagedFolds(tree: FoldTree, progress: number, only?: Only): Record<string, number[]> | undefined {
  return staged(tree, progress, only)?.folds;
}

/** stagedFolds, and how far every part with an exact place (`rest`) has moved there: its step counts like the step of a hinge. */
function staged(tree: FoldTree, progress: number, only?: Only): { folds: Record<string, number[]>; rests: Record<string, number> } | undefined {
  if (!only && !hasSteps(tree)) return undefined;
  const pieces = pieceHingeGroups(tree).map((q) => (only ? { ...q, hinges: q.hinges.filter((h) => only.hinges.has(h.id)) } : q));
  const folding = new Set(pieces.filter((q) => !only || q.hinges.length > 0 || only.parts.has(q.rootId)).map((q) => q.rootId));
  const windows = windowsOf(tree, (rootId) => folding.has(rootId));
  const p = Math.min(1, Math.max(0, progress));
  const out: Record<string, number[]> = only ? Object.fromEntries(tree.hinges.map((h) => [h.id, [...(h.earlier ?? []), h].map(() => 0)])) : {};
  const rests: Record<string, number> = {};
  const restStep = new Map((tree.parts ?? []).flatMap((q) => (q.rest && (!only || only.parts.has(q.rootId)) ? [[q.rootId, q.rest.step] as const] : [])));
  const windowOf = (rootId: string) => windows.get(rootId) ?? { from: 0, to: 1 };
  for (const piece of pieces) {
    const w = windowOf(piece.rootId);
    const local = Math.min(1, Math.max(0, (p - w.from) / (w.to - w.from)));
    const first = stepsOf(piece.hinges)[0];
    // The steps of all the pieces that fold in this window.
    const together = pieces.filter((q) => folding.has(q.rootId) && windowOf(q.rootId).from === w.from);
    const moves = together.flatMap((q) => restStep.get(q.rootId) ?? []);
    const orders = stepsOf(together.flatMap((q) => q.hinges), moves);
    const rest = restStep.get(piece.rootId);
    if (rest !== undefined) rests[piece.rootId] = Math.min(1, Math.max(0, local * orders.length - orders.indexOf(rest)));
    for (const h of piece.hinges) {
      out[h.id] = [...(h.earlier ?? []).map((f) => f.order), h.foldOrder].map((order) => {
        const s = Math.max(0, orders.indexOf(order ?? first ?? 0)); // a hinge without a number folds with the first step of its piece
        return first === undefined ? local : Math.min(1, Math.max(0, local * orders.length - s));
      });
    }
  }
  return { folds: out, rests };
}

/** Staged progress per hinge (see stagedFolds): of its last fold, the one that leaves it as it is in the closed box. */
export function stagedHingeProgress(tree: FoldTree, progress: number, only?: ReadonlySet<string>): Record<string, number> | undefined {
  const folds = stagedFolds(tree, progress, only && { hinges: only, parts: new Set() });
  return folds && Object.fromEntries(Object.entries(folds).map(([id, f]) => [id, f[f.length - 1]!]));
}

/**
 * The fold amount (0..1) at which the first part starts on the way to its place. From there on the pieces go together; the only folds left
 * are the ones that wait for a part (a cover that closes over a tray). Null when no part goes anywhere.
 */
export function placingStart(tree: FoldTree): number | null {
  const parts = tree.parts ?? [];
  const folding = parts.some((q) => !q.rest) ? 1 - PLACE_SHARE : 1; // see phases
  const pieces = pieceHingeGroups(tree);
  const windows = foldWindows(tree);
  const starts = parts.flatMap((part) => {
    if (!part.rest) return [folding];
    const { from, step } = part.rest;
    if (from && !from.x && !from.y && !from.z) return []; // it stays where the sheet has it
    if (!hasSteps(tree)) return [0];
    const w = windows.get(part.rootId)!;
    const together = new Set(pieces.filter((q) => windows.get(q.rootId)!.from === w.from).map((q) => q.rootId));
    const orders = stepsOf(pieces.filter((q) => together.has(q.rootId)).flatMap((q) => q.hinges), parts.flatMap((q) => (q.rest && together.has(q.rootId) ? [q.rest.step] : [])));
    return [folding * (w.from + ((w.to - w.from) * orders.indexOf(step)) / orders.length)];
  });
  return starts.length > 0 ? Math.min(...starts) : null;
}

/** What `progress` means for a tree: how much of it is folding, how much is moving the extra parts into place, and what is held flat. */
function phases(tree: FoldTree, opts: FoldOptions) {
  const progress = opts.progress ?? 1;
  const parts = tree.parts ?? [];
  const listed = opts.onlyHinges ? new Set(opts.onlyHinges) : undefined;
  const going = opts.onlyParts ? new Set(opts.onlyParts) : undefined;
  // Something is held flat (or where it lies): only what is listed takes part. (All of it listed is an ordinary fold.)
  const held = listed && (tree.hinges.some((h) => !listed.has(h.id)) || (going !== undefined && parts.some((q) => q.rest && !going.has(q.rootId))));
  const only: Only | undefined = held ? { hinges: listed, parts: going ?? new Set() } : undefined;
  // Parts with an exact place move in a fold step of their own.
  const placing = parts.some((q) => !q.rest) && !only;
  return {
    only,
    // With extra parts the folding itself takes the first 80% and placing them the rest.
    foldProgress: placing ? Math.min(1, Math.max(0, progress) / (1 - PLACE_SHARE)) : progress,
    placeT: placing ? Math.min(1, Math.max(0, (progress - (1 - PLACE_SHARE)) / PLACE_SHARE)) : parts.length > 0 ? 0 : 1,
  };
}

/**
 * The angle of every hinge (degrees, signed like `foldAngleDeg`) at a fold amount. A hinge with `earlier` folds goes from one
 * angle to the next, each in its own step, so on the way it can be on the other side of flat or past its closed angle.
 */
export function foldAngles(tree: FoldTree, opts: FoldOptions = {}): Record<string, number> {
  const { only, foldProgress } = phases(tree, opts);
  const given = only ? undefined : opts.hingeProgress;
  const staged = only || (!given && opts.progress !== undefined) ? stagedFolds(tree, foldProgress, only) : undefined;
  const windows = foldWindows(tree);
  const out: Record<string, number> = {};
  for (const { rootId, hinges } of pieceHingeGroups(tree)) {
    // Progress of a piece when its hinges have no staging of their own: its window of the whole fold.
    const w = windows.get(rootId) ?? { from: 0, to: 1 };
    const whole = Math.min(1, Math.max(0, (foldProgress - w.from) / (w.to - w.from)));
    for (const h of hinges) {
      const done = staged?.[h.id];
      let angle = 0;
      if (done) [...(h.earlier ?? []).map((f) => f.angleDeg), h.foldAngleDeg].forEach((to, i) => (angle += (to - angle) * (done[i] ?? 0)));
      else angle = (given?.[h.id] ?? whole) * h.foldAngleDeg;
      out[h.id] = angle || 0; // never -0
    }
  }
  return out;
}

/** Share of the animation (at the end) used to move extra parts onto the main body. */
const PLACE_SHARE = 0.2;
/** Space left between a part set inside a body and the body's floor, so the two surfaces do not flicker. */
const FLOOR_CLEARANCE = 0.3;

const X_AXIS: Vec3 = { x: 1, y: 0, z: 0 };

/** Rotation by `angle` about the line through `p` with unit direction `u`. */
function rotateAbout(u: Vec3, p: Vec3, angle: number): Mat4 {
  return multiply(translation(p.x, p.y, p.z), multiply(axisAngle(u, angle), translation(-p.x, -p.y, -p.z)));
}

interface Bounds3 {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/** Bounds of the panels in `world` (optionally moved by `extra`). */
function boundsOfPanels(tree: FoldTree, world: ReadonlyMap<string, Mat4>, extra?: Mat4): Bounds3 | null {
  const b: Bounds3 = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const p of tree.panels) {
    const m0 = world.get(p.id);
    if (!m0) continue;
    const m = extra ? multiply(extra, m0) : m0;
    for (const v of p.polygon) {
      const q = transformPoint(m, flatPoint(v));
      b.minX = Math.min(b.minX, q.x);
      b.maxX = Math.max(b.maxX, q.x);
      b.minY = Math.min(b.minY, q.y);
      b.maxY = Math.max(b.maxY, q.y);
      b.minZ = Math.min(b.minZ, q.z);
      b.maxZ = Math.max(b.maxZ, q.z);
    }
  }
  return Number.isFinite(b.minX) ? b : null;
}

const sizeOf = (b: Bounds3): Vec3 => ({ x: b.maxX - b.minX, y: b.maxY - b.minY, z: b.maxZ - b.minZ });
const FIT_TOLERANCE = 0.01;

/** True when a part of this size stands completely inside the space of a reference piece of that size. */
function fitsInside(space: Vec3, part: Vec3): boolean {
  return part.x <= space.x + FIT_TOLERANCE && part.y <= space.y + FIT_TOLERANCE && part.z <= space.z + FIT_TOLERANCE;
}

/**
 * Where an extra part goes, as a matrix that moves it from its own folded position.
 * `t` is 0 (part still lying flat where the dieline has it) to 1 (in place).
 * `mode` must already be resolved (not "auto").
 */
function placementMatrix(ref: Bounds3, part: Bounds3, mode: "closed" | "open" | "beside" | "inside", pl: PartPlacement, t: number): Mat4 {
  const rcx = (ref.minX + ref.maxX) / 2;
  const rcy = (ref.minY + ref.maxY) / 2;
  const pcx = (part.minX + part.maxX) / 2;
  const pcy = (part.minY + part.maxY) / 2;
  const gap = Number.isFinite(pl.gap) ? pl.gap! : 0;
  const off = pl.offset;
  const shift = translation(t * (off?.x ?? 0), t * (off?.y ?? 0), t * (off?.z ?? 0));
  let base: Mat4;
  if (mode === "beside") {
    const space = Number.isFinite(pl.gap) ? gap : Math.max(10, 0.15 * (ref.maxX - ref.minX));
    const z = ref.minZ - part.minZ;
    switch (pl.side ?? "right") {
      case "left":
        base = translation(t * (ref.minX - space - part.maxX), t * (rcy - pcy), t * z);
        break;
      case "front":
        base = translation(t * (rcx - pcx), t * (ref.minY - space - part.maxY), t * z);
        break;
      case "back":
        base = translation(t * (rcx - pcx), t * (ref.maxY + space - part.minY), t * z);
        break;
      default:
        base = translation(t * (ref.maxX + space - part.minX), t * (rcy - pcy), t * z);
    }
  } else if (mode === "inside") {
    // Upright, in the middle of the body, standing on its floor.
    base = translation(t * (rcx - pcx), t * (rcy - pcy), t * (ref.minZ + FLOOR_CLEARANCE + gap - part.minZ));
  } else {
    // Flip the part over about a line through its own middle, then set it on the body's rim.
    const flip = rotateAbout(X_AXIS, { x: 0, y: pcy, z: 0 }, Math.PI * t);
    const move = translation(t * (rcx - pcx), t * (rcy - pcy), t * (ref.maxZ + gap + part.maxZ));
    const closed = multiply(move, flip);
    const openDeg = pl.openDeg ?? 30;
    if (mode === "closed" || openDeg <= 0) base = closed;
    else {
      // Hinged at the back edge of the body (the largest y: farthest from a viewer of the upright model).
      const swing = rotateAbout(X_AXIS, { x: 0, y: ref.maxY, z: ref.maxZ + gap }, (-openDeg * Math.PI * t) / 180);
      base = multiply(swing, closed);
    }
  }
  // On its way the part hops up and over: it rises to `hop` at the middle of the move and comes down as it arrives.
  // (Without it the part slides straight through the other piece.) Zero at both ends, so the final position is unchanged.
  // Automatic height: just enough to clear the other piece's rim at the middle of the move. A part that flips
  // over (closed / open) is also standing on its edge there, so it needs a little more; flipping about x swings it by half its depth.
  const refH = ref.maxZ - ref.minZ;
  const partH = part.maxZ - part.minZ;
  const flips = mode === "closed" || mode === "open";
  const auto = flips ? Math.max(refH + 10, 0.5 * refH + (part.maxY - part.minY) / 2 - 0.5 * partH + 10) : refH + 10;
  const hop = Number.isFinite(pl.hop) ? Math.max(0, pl.hop!) : auto;
  const lift = t <= 0 || t >= 1 ? 0 : hop * Math.sin(Math.PI * t);
  return multiply(translation(0, 0, lift), multiply(shift, base));
}

const turnOf = (m: Mat4): [number, number, number, number] => {
  const [a, b, c, d, e, f, g, h, i] = [m[0]!, m[4]!, m[8]!, m[1]!, m[5]!, m[9]!, m[2]!, m[6]!, m[10]!]; // row by row
  const w = Math.sqrt(Math.max(0, 1 + a + e + i)) / 2;
  if (w > 1e-3) return [(h - f) / (4 * w), (c - g) / (4 * w), (d - b) / (4 * w), w];
  // Half a turn: the axis is the longest column of m + 1.
  const cols = [[a + 1, d, g], [b, e + 1, h], [c, f, i + 1]] as const;
  const axis = cols.reduce((p, q) => (Math.hypot(...q) > Math.hypot(...p) ? q : p));
  const l = Math.hypot(...axis);
  return [axis[0] / l, axis[1] / l, axis[2] / l, 0];
};

/** The pose between two turns and places: `k` 0 = a, 1 = b. The point `p` goes straight, plus `lift` along `up`. */
function poseBetween(a: Mat4, b: Mat4, p: Vec3, k: number, up: Vec3, lift: number): Mat4 {
  if (k <= 0) return a;
  if (k >= 1) return b;
  const [x, y, z, w] = turnOf(multiply(b, invertRigid(a)));
  const s = Math.hypot(x, y, z);
  const turned = s < 1e-9 ? a : multiply(axisAngle({ x: x / s, y: y / s, z: z / s }, 2 * Math.atan2(s, w) * k), a);
  const [from, to, now] = [transformPoint(a, p), transformPoint(b, p), transformPoint(turned, p)];
  const at = (f: number, t: number, u: number) => f + (t - f) * k + u * lift;
  return multiply(translation(at(from.x, to.x, up.x) - now.x, at(from.y, to.y, up.y) - now.y, at(from.z, to.z, up.z) - now.z), turned);
}

const Z_AXIS: Vec3 = { x: 0, y: 0, z: 1 };

/** The turn of a part with an exact place, about the middle of its base panel. */
export function restTurn(turn: PartRest["turn"]): Mat4 {
  const rad = (deg = 0) => (deg * Math.PI) / 180;
  const own = multiply(axisAngle(X_AXIS, rad(turn?.x)), axisAngle(Z_AXIS, rad(turn?.z)));
  return turn?.spin ? multiply(axisAngle(Z_AXIS, rad(turn.spin)), own) : own;
}

/** Share of the step in which a part with an exact place travels to the point it comes from; the rest is the straight way in. */
const APPROACH_SHARE = 0.6;
/** How high such a part jumps on its way when nobody says how high: this share of the longest side of its base. */
export const AUTO_HOP = 0.35;
/** Room (mm) between a part that waits at the point it comes from and the box it goes to. */
export const ENTRY_ROOM = 20;

/**
 * Where a part with an exact place is now, as a move of its own folded position: from where the sheet has it, over to the
 * point it comes from, then straight in. `on` = where the panel it goes to is now, `up` = away from the floor.
 */
function restMove(rest: PartRest, middle: Vec2, on: Mat4, size: number, t: number, up: Vec3 = Z_AXIS): Mat4 {
  if (t <= 0) return IDENTITY;
  const turn = restTurn(rest.turn);
  const c = flatPoint(middle);
  const place = (x: number, y: number, z: number) => multiply(on, multiply(translation(rest.at.x + x, rest.at.y + y, rest.at.z + z), multiply(turn, translation(-c.x, -c.y, 0))));
  const end = place(0, 0, 0);
  if (t >= 1) return end;
  const f = rest.from ?? { z: size };
  // From nowhere: no way in, it only turns to its place.
  if (!f.x && !f.y && !f.z) return poseBetween(IDENTITY, end, c, t, Z_AXIS, 0);
  if (rest.hop) return hopMove(rest.hop, up, (s) => place((f.x ?? 0) * s, (f.y ?? 0) * s, (f.z ?? 0) * s), c, t, rest.exact);
  const near = place(f.x ?? 0, f.y ?? 0, f.z ?? 0);
  if (t < APPROACH_SHARE) {
    const k = t / APPROACH_SHARE;
    const e = k * k * (3 - 2 * k);
    return poseBetween(IDENTITY, near, c, e, Z_AXIS, Math.sin(Math.PI * k) * size * AUTO_HOP);
  }
  return poseBetween(near, end, c, (t - APPROACH_SHARE) / (1 - APPROACH_SHARE), Z_AXIS, 0);
}

/**
 * The same way with a jump that was chosen (or none). `way(s)` = its pose on the straight way in: 0 = in place, 1 = at the point it comes
 * from. A part that already waits closer to the box does not go back to that point first, and one that lies in line with its place and
 * does not jump slides there in one go. `exact` = that point was chosen, so it does go there. The time is shared out by the length of the way, so its speed stays about the same.
 */
function hopMove(hop: NonNullable<PartRest["hop"]>, up: Vec3, way: (s: number) => Mat4, p: Vec3, t: number, exact = false): Mat4 {
  const minus = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
  const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
  const long = (a: Vec3) => Math.sqrt(dot(a, a));
  const end = way(0);
  const target = transformPoint(end, p);
  const line = minus(transformPoint(way(1), p), target);
  const far = long(line) || 1;
  const start = minus(p, target);
  const s = exact ? 1 : Math.min(1, Math.max(0, 1 - ENTRY_ROOM / far, dot(start, line) / (far * far)));
  const near = way(s);
  const entry = minus(transformPoint(near, p), target);

  const height = hop.up ?? 0;
  const jump: Vec3 = { x: (hop.x ?? 0) + up.x * height, y: (hop.y ?? 0) + up.y * height, z: up.z * height };
  const turned = Math.abs(turnOf(end)[3]) < 0.9999;
  const aside = long(minus(start, { x: (entry.x * dot(start, entry)) / (dot(entry, entry) || 1), y: (entry.y * dot(start, entry)) / (dot(entry, entry) || 1), z: (entry.z * dot(start, entry)) / (dot(entry, entry) || 1) }));
  if (long(jump) === 0 && !turned && aside < 2 && dot(start, entry) > 0 && (!exact || long(start) >= far)) return poseBetween(IDENTITY, end, p, t, up, 0);

  const [there, inside] = [Math.hypot(long(minus(start, entry)), 2 * long(jump)), long(entry)];
  const share = Math.min(0.85, Math.max(turned ? 0.35 : 0.1, there / (there + inside || 1)));
  if (t >= share) return poseBetween(near, end, p, (t - share) / (1 - share), up, 0);
  const k = t / share;
  return poseBetween(IDENTITY, near, p, k * k * (3 - 2 * k), jump, Math.sin(Math.PI * k));
}

/** The way back of a turn and a move (no scaling). */
function invertRigid(m: Mat4): Mat4 {
  const [x, y, z] = [m[12]!, m[13]!, m[14]!];
  const row = (i: number) => -(m[i]! * x + m[i + 1]! * y + m[i + 2]! * z);
  return [m[0]!, m[4]!, m[8]!, 0, m[1]!, m[5]!, m[9]!, 0, m[2]!, m[6]!, m[10]!, 0, row(0), row(4), row(8), 1];
}

/**
 * The move into place of the part that lies on the ground (it has the ground panel). Such a part cannot hop: it stays on the
 * floor, and the main body goes up, turns over and comes down on it. Otherwise the main body would swing through under the floor.
 * `moveAt` is the part's ordinary move (0 = start, 1 = in place); both ends and the turn are kept, only the way between differs.
 */
function moveOverGround(tree: FoldTree, closedMain: ReadonlyMap<string, Mat4>, main: Bounds3, closedPart: ReadonlyMap<string, Mat4>, pl: PartPlacement, moveAt: (t: number) => Mat4, t: number): Mat4 {
  const panel = tree.panels.find((p) => p.id === tree.groundId);
  const ground = panel ? closedPart.get(panel.id) : undefined;
  if (!panel || !ground || t <= 0 || t >= 1) return moveAt(t);
  // Everything here is seen from the part. Up is away from the printed side of the ground panel.
  const down = transformDirection(ground, PRINTED_NORMAL);
  const height = (p: Vec3) => -(p.x * down.x + p.y * down.y + p.z * down.z);
  const heights = (world: ReadonlyMap<string, Mat4>, move: Mat4) => {
    let low = Infinity;
    let high = -Infinity;
    for (const p of tree.panels) {
      const own = world.get(p.id);
      if (!own) continue;
      const m = multiply(move, own);
      for (const v of p.polygon) {
        const h = height(transformPoint(m, flatPoint(v)));
        low = Math.min(low, h);
        high = Math.max(high, h);
      }
    }
    return { low, high };
  };
  const floor = height(transformPoint(ground, flatPoint(panel.polygon[0]!)));
  const middle: Vec3 = { x: (main.minX + main.maxX) / 2, y: (main.minY + main.maxY) / 2, z: (main.minZ + main.maxZ) / 2 };
  const from = invertRigid(moveAt(0));
  const to = invertRigid(moveAt(1));
  const a = transformPoint(from, middle);
  const b = transformPoint(to, middle);
  const turn = invertRigid(moveAt(t));
  const flips = pl.mode !== "beside" && pl.mode !== "inside";
  const partH = heights(closedPart, IDENTITY).high - floor;
  const auto = flips ? Math.max(partH + 10, 0.5 * partH + (main.maxY - main.minY) / 2 - 0.5 * (main.maxZ - main.minZ) + 10) : partH + 10;
  const hop = (Number.isFinite(pl.hop) ? Math.max(0, pl.hop!) : auto) * Math.sin(Math.PI * t);
  const place = (lift: number): Mat4 => {
    const c: Vec3 = { x: a.x + (b.x - a.x) * t - down.x * lift, y: a.y + (b.y - a.y) * t - down.y * lift, z: a.z + (b.z - a.z) * t - down.z * lift };
    const turned: Mat4 = [...turn.slice(0, 12), 0, 0, 0, 1];
    return multiply(translation(c.x, c.y, c.z), multiply(turned, translation(-middle.x, -middle.y, -middle.z)));
  };
  // Turning over on its edge it needs room: never deeper than the floor, or than where it starts and ends.
  const deepest = Math.min(floor, heights(closedMain, from).low * (1 - t) + heights(closedMain, to).low * t);
  const short = deepest - heights(closedMain, place(hop)).low;
  return invertRigid(place(hop + Math.max(0, short)));
}

/** How an extra part's closed size compares with the space in the piece it is placed against. */
export interface PartFit {
  readonly rootId: string;
  /** Size of the folded part (x across, y deep, z high), mm. */
  readonly size: Vec3;
  /** Size of the piece it is placed against, mm. */
  readonly space: Vec3;
  /** space minus size per axis: negative means the part is bigger by that much. */
  readonly slack: Vec3;
  /** True when the part fits completely inside the other piece. */
  readonly fits: boolean;
  /** What "auto" placement would do. */
  readonly auto: "inside" | "closed";
}

/** Whether each extra part would fit inside the piece it is placed against (closed sizes, no placement needed). */
export function partFits(tree: FoldTree): PartFit[] {
  const parts = tree.parts ?? [];
  if (parts.length === 0) return [];
  const sizes = new Map<string, Vec3>();
  const closedPiece = (rootId: string): Vec3 | null => {
    const world = new Map<string, Mat4>();
    try {
      foldPiece(tree, rootId, 1, world);
    } catch {
      return null;
    }
    const b = boundsOfPanels(tree, world);
    return b ? sizeOf(b) : null;
  };
  for (const r of [tree.rootId, ...parts.map((q) => q.rootId)]) {
    const z = closedPiece(r);
    if (z) sizes.set(r, z);
  }
  const pieceOf = new Map(pieceHingeGroups(tree).flatMap((g) => [g.rootId, ...g.hinges.map((h) => h.childId)].map((id) => [id, g.rootId] as const)));
  const out: PartFit[] = [];
  for (const q of parts) {
    const own = sizes.get(q.rootId);
    // Turned a quarter in its exact place, it is as deep as it was wide.
    const size = own && q.rest && Math.abs((q.rest.turn?.z ?? 0) + (q.rest.turn?.spin ?? 0)) % 180 === 90 ? { x: own.y, y: own.x, z: own.z } : own;
    const wanted = q.rest ? pieceOf.get(q.rest.onId) : q.placement.relativeTo;
    const rel = wanted && wanted !== q.rootId && sizes.has(wanted) ? wanted : tree.rootId;
    const space = sizes.get(rel);
    if (!size || !space) continue;
    const fits = fitsInside(space, size);
    out.push({ rootId: q.rootId, size, space, slack: { x: space.x - size.x, y: space.y - size.y, z: space.z - size.z }, fits, auto: fits ? "inside" : "closed" });
  }
  return out;
}

/**
 * Fold one piece: its root stays at the origin and its panels hang off it. Adds the panels to `world`.
 * `at` = the angle of every hinge (see foldAngles), or how far the whole piece is folded: 0 (flat) to 1 (closed).
 */
function foldPiece(tree: FoldTree, rootId: string, at: Readonly<Record<string, number>> | number, world: Map<string, Mat4>): void {
  const panelById = new Map(tree.panels.map((p) => [p.id, p]));
  const childrenOf = new Map<string, FoldTree["hinges"][number][]>();
  for (const h of tree.hinges) {
    const list = childrenOf.get(h.parentId) ?? [];
    list.push(h);
    childrenOf.set(h.parentId, list);
  }
  world.set(rootId, IDENTITY);
  const queue = [rootId];
  while (queue.length > 0) {
    const parentId = queue.shift()!;
    const parentWorld = world.get(parentId)!;
    for (const h of childrenOf.get(parentId) ?? []) {
      const child = panelById.get(h.childId);
      if (!child) throw new Error(`Hinge "${h.id}" references missing panel "${h.childId}".`);
      if (world.has(child.id)) throw new Error(`Panel "${child.id}" reached twice: fold tree has a cycle.`);

      const dx = h.b.x - h.a.x;
      const dy = h.b.y - h.a.y;
      const len = Math.hypot(dx, dy);
      const u: Vec3 = { x: dx / len, y: dy / len, z: 0 };

      // Which side of the hinge the child lies on decides the rotation sign so
      // the child always moves toward +z (unprinted faces together).
      const cx = child.polygon.reduce((s, q) => s + q.x, 0) / child.polygon.length - h.a.x;
      const cy = child.polygon.reduce((s, q) => s + q.y, 0) / child.polygon.length - h.a.y;
      const side = u.x * cy - u.y * cx;
      if (Math.abs(side) < 1e-9) throw new Error(`Panel "${child.id}" lies on its own hinge line.`);

      const deg = typeof at === "number" ? at * h.foldAngleDeg || 0 : (at[h.id] ?? 0);
      const angle = (Math.sign(side) * deg * Math.PI) / 180;
      const depth = h.depth ?? 0;
      const local = multiply(translation(h.a.x, h.a.y, -depth), multiply(axisAngle(u, angle), translation(-h.a.x, -h.a.y, depth)));
      world.set(child.id, multiply(parentWorld, local));
      queue.push(child.id);
    }
  }
}

/** The middle of a base panel on the sheet, and its longest side. */
function baseMiddle(tree: FoldTree, rootId: string): { middle: Vec2; size: number } {
  const poly = tree.panels.find((p) => p.id === rootId)!.polygon;
  const [xs, ys] = [poly.map((v) => v.x), poly.map((v) => v.y)];
  const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  return { middle: { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }, size: Math.max(box.x1 - box.x0, box.y1 - box.y0) };
}

/**
 * World transform of every panel. The root panel stays in place; each child is
 * rotated about its hinge (in the flat frame) and then carried along by its
 * parent's transform. Extra parts (tree.parts) are folded on their own (each with its own
 * steps, see foldWindows) and then moved next to, onto or into the piece they are placed
 * against; that move takes the last part of the animation. A part that lies on the ground stays there: the main body moves
 * over it instead (seen from the part, see moveOverGround). With `onlyHinges` the rest of the sheet
 * stays flat, and the parts are not moved together until every hinge folds.
 */
export function foldTree(tree: FoldTree, opts: FoldOptions = {}): Map<string, Mat4> {
  const parts = tree.parts ?? [];
  const { placeT } = phases(tree, opts);
  const angles = foldAngles(tree, opts);

  const world = new Map<string, Mat4>();
  foldPiece(tree, tree.rootId, angles, world);

  if (parts.length > 0) {
    // Each extra part is folded on its own, then moved relative to the CLOSED piece it is placed against.
    const closedMain = new Map<string, Mat4>();
    foldPiece(tree, tree.rootId, 1, closedMain);
    const finalBounds = new Map<string, Bounds3>();
    const mainBounds = boundsOfPanels(tree, closedMain);
    if (mainBounds) finalBounds.set(tree.rootId, mainBounds);

    const rootIds = new Set([tree.rootId, ...parts.map((q) => q.rootId)]);
    const todo = parts.filter((q) => !q.rest);
    // A part can also be placed against one with an exact place: that one is needed where it ends up, in the closed box.
    const seated = todo.some((q) => parts.some((o) => o.rest && o.rootId === q.placement.relativeTo)) ? parts.filter((q) => q.rest) : [];
    const closedAt = new Map(seated.length > 0 ? closedMain : []);
    const settle = () => {
      for (let at = seated.findIndex((q) => closedAt.has(q.rest!.onId)); at >= 0; at = seated.findIndex((q) => closedAt.has(q.rest!.onId))) {
        const q = seated.splice(at, 1)[0]!;
        const own = new Map<string, Mat4>();
        foldPiece(tree, q.rootId, 1, own);
        const move = restMove(q.rest!, baseMiddle(tree, q.rootId).middle, closedAt.get(q.rest!.onId)!, 0, 1);
        const b = boundsOfPanels(tree, own, move);
        if (b) finalBounds.set(q.rootId, b);
        for (const [id, m] of own) closedAt.set(id, multiply(move, m));
      }
    };
    let guard = 0;
    while (todo.length > 0 && guard++ < 100) {
      settle();
      // Next part whose reference piece is already placed (a missing or circular reference means the main body).
      let at = todo.findIndex((q) => !q.placement.relativeTo || q.placement.relativeTo === q.rootId || finalBounds.has(q.placement.relativeTo));
      if (at < 0) at = todo.findIndex((q) => !todo.some((o) => o.rootId === q.placement.relativeTo && o !== q));
      if (at < 0) at = 0;
      const part = todo.splice(at, 1)[0]!;
      const own = new Map<string, Mat4>();
      foldPiece(tree, part.rootId, angles, own);
      const closedOwn = new Map<string, Mat4>();
      foldPiece(tree, part.rootId, 1, closedOwn);
      const partBounds = boundsOfPanels(tree, closedOwn);
      const wanted = part.placement.relativeTo;
      const refBounds = (wanted && wanted !== part.rootId ? finalBounds.get(wanted) : undefined) ?? mainBounds;
      let placeAt = (_t: number): Mat4 => IDENTITY;
      if (refBounds && partBounds) {
        const mode = part.placement.mode === "auto" ? (fitsInside(sizeOf(refBounds), sizeOf(partBounds)) ? "inside" : "closed") : part.placement.mode;
        placeAt = (t) => placementMatrix(refBounds, partBounds, mode, part.placement, t);
        const end = boundsOfPanels(tree, closedOwn, placeAt(1));
        if (end) finalBounds.set(part.rootId, end);
        if (seated.length > 0) for (const [id, m] of closedOwn) closedAt.set(id, multiply(placeAt(1), m));
      }
      // The part's starting position: shifted at the start of the move into place, back to zero on arrival.
      const st = part.placement.start;
      let sx = st?.x ?? 0;
      let sy = st?.y ?? 0;
      const sz = st?.z ?? 0;
      if (st?.from) {
        // Start clear of the piece it is placed against, on the chosen side. Measured on the flat sheet, so it holds while the pieces fold.
        const flatBounds = (rootId: string) => {
          const w = new Map<string, Mat4>();
          foldPiece(tree, rootId, 0, w);
          return boundsOfPanels(tree, w);
        };
        const ref = flatBounds(wanted && wanted !== part.rootId && rootIds.has(wanted) ? wanted : tree.rootId);
        const mine = flatBounds(part.rootId);
        if (ref && mine) {
          const gap = Math.max(10, 0.05 * Math.max(ref.maxX - ref.minX, ref.maxY - ref.minY));
          const rcx = (ref.minX + ref.maxX) / 2, rcy = (ref.minY + ref.maxY) / 2;
          const pcx = (mine.minX + mine.maxX) / 2, pcy = (mine.minY + mine.maxY) / 2;
          if (st.from === "left") { sx += ref.minX - gap - mine.maxX; sy += rcy - pcy; }
          else if (st.from === "right") { sx += ref.maxX + gap - mine.minX; sy += rcy - pcy; }
          else if (st.from === "front") { sx += rcx - pcx; sy += ref.minY - gap - mine.maxY; }
          else { sx += rcx - pcx; sy += ref.maxY + gap - mine.minY; }
        }
      }
      const moveAt = (t: number) => (st ? multiply(translation((1 - t) * sx, (1 - t) * sy, (1 - t) * sz), placeAt(t)) : placeAt(t));
      const move = mainBounds && tree.groundId && own.has(tree.groundId) ? moveOverGround(tree, closedMain, mainBounds, closedOwn, part.placement, moveAt, placeT) : moveAt(placeT);
      for (const [id, m] of own) {
        if (world.has(id)) throw new Error(`Panel "${id}" reached twice: fold tree has a cycle.`);
        world.set(id, multiply(move, m));
      }
    }

    // Parts with an exact place, each after the piece it goes to.
    const { only, foldProgress } = phases(tree, opts);
    const moved = opts.progress === undefined ? undefined : staged(tree, foldProgress, only)?.rests;
    let open = parts.filter((q) => q.rest);
    while (open.length > 0) {
      const next = open.find((q) => world.has(q.rest!.onId)) ?? open[0]!;
      open = open.filter((q) => q !== next);
      const rest = next.rest!;
      const own = new Map<string, Mat4>();
      foldPiece(tree, next.rootId, angles, own);
      const { middle, size } = baseMiddle(tree, next.rootId);
      const t = only && !only.parts.has(next.rootId) ? 0 : (moved?.[next.rootId] ?? (opts.progress === undefined ? 1 : foldProgress));
      // The ground panel always lies on the floor: up is away from its printed side.
      const ground = tree.groundId ? (world.get(tree.groundId) ?? own.get(tree.groundId)) : undefined;
      const move = restMove(rest, middle, world.get(rest.onId) ?? IDENTITY, size, t, ground ? transformDirection(ground, Z_AXIS) : Z_AXIS);
      for (const [id, m] of own) {
        if (world.has(id)) throw new Error(`Panel "${id}" reached twice: fold tree has a cycle.`);
        world.set(id, multiply(move, m));
      }
    }
  }
  if (world.size !== tree.panels.length) {
    throw new Error(`Fold tree is disconnected: ${tree.panels.length - world.size} panel(s) unreachable from root.`);
  }
  return world;
}
