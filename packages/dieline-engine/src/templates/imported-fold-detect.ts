import type { FlatDieline, FlatPath } from "./imported";
import type { DetectOptions, DetectResult, FoldHingeSpec, FoldPanelSpec, FoldRing, FoldRingLine, FoldSetup } from "./imported-fold";
import { deepestAsMain, flatCentroid, flatSignedArea, segmentOnPolygonEdge, HINGE_TOLERANCE } from "./imported-fold-util";

/**
 * Detects panels and fold hinges in a flat dieline.
 *
 * Steps: snap endpoints, split lines where they touch or cross, drop dangling
 * lines, walk the faces of the resulting planar graph, keep the faces that lie
 * inside an odd number of closed cut loops, connect them through shared fold
 * lines and take a spanning tree from the largest panel.
 */

/** Endpoints closer than this (mm) are the same point. */
const SNAP = 0.02;
/** Faces smaller than this (mm^2) are noise, not panels. */
const MIN_FACE_AREA = 0.05;
/** Hinges shorter than this (mm) are ignored. */
const MIN_HINGE_LENGTH = 0.1;
/** A shared edge shorter than this (mm), or than this share of the longest line of its ring, is not a fold and is not offered as a slit. */
const TINY_SEAM_MM = 3;
const TINY_SEAM_SHARE = 0.1;
/** A fold line the admin chose to keep open matches a detected one when both ends are this close (mm). */
const OPEN_MATCH = 0.15;
/** Probe distance (mm) used to find a point just inside a face. */
const PROBE = 1e-3;

const CUT = 1;
const CREASE = 2;

/** Vertex store that merges points within SNAP of an existing vertex. */
class Points {
  readonly xs: number[] = [];
  readonly ys: number[] = [];
  private readonly cells = new Map<number, number[]>();
  private static readonly CELL = 0.05;

  private key(ix: number, iy: number): number {
    return (ix + 4194304) * 8388608 + (iy + 4194304);
  }

  at(x: number, y: number): number {
    const ix = Math.floor(x / Points.CELL);
    const iy = Math.floor(y / Points.CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = this.cells.get(this.key(ix + dx, iy + dy));
        if (!list) continue;
        for (const id of list) {
          if (Math.hypot(this.xs[id]! - x, this.ys[id]! - y) <= SNAP) return id;
        }
      }
    }
    const id = this.xs.length;
    this.xs.push(x);
    this.ys.push(y);
    const k = this.key(ix, iy);
    const list = this.cells.get(k);
    if (list) list.push(id);
    else this.cells.set(k, [id]);
    return id;
  }

  get size(): number {
    return this.xs.length;
  }
}

interface Seg {
  readonly a: number;
  readonly b: number;
  readonly kind: number;
}

interface Face {
  /** Outer boundary vertex ids, positive orientation. */
  vids: number[];
  area: number;
  /** Inner boundaries (holes) found while walking. */
  holes: number;
  /** Extra positive parts when the boundary touches itself. */
  extraParts: number;
  material: boolean;
}

const finitePath = (p: FlatPath): boolean => p.pts.length >= 4 && p.pts.every((v) => Number.isFinite(v));

/** Ray-cast point-in-polygon for a polygon given as vertex ids. */
function insideLoop(xs: readonly number[], ys: readonly number[], loop: readonly number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const xi = xs[loop[i]!]!;
    const yi = ys[loop[i]!]!;
    const xj = xs[loop[j]!]!;
    const yj = ys[loop[j]!]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Remove repeated points and vertices on a straight line (except `keep`). */
function simplifyLoop(vids: readonly number[], xs: readonly number[], ys: readonly number[], keep: ReadonlySet<number>): number[] {
  let pts = [...vids];
  for (let pass = 0; pass < 50; pass++) {
    const out: number[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const cur = pts[i]!;
      if (keep.has(cur)) {
        out.push(cur);
        continue;
      }
      const prev = pts[(i - 1 + n) % n]!;
      const next = pts[(i + 1) % n]!;
      const ax = xs[cur]! - xs[prev]!;
      const ay = ys[cur]! - ys[prev]!;
      const bx = xs[next]! - xs[cur]!;
      const by = ys[next]! - ys[cur]!;
      const la = Math.hypot(ax, ay);
      const lb = Math.hypot(bx, by);
      const same = cur === prev || cur === next || la < 1e-9 || lb < 1e-9;
      const straight = la > 0 && lb > 0 && Math.abs(ax * by - ay * bx) / (la * lb) < 1e-6 && ax * bx + ay * by > 0;
      if (!same && !straight) out.push(cur);
    }
    if (out.length === n || out.length < 3) {
      pts = out.length < 3 ? pts : out;
      break;
    }
    pts = out;
  }
  return pts;
}

/** A fold line end that stops within this share of the sheet size (mm, clamped below) of another line is joined to it. */
const GAP_FRACTION = 0.008;
const GAP_MIN = 0.3;
const GAP_MAX = 3;

/**
 * Drawing programs leave small gaps: a fold line that should run from one cut edge to the other stops a fraction of
 * a millimetre short of it. Such a line would count as dangling and be dropped, and the sheet would stay one panel.
 * Every free fold-line end is extended along its own direction to the first other line (a cut or a fold) it would meet
 * within the gap tolerance; when none is met that way, it is moved onto the nearest line within the tolerance. A corner
 * point of the line it meets (for example the cusp between two scallops) wins when it is close, so no sliver is left.
 * Open cut lines (slits) are never extended: they may end in the material on purpose.
 */
function closeFoldGaps(pts: Points, segs: Seg[]): { joined: number; tolerance: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.size; i++) {
    minX = Math.min(minX, pts.xs[i]!);
    minY = Math.min(minY, pts.ys[i]!);
    maxX = Math.max(maxX, pts.xs[i]!);
    maxY = Math.max(maxY, pts.ys[i]!);
  }
  const tol = Math.min(GAP_MAX, Math.max(GAP_MIN, Math.max(maxX - minX, maxY - minY) * GAP_FRACTION));
  if (!segs.some((s) => s.kind === CREASE)) return { joined: 0, tolerance: tol };
  const reach = tol * 2; // how far a line is extended along its own direction

  const ends = new Map<number, number>();
  const onCut = new Set<number>(); // points where a cut line runs
  for (const s of segs) {
    ends.set(s.a, (ends.get(s.a) ?? 0) + 1);
    ends.set(s.b, (ends.get(s.b) ?? 0) + 1);
    if (s.kind === CUT) {
      onCut.add(s.a);
      onCut.add(s.b);
    }
  }

  const cell = Math.max(reach * 2, 1);
  const cellKey = (ix: number, iy: number) => (ix + 32768) * 65536 + (iy + 32768);
  const grid = new Map<number, number[]>();
  segs.forEach((s, i) => {
    const x0 = Math.min(pts.xs[s.a]!, pts.xs[s.b]!) - reach;
    const x1 = Math.max(pts.xs[s.a]!, pts.xs[s.b]!) + reach;
    const y0 = Math.min(pts.ys[s.a]!, pts.ys[s.b]!) - reach;
    const y1 = Math.max(pts.ys[s.a]!, pts.ys[s.b]!) + reach;
    for (let ix = Math.floor(x0 / cell); ix <= Math.floor(x1 / cell); ix++) {
      for (let iy = Math.floor(y0 / cell); iy <= Math.floor(y1 / cell); iy++) {
        const k = cellKey(ix, iy);
        const list = grid.get(k);
        if (list) list.push(i);
        else grid.set(k, [i]);
      }
    }
  });

  let joined = 0;
  const count = segs.length;
  for (let i = 0; i < count; i++) {
    if (segs[i]!.kind !== CREASE) continue;
    for (const end of ["a", "b"] as const) {
      const own = segs[i]!; // read again: the first end may just have changed it
      const v = own[end];
      // Already meets other lines: fine, unless it is a corner of two fold lines only (a flap corner), which is checked below against the cut beyond it.
      if (onCut.has(v) || (ends.get(v) ?? 0) > 2) continue;
      const other = end === "a" ? own.b : own.a;
      const px = pts.xs[v]!;
      const py = pts.ys[v]!;
      const dl = Math.hypot(px - pts.xs[other]!, py - pts.ys[other]!);
      if (dl < 1e-9) continue;
      const dx = (px - pts.xs[other]!) / dl;
      const dy = (py - pts.ys[other]!) / dl;

      let touching = false;
      let touchingCut = false;
      let rayT = Infinity; // distance along the line to the first line it meets
      let raySeg = -1;
      let cutRayT = Infinity; // the same, for the first cut line only
      let cutRaySeg = -1;
      let nearD = Infinity; // distance to the nearest point of any other line
      let nearX = 0;
      let nearY = 0;
      for (const j of grid.get(cellKey(Math.floor(px / cell), Math.floor(py / cell))) ?? []) {
        if (j === i) continue;
        const s = segs[j]!;
        const ax = pts.xs[s.a]!;
        const ay = pts.ys[s.a]!;
        const rx = pts.xs[s.b]! - ax;
        const ry = pts.ys[s.b]! - ay;
        const len2 = rx * rx + ry * ry;
        if (len2 === 0) continue;
        const tn = Math.min(1, Math.max(0, ((px - ax) * rx + (py - ay) * ry) / len2));
        const d = Math.hypot(px - (ax + rx * tn), py - (ay + ry * tn));
        if (d <= SNAP) {
          touching = true;
          if (s.kind === CUT) {
            touchingCut = true;
            break;
          }
          continue; // meets another fold line: it may still stop a hair short of the cut beyond it
        }
        if (d < nearD) {
          nearD = d;
          nearX = ax + rx * tn;
          nearY = ay + ry * tn;
        }
        const den = dx * ry - dy * rx;
        if (Math.abs(den) < 1e-9 * Math.sqrt(len2)) continue; // parallel
        const t = ((ax - px) * ry - (ay - py) * rx) / den;
        const u = ((ax - px) * dy - (ay - py) * dx) / den;
        const eps = SNAP / Math.sqrt(len2);
        if (t > 0 && t <= reach && u >= -eps && u <= 1 + eps && t < rayT) {
          rayT = t;
          raySeg = j;
        }
        if (s.kind === CUT && t > 0 && t <= reach && u >= -eps && u <= 1 + eps && t < cutRayT) {
          cutRayT = t;
          cutRaySeg = j;
        }
      }
      if (touchingCut) continue;
      if (touching) {
        // A line that ends on another fold line but has the cut outline a hair beyond it (a flap corner next to a tab): carry it on to the cut, or the two sides stay one panel.
        if (cutRaySeg < 0 || cutRayT > tol * 0.5) continue;
        rayT = cutRayT;
        raySeg = cutRaySeg;
      }

      let tx: number;
      let ty: number;
      let cornerOf = -1; // segment whose corner may be used instead
      if (raySeg >= 0) {
        tx = px + dx * rayT;
        ty = py + dy * rayT;
        cornerOf = raySeg;
      } else if (nearD <= tol) {
        tx = nearX;
        ty = nearY;
      } else continue;

      let target = -1;
      if (cornerOf >= 0) {
        const s = segs[cornerOf]!;
        let best = tol * 0.25;
        for (const w of [s.a, s.b]) {
          const dw = Math.hypot(tx - pts.xs[w]!, ty - pts.ys[w]!);
          if (dw <= best) {
            best = dw;
            target = w;
          }
        }
      }
      if (target < 0) target = pts.at(tx, ty);
      if (target === v || target === other) continue;
      segs[i] = end === "a" ? { a: target, b: own.b, kind: own.kind } : { a: own.a, b: target, kind: own.kind };
      ends.set(v, Math.max(0, (ends.get(v) ?? 1) - 1));
      ends.set(target, (ends.get(target) ?? 0) + 1);
      joined++;
    }
  }
  return { joined, tolerance: tol };
}

export function detectFoldSetup(flat: FlatDieline, options: DetectOptions = {}): DetectResult {
  const warnings: string[] = [];
  const pts = new Points();

  // 1. Snap every point and collect segments.
  const segs: Seg[] = [];
  const loopSegs: number[][] = []; // for each closed cut path, its segment indices in order
  const addPath = (p: FlatPath, kind: number) => {
    if (!finitePath(p)) return;
    const ids: number[] = [];
    for (let i = 0; i + 1 < p.pts.length; i += 2) {
      const id = pts.at(p.pts[i]!, p.pts[i + 1]!);
      if (ids[ids.length - 1] !== id) ids.push(id);
    }
    if (p.closed && ids.length > 1 && ids[0] === ids[ids.length - 1]) ids.pop();
    if (ids.length < 2) return;
    const mine: number[] = [];
    const count = p.closed ? ids.length : ids.length - 1;
    for (let i = 0; i < count; i++) {
      const a = ids[i]!;
      const b = ids[(i + 1) % ids.length]!;
      if (a === b) continue;
      mine.push(segs.length);
      segs.push({ a, b, kind });
    }
    if (kind === CUT && p.closed && ids.length >= 3) loopSegs.push(mine);
  };
  for (const p of flat.cut) addPath(p, CUT);
  for (const p of flat.crease) addPath(p, CREASE);
  if (segs.length === 0) {
    return { setup: { rootId: "", panels: [], hinges: [] }, warnings: ["No usable cut or fold lines were found."] };
  }

  // 1b. Join fold-line ends that stop a hair short of the line they should reach.
  const gaps = closeFoldGaps(pts, segs);
  if (gaps.joined > 0) {
    warnings.push(`${gaps.joined} fold line ${gaps.joined === 1 ? "end was" : "ends were"} joined to a line up to ${gaps.tolerance.toFixed(1)} mm away (a small gap in the drawing).`);
  }

  // 2. Spatial grid over segments and vertices.
  const nVertsAtStart = pts.size;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < nVertsAtStart; i++) {
    minX = Math.min(minX, pts.xs[i]!);
    minY = Math.min(minY, pts.ys[i]!);
    maxX = Math.max(maxX, pts.xs[i]!);
    maxY = Math.max(maxY, pts.ys[i]!);
  }
  const cellSize = Math.max(Math.max(maxX - minX, maxY - minY) / 256, 0.5);
  const cellX = (x: number) => Math.floor((x - minX) / cellSize);
  const cellY = (y: number) => Math.floor((y - minY) / cellSize);
  const cellKey = (ix: number, iy: number) => ix * 4096 + iy;

  const ns = segs.length;
  const bx0 = new Float64Array(ns);
  const by0 = new Float64Array(ns);
  const bx1 = new Float64Array(ns);
  const by1 = new Float64Array(ns);
  const segCells = new Map<number, number[]>();
  segs.forEach((s, i) => {
    const ax = pts.xs[s.a]!;
    const ay = pts.ys[s.a]!;
    const bx = pts.xs[s.b]!;
    const by = pts.ys[s.b]!;
    bx0[i] = Math.min(ax, bx) - SNAP;
    by0[i] = Math.min(ay, by) - SNAP;
    bx1[i] = Math.max(ax, bx) + SNAP;
    by1[i] = Math.max(ay, by) + SNAP;
    for (let ix = cellX(bx0[i]!); ix <= cellX(bx1[i]!); ix++) {
      for (let iy = cellY(by0[i]!); iy <= cellY(by1[i]!); iy++) {
        const k = cellKey(ix, iy);
        const list = segCells.get(k);
        if (list) list.push(i);
        else segCells.set(k, [i]);
      }
    }
  });

  const splits: [number, number][][] = segs.map(() => []);
  const addSplit = (si: number, vid: number) => {
    const s = segs[si]!;
    if (vid === s.a || vid === s.b) return;
    const ax = pts.xs[s.a]!;
    const ay = pts.ys[s.a]!;
    const rx = pts.xs[s.b]! - ax;
    const ry = pts.ys[s.b]! - ay;
    const t = ((pts.xs[vid]! - ax) * rx + (pts.ys[vid]! - ay) * ry) / (rx * rx + ry * ry);
    splits[si]!.push([t, vid]);
  };

  // 3. Crossings between segments (new vertices where they cross).
  for (const [key, list] of segCells) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const s1 = list[i]!;
        const s2 = list[j]!;
        const mx = Math.max(bx0[s1]!, bx0[s2]!);
        const my = Math.max(by0[s1]!, by0[s2]!);
        if (mx > Math.min(bx1[s1]!, bx1[s2]!) || my > Math.min(by1[s1]!, by1[s2]!)) continue;
        if (cellKey(cellX(mx), cellY(my)) !== key) continue; // handled in another cell
        const A = segs[s1]!;
        const B = segs[s2]!;
        if (A.a === B.a || A.a === B.b || A.b === B.a || A.b === B.b) continue;
        const px = pts.xs[A.a]!;
        const py = pts.ys[A.a]!;
        const rx = pts.xs[A.b]! - px;
        const ry = pts.ys[A.b]! - py;
        const qx = pts.xs[B.a]!;
        const qy = pts.ys[B.a]!;
        const sx = pts.xs[B.b]! - qx;
        const sy = pts.ys[B.b]! - qy;
        const lr = Math.hypot(rx, ry);
        const ls = Math.hypot(sx, sy);
        const den = rx * sy - ry * sx;
        if (Math.abs(den) < 1e-9 * lr * ls) continue; // parallel: overlaps are handled by the vertex pass
        const t = ((qx - px) * sy - (qy - py) * sx) / den;
        const u = ((qx - px) * ry - (qy - py) * rx) / den;
        const tt = SNAP / lr;
        const tu = SNAP / ls;
        if (t < -tt || t > 1 + tt || u < -tu || u > 1 + tu) continue;
        const tc = Math.min(1, Math.max(0, t));
        const vid = pts.at(px + rx * tc, py + ry * tc);
        addSplit(s1, vid);
        addSplit(s2, vid);
      }
    }
  }

  // 4. Vertices lying on a segment (T junctions, overlapping lines).
  const vertCells = new Map<number, number[]>();
  for (let v = 0; v < pts.size; v++) {
    const k = cellKey(cellX(pts.xs[v]!), cellY(pts.ys[v]!));
    const list = vertCells.get(k);
    if (list) list.push(v);
    else vertCells.set(k, [v]);
  }
  for (let si = 0; si < ns; si++) {
    const s = segs[si]!;
    const ax = pts.xs[s.a]!;
    const ay = pts.ys[s.a]!;
    const rx = pts.xs[s.b]! - ax;
    const ry = pts.ys[s.b]! - ay;
    const len2 = rx * rx + ry * ry;
    const len = Math.sqrt(len2);
    const seen = new Set<number>();
    for (let ix = cellX(bx0[si]!); ix <= cellX(bx1[si]!); ix++) {
      for (let iy = cellY(by0[si]!); iy <= cellY(by1[si]!); iy++) {
        const list = vertCells.get(cellKey(ix, iy));
        if (!list) continue;
        for (const v of list) {
          if (v === s.a || v === s.b || seen.has(v)) continue;
          seen.add(v);
          const vx = pts.xs[v]! - ax;
          const vy = pts.ys[v]! - ay;
          const t = (vx * rx + vy * ry) / len2;
          if (t <= 0 || t >= 1) continue;
          if (Math.abs(vx * ry - vy * rx) / len <= SNAP) splits[si]!.push([t, v]);
        }
      }
    }
  }

  // 5. Edges between consecutive split points (a cut edge wins over a fold on the same line).
  const nv = pts.size;
  const edgeIndex = new Map<number, number>();
  const ea: number[] = [];
  const eb: number[] = [];
  const ekind: number[] = [];
  const addEdge = (u: number, v: number, kind: number) => {
    if (u === v) return;
    const lo = Math.min(u, v);
    const hi = Math.max(u, v);
    const key = lo * (nv + 1) + hi;
    const found = edgeIndex.get(key);
    if (found !== undefined) {
      if (kind === CUT) ekind[found] = CUT;
      return;
    }
    edgeIndex.set(key, ea.length);
    ea.push(lo);
    eb.push(hi);
    ekind.push(kind);
  };
  const chains: number[][] = segs.map((s, si) => {
    const list = splits[si]!.sort((p, q) => p[0] - q[0]);
    const chain = [s.a];
    for (const [, v] of list) if (chain[chain.length - 1] !== v) chain.push(v);
    if (chain[chain.length - 1] !== s.b) chain.push(s.b);
    return chain;
  });
  chains.forEach((chain, si) => {
    for (let i = 0; i + 1 < chain.length; i++) addEdge(chain[i]!, chain[i + 1]!, segs[si]!.kind);
  });

  // Closed cut loops as vertex id lists (for the odd/even material test).
  const loops: number[][] = [];
  for (const mine of loopSegs) {
    const loop: number[] = [];
    for (const si of mine) {
      const chain = chains[si]!;
      for (let i = 0; i + 1 < chain.length; i++) if (loop[loop.length - 1] !== chain[i]) loop.push(chain[i]!);
    }
    if (loop.length > 1 && loop[0] === loop[loop.length - 1]) loop.pop();
    if (loop.length >= 3 && Math.abs(flatSignedArea(loop.flatMap((v) => [pts.xs[v]!, pts.ys[v]!]))) > 1e-6) loops.push(loop);
  }

  // 6. Remove dangling edges (open slits and fold lines that end in the material).
  const ne = ea.length;
  const alive = new Array<boolean>(ne).fill(true);
  const adj: number[][] = Array.from({ length: nv }, () => []);
  for (let e = 0; e < ne; e++) {
    adj[ea[e]!]!.push(e);
    adj[eb[e]!]!.push(e);
  }
  const degree = adj.map((l) => l.length);
  const stack: number[] = [];
  for (let v = 0; v < nv; v++) if (degree[v] === 1) stack.push(v);
  let danglingCreases = 0;
  while (stack.length) {
    const v = stack.pop()!;
    if (degree[v] !== 1) continue;
    const e = adj[v]!.find((x) => alive[x]);
    if (e === undefined) continue;
    alive[e] = false;
    if (ekind[e] === CREASE) danglingCreases++;
    degree[ea[e]!]!--;
    degree[eb[e]!]!--;
    const other = ea[e] === v ? eb[e]! : ea[e]!;
    if (degree[other] === 1) stack.push(other);
  }
  if (danglingCreases > 0) warnings.push(`${danglingCreases} fold line ${danglingCreases === 1 ? "piece ends" : "pieces end"} inside a panel or does not connect two panels, so it was ignored.`);

  // 7. Half-edges: h = 2e goes ea -> eb, h = 2e+1 goes eb -> ea.
  const origin = (h: number) => ((h & 1) === 0 ? ea[h >> 1]! : eb[h >> 1]!);
  const dest = (h: number) => ((h & 1) === 0 ? eb[h >> 1]! : ea[h >> 1]!);
  const angle = new Float64Array(2 * ne);
  const out: number[][] = Array.from({ length: nv }, () => []);
  for (let e = 0; e < ne; e++) {
    if (!alive[e]) continue;
    for (const h of [2 * e, 2 * e + 1]) {
      angle[h] = Math.atan2(pts.ys[dest(h)]! - pts.ys[origin(h)]!, pts.xs[dest(h)]! - pts.xs[origin(h)]!);
      out[origin(h)]!.push(h);
    }
  }
  const pos = new Int32Array(2 * ne);
  for (const list of out) {
    list.sort((p, q) => angle[p]! - angle[q]!);
    list.forEach((h, i) => (pos[h] = i));
  }
  const next = (h: number) => {
    const list = out[dest(h)]!;
    return list[(pos[h ^ 1]! - 1 + list.length) % list.length]!;
  };

  const faceOf = new Int32Array(2 * ne).fill(-1);
  const visited = new Uint8Array(2 * ne);
  const faces: Face[] = [];
  const innerWalks: number[] = []; // first vertex of each negative (hole or outer) walk
  for (let e = 0; e < ne; e++) {
    if (!alive[e]) continue;
    for (const start of [2 * e, 2 * e + 1]) {
      if (visited[start]) continue;
      const walk: number[] = [];
      let h = start;
      do {
        visited[h] = 1;
        walk.push(h);
        h = next(h);
      } while (h !== start);
      const vids = walk.map(origin);
      const area = flatSignedArea(vids.flatMap((v) => [pts.xs[v]!, pts.ys[v]!]));
      if (area > 1e-9) {
        // Split a boundary that touches itself (bridges, spikes) into simple cycles.
        const cycles: number[][] = [];
        const st: number[] = [];
        const where = new Map<number, number>();
        for (const v of vids) {
          const at = where.get(v);
          if (at !== undefined) {
            const cyc = st.splice(at);
            for (const c of cyc) where.delete(c);
            cycles.push(cyc);
            where.set(v, st.length);
            st.push(v);
          } else {
            where.set(v, st.length);
            st.push(v);
          }
        }
        cycles.push(st);
        let best: number[] | undefined;
        let bestArea = 0;
        let holes = 0;
        let extra = 0;
        for (const c of cycles) {
          if (c.length < 3) continue;
          const a = flatSignedArea(c.flatMap((v) => [pts.xs[v]!, pts.ys[v]!]));
          if (a > 1e-9) {
            if (a > bestArea) {
              if (best) extra++;
              best = c;
              bestArea = a;
            } else extra++;
          } else if (a < -1e-9) holes++;
        }
        const fi = faces.length;
        for (const hh of walk) faceOf[hh] = fi;
        faces.push({ vids: best ?? vids, area: bestArea || area, holes, extraParts: extra, material: false });
      } else if (area < -1e-9) {
        innerWalks.push(vids[0]!);
      }
    }
  }

  // 8. Material test: inside an odd number of closed cut loops.
  const loopBounds = loops.map((l) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const v of l) {
      x0 = Math.min(x0, pts.xs[v]!);
      y0 = Math.min(y0, pts.ys[v]!);
      x1 = Math.max(x1, pts.xs[v]!);
      y1 = Math.max(y1, pts.ys[v]!);
    }
    return [x0, y0, x1, y1] as const;
  });
  let slivers = 0;
  for (const f of faces) {
    // Probe a point just inside the longest boundary edge.
    let bi = 0;
    let bl = -1;
    for (let i = 0; i < f.vids.length; i++) {
      const a = f.vids[i]!;
      const b = f.vids[(i + 1) % f.vids.length]!;
      const l = Math.hypot(pts.xs[b]! - pts.xs[a]!, pts.ys[b]! - pts.ys[a]!);
      if (l > bl) {
        bl = l;
        bi = i;
      }
    }
    const a = f.vids[bi]!;
    const b = f.vids[(bi + 1) % f.vids.length]!;
    const dx = pts.xs[b]! - pts.xs[a]!;
    const dy = pts.ys[b]! - pts.ys[a]!;
    const px = (pts.xs[a]! + pts.xs[b]!) / 2 - (dy / bl) * PROBE;
    const py = (pts.ys[a]! + pts.ys[b]!) / 2 + (dx / bl) * PROBE;
    let depth = 0;
    loops.forEach((loop, i) => {
      const bb = loopBounds[i]!;
      if (px < bb[0] || px > bb[2] || py < bb[1] || py > bb[3]) return;
      if (insideLoop(pts.xs, pts.ys, loop, px, py)) depth++;
    });
    if (depth % 2 === 1) {
      if (f.area < MIN_FACE_AREA) slivers++;
      else f.material = true;
    }
  }
  if (options.everyPanel) {
    // Boards that are cut apart share their edges, so not every one has a closed outline of its own. Here all that is enclosed is a panel,
    // but for the holes: what lies free inside a panel.
    const of = Array.from({ length: pts.xs.length }, (_, i) => i);
    const top = (v: number): number => (of[v] === v ? v : (of[v] = top(of[v]!)));
    for (let e = 0; e < ne; e++) if (alive[e]) of[top(ea[e]!)] = top(eb[e]!);
    for (const f of faces) {
      const v = f.vids[0]!;
      f.material = f.area >= MIN_FACE_AREA && !faces.some((g) => g !== f && g.area > f.area && top(g.vids[0]!) !== top(v) && insideLoop(pts.xs, pts.ys, g.vids, pts.xs[v]!, pts.ys[v]!));
    }
  }
  if (slivers > 0) warnings.push(`${slivers} tiny ${slivers === 1 ? "region" : "regions"} (under ${MIN_FACE_AREA} mm2) ${slivers === 1 ? "was" : "were"} ignored.`);

  // Which material face (if any) contains each inner walk (a hole or cut-out inside a panel).
  const holesIn = new Map<number, number>();
  faces.forEach((f, fi) => {
    if (f.holes > 0) holesIn.set(fi, f.holes);
  });
  for (const v of innerWalks) {
    let host = -1;
    let hostArea = Infinity;
    for (let fi = 0; fi < faces.length; fi++) {
      const f = faces[fi]!;
      if (!f.material || f.area >= hostArea) continue;
      if (f.vids.includes(v)) continue;
      if (insideLoop(pts.xs, pts.ys, f.vids, pts.xs[v]!, pts.ys[v]!)) {
        host = fi;
        hostArea = f.area;
      }
    }
    if (host >= 0) holesIn.set(host, (holesIn.get(host) ?? 0) + 1);
  }

  // 8b. A cut-out that a fold line closes (a handle slot: a U-shaped cut that starts and ends on a fold) is not a panel. Its region
  // has no closed cut shape of its own, only open cut lines and folds, and it sits inside another panel. It is empty space.
  // Its cut is one run. A region with two or more separate cuts between its folds is a wall with a slit on two sides (the side wall
  // of a tray, cut loose from the corner flaps above and below it), so it stays a panel. The dashes of a perforated line that closes
  // a thumb notch lie on the fold line itself and do not count.
  const loopEdge = new Set<number>();
  for (const l of loops) {
    for (let i = 0; i < l.length; i++) {
      const a = l[i]!;
      const b = l[(i + 1) % l.length]!;
      loopEdge.add(Math.min(a, b) * (nv + 1) + Math.max(a, b));
    }
  }
  const openCuts = new Array<number>(faces.length).fill(0);
  const closedCuts = new Array<number>(faces.length).fill(0);
  const openToVoid = new Array<number>(faces.length).fill(0);
  for (let e = 0; e < ne; e++) {
    if (!alive[e] || ekind[e] !== CUT) continue;
    const isLoop = loopEdge.has(Math.min(ea[e]!, eb[e]!) * (nv + 1) + Math.max(ea[e]!, eb[e]!));
    for (const h of [2 * e, 2 * e + 1]) {
      const f = faceOf[h]!;
      if (f < 0 || !faces[f]!.material) continue;
      if (isLoop) closedCuts[f]!++;
      else {
        openCuts[f]!++;
        const other = faceOf[h ^ 1]!;
        if (other < 0 || !faces[other]!.material) openToVoid[f]!++;
      }
    }
  }
  const cutEdge = new Set<number>();
  for (let e = 0; e < ne; e++) if (alive[e] && ekind[e] === CUT) cutEdge.add(Math.min(ea[e]!, eb[e]!) * (nv + 1) + Math.max(ea[e]!, eb[e]!));
  const isWall = (vids: readonly number[]) => {
    const next = (i: number) => vids[(i + 1) % vids.length]!;
    const cut = vids.map((a, i) => cutEdge.has(Math.min(a, next(i)) * (nv + 1) + Math.max(a, next(i))));
    const start = cut.indexOf(false);
    if (start < 0) return false;
    const folds = vids.flatMap((a, i) => (cut[i] ? [] : [a, next(i)]));
    const from = folds[0]!;
    const far = (v: number) => Math.hypot(pts.xs[v]! - pts.xs[from]!, pts.ys[v]! - pts.ys[from]!);
    const to = folds.reduce((m, v) => (far(v) > far(m) ? v : m), from);
    const dx = pts.xs[to]! - pts.xs[from]!;
    const dy = pts.ys[to]! - pts.ys[from]!;
    const offLine = (v: number) => Math.abs((pts.xs[v]! - pts.xs[from]!) * dy - (pts.ys[v]! - pts.ys[from]!) * dx) > 0.1 * Math.hypot(dx, dy);
    const oneLine = !folds.some(offLine);
    // Walk round from a fold and count the runs of cut line.
    let runs = 0;
    let counted = false;
    for (let k = 0; k < vids.length; k++) {
      const i = (start + k) % vids.length;
      if (!cut[i]) counted = false;
      else if (!counted && (!oneLine || offLine(vids[i]!) || offLine(next(i)))) {
        counted = true;
        runs++;
      }
    }
    return runs >= 2;
  };
  const pocket = new Set<number>();
  if (!options.everyPanel) faces.forEach((f, fi) => {
    if (f.material && openCuts[fi]! > 0 && closedCuts[fi] === 0 && openToVoid[fi] === 0 && !isWall(f.vids)) pocket.add(fi);
  });
  for (const fi of pocket) faces[fi]!.material = false;
  if (pocket.size > 0) warnings.push(`${pocket.size} cut-out${pocket.size === 1 ? "" : "s"} that ${pocket.size === 1 ? "starts and ends" : "start and end"} on a fold line (a handle slot, for example) ${pocket.size === 1 ? "was" : "were"} left as empty space, not a panel.`);

  const materialFaces = faces.map((f, i) => (f.material ? i : -1)).filter((i) => i >= 0);
  if (materialFaces.length === 0) {
    return { setup: { rootId: "", panels: [], hinges: [] }, warnings: [...warnings, "No closed panel shapes were found. Check that the outer cut outline is closed."] };
  }

  // Outline of each material face with straight-through vertices removed (used to test hinge lines).
  const flatOf = (vids: readonly number[]) => vids.flatMap((v) => [pts.xs[v]!, pts.ys[v]!]);
  const maxPoly = new Map<number, number[]>();
  for (const fi of materialFaces) maxPoly.set(fi, flatOf(simplifyLoop(faces[fi]!.vids, pts.xs, pts.ys, new Set())));

  // 9. Fold lines between two material faces.
  const pairEdges = new Map<string, number[]>();
  let sameFace = 0;
  let notBetweenPanels = 0;
  for (let e = 0; e < ne; e++) {
    if (!alive[e] || ekind[e] !== CREASE) continue;
    const f1 = faceOf[2 * e]!;
    const f2 = faceOf[2 * e + 1]!;
    if (f1 >= 0 && f1 === f2) {
      sameFace++;
      continue;
    }
    if (f1 < 0 || f2 < 0 || !faces[f1]!.material || !faces[f2]!.material) {
      if (!pocket.has(f1) && !pocket.has(f2)) notBetweenPanels++;
      continue;
    }
    const key = `${Math.min(f1, f2)}:${Math.max(f1, f2)}`;
    const list = pairEdges.get(key);
    if (list) list.push(e);
    else pairEdges.set(key, [e]);
  }
  if (sameFace > 0) warnings.push(`${sameFace} fold line ${sameFace === 1 ? "piece has" : "pieces have"} the same panel on both sides, so ${sameFace === 1 ? "it was" : "they were"} ignored.`);
  if (notBetweenPanels > 0) warnings.push(`${notBetweenPanels} fold line ${notBetweenPanels === 1 ? "piece does" : "pieces do"} not separate two panels (for example along a cut-out), so ${notBetweenPanels === 1 ? "it was" : "they were"} ignored.`);

  interface Candidate {
    readonly fa: number;
    readonly fb: number;
    readonly lo: number;
    readonly hi: number;
  }
  const candidates: Candidate[] = [];
  const pairKeys = [...pairEdges.keys()].sort((p, q) => {
    const [a1, b1] = p.split(":").map(Number) as [number, number];
    const [a2, b2] = q.split(":").map(Number) as [number, number];
    return a1 - a2 || b1 - b2;
  });
  let curvedPairs = 0;
  let lostPairs = 0;
  for (const key of pairKeys) {
    const [fa, fb] = key.split(":").map(Number) as [number, number];
    const edges = pairEdges.get(key)!;
    const len = (e: number) => Math.hypot(pts.xs[ea[e]!]! - pts.xs[eb[e]!]!, pts.ys[ea[e]!]! - pts.ys[eb[e]!]!);
    edges.sort((p, q) => len(q) - len(p) || p - q);

    interface Group {
      px: number;
      py: number;
      ux: number;
      uy: number;
      items: { t0: number; t1: number; v0: number; v1: number; len: number }[];
    }
    const groups: Group[] = [];
    for (const e of edges) {
      const ax = pts.xs[ea[e]!]!;
      const ay = pts.ys[ea[e]!]!;
      const bx = pts.xs[eb[e]!]!;
      const by = pts.ys[eb[e]!]!;
      let g = groups.find((c) => Math.abs((ax - c.px) * c.uy - (ay - c.py) * c.ux) <= HINGE_TOLERANCE && Math.abs((bx - c.px) * c.uy - (by - c.py) * c.ux) <= HINGE_TOLERANCE);
      if (!g) {
        const l = len(e);
        g = { px: ax, py: ay, ux: (bx - ax) / l, uy: (by - ay) / l, items: [] };
        groups.push(g);
      }
      const t0 = (ax - g.px) * g.ux + (ay - g.py) * g.uy;
      const t1 = (bx - g.px) * g.ux + (by - g.py) * g.uy;
      g.items.push(t0 <= t1 ? { t0, t1, v0: ea[e]!, v1: eb[e]!, len: len(e) } : { t0: t1, t1: t0, v0: eb[e]!, v1: ea[e]!, len: len(e) });
    }
    const extent = (items: Group["items"]) => Math.max(...items.map((i) => i.t1)) - Math.min(...items.map((i) => i.t0));
    const ranked = [...groups].sort((p, q) => extent(q.items) - extent(p.items));
    const best = ranked[0]!;
    const otherLength = ranked.slice(1).reduce((s, g) => s + g.items.reduce((x, i) => x + i.len, 0), 0);
    if (otherLength >= MIN_HINGE_LENGTH) curvedPairs++;

    const endpoints = (items: Group["items"]) => {
      let lo = items[0]!;
      let hi = items[0]!;
      for (const i of items) {
        if (i.t0 < lo.t0) lo = i;
        if (i.t1 > hi.t1) hi = i;
      }
      return { lo: lo.v0, hi: hi.v1 };
    };
    const fits = (lo: number, hi: number) => {
      if (Math.hypot(pts.xs[hi]! - pts.xs[lo]!, pts.ys[hi]! - pts.ys[lo]!) < MIN_HINGE_LENGTH) return false;
      const line: [number, number, number, number] = [pts.xs[lo]!, pts.ys[lo]!, pts.xs[hi]!, pts.ys[hi]!];
      return segmentOnPolygonEdge(maxPoly.get(fa)!, line) && segmentOnPolygonEdge(maxPoly.get(fb)!, line);
    };
    let { lo, hi } = endpoints(best.items);
    if (!fits(lo, hi)) {
      // The fold line is interrupted by something that is not straight: use the longest unbroken run.
      const sorted = [...best.items].sort((p, q) => p.t0 - q.t0);
      let runs: Group["items"][] = [];
      for (const it of sorted) {
        const last = runs[runs.length - 1];
        if (last && it.t0 - last[last.length - 1]!.t1 <= HINGE_TOLERANCE) last.push(it);
        else runs.push([it]);
      }
      runs = runs.sort((p, q) => extent(q) - extent(p));
      const r = runs[0] ? endpoints(runs[0]) : undefined;
      if (!r || !fits(r.lo, r.hi)) {
        lostPairs++;
        continue;
      }
      lo = r.lo;
      hi = r.hi;
    }
    candidates.push({ fa, fb, lo, hi });
  }
  if (curvedPairs > 0) warnings.push(`${curvedPairs} pair${curvedPairs === 1 ? "" : "s"} of panels share fold lines that are not on one straight line. Only the longest straight fold was used for each.`);
  if (lostPairs > 0) warnings.push(`${lostPairs} fold line${lostPairs === 1 ? "" : "s"} between panels could not be used because ${lostPairs === 1 ? "it does" : "they do"} not run along a straight edge of both panels.`);

  // 10. Spanning tree from the largest panel.
  let root = materialFaces[0]!;
  for (const fi of materialFaces) if (faces[fi]!.area > faces[root]!.area + 1e-9) root = fi;
  const neighbours = new Map<number, { other: number; cand: number }[]>();
  // Fold lines the admin chose to keep open (a seam of a ring of panels) are not used as hinges.
  const keepOpen = (options.openLines ?? []).filter((o) => o.length === 4 && o.every(Number.isFinite));
  const isKeptOpen = (c: { lo: number; hi: number }) => {
    const [ax, ay, bx, by] = [pts.xs[c.lo]!, pts.ys[c.lo]!, pts.xs[c.hi]!, pts.ys[c.hi]!];
    const near = (x: number, y: number, u: number, v: number) => Math.hypot(x - u, y - v) <= OPEN_MATCH;
    return keepOpen.some((o) => (near(ax, ay, o[0]!, o[1]!) && near(bx, by, o[2]!, o[3]!)) || (near(ax, ay, o[2]!, o[3]!) && near(bx, by, o[0]!, o[1]!)));
  };
  candidates.forEach((c, i) => {
    if (isKeptOpen(c)) return;
    for (const [x, y] of [
      [c.fa, c.fb],
      [c.fb, c.fa],
    ] as const) {
      const l = neighbours.get(x) ?? [];
      l.push({ other: y, cand: i });
      neighbours.set(x, l);
    }
  });
  for (const l of neighbours.values()) l.sort((p, q) => p.other - q.other);
  const lengths = candidates.map((c) => Math.hypot(pts.xs[c.hi]! - pts.xs[c.lo]!, pts.ys[c.hi]! - pts.ys[c.lo]!));
  const hingeLength = (cand: number) => lengths[cand]!;
  const depth = new Map<number, number>();
  const parentOf = new Map<number, number>();
  const treeHinges: { parent: number; child: number; cand: number }[] = [];
  const used = new Set<number>();
  /** Grow the spanning tree of one piece from its base panel; returns how many panels it has. */
  // A "weak" fold line is a tiny shared edge (a flap corner touching a neighbour) between two panels that both have a much longer one elsewhere.
  // The tree is grown without them first; they only join a panel that nothing else reaches.
  const longest = new Map<number, number>();
  candidates.forEach((c, i) => {
    for (const fi of [c.fa, c.fb]) longest.set(fi, Math.max(longest.get(fi) ?? 0, hingeLength(i)));
  });
  const weak = candidates.map((c, i) => lengths[i]! < 0.2 * longest.get(c.fa)! && lengths[i]! < 0.2 * longest.get(c.fb)!);
  const isWeak = (cand: number) => weak[cand]!;
  const grow = (base: number): number => {
    depth.set(base, 0);
    const queue = [base];
    for (const allowWeak of [false, true]) {
      for (let qi = 0; qi < queue.length; qi++) {
        const u = queue[qi]!;
        for (const { other, cand } of neighbours.get(u) ?? []) {
          if (depth.has(other)) continue;
          if (!allowWeak && isWeak(cand)) continue;
          // Several panels one step nearer the base may reach this one: take the longest shared fold line, not just the first.
          let from = u;
          let via = cand;
          let best = hingeLength(cand);
          for (const alt of neighbours.get(other) ?? []) {
            if (depth.get(alt.other) !== depth.get(u) || (!allowWeak && isWeak(alt.cand))) continue;
            const l = hingeLength(alt.cand);
            if (l > best + 1e-9) {
              best = l;
              from = alt.other;
              via = alt.cand;
            }
          }
          depth.set(other, depth.get(u)! + 1);
          parentOf.set(other, from);
          treeHinges.push({ parent: from, child: other, cand: via });
          used.add(via);
          queue.push(other);
        }
      }
    }
    return queue.length;
  };
  grow(root);
  // Other pieces on the sheet (a lid next to the box): each one with at least two panels becomes an extra part.
  const partRoots: number[] = [];
  const lonely: number[] = [];
  for (;;) {
    const rest = materialFaces.filter((fi) => !depth.has(fi) && !lonely.includes(fi));
    if (rest.length === 0) break;
    let base = rest[0]!;
    for (const fi of rest) if (faces[fi]!.area > faces[base]!.area + 1e-9) base = fi;
    // A piece is a group of panels joined by fold lines; a single panel on its own is not folded.
    const seen = new Set<number>([base]);
    const q = [base];
    for (let qi = 0; qi < q.length; qi++) {
      for (const { other } of neighbours.get(q[qi]!) ?? []) {
        if (!seen.has(other) && !depth.has(other)) {
          seen.add(other);
          q.push(other);
        }
      }
    }
    if (!options.everyPanel && (seen.size < 2 || partRoots.length >= 8)) {
      lonely.push(base);
      continue;
    }
    grow(base);
    partRoots.push(base);
  }
  if (partRoots.length > 0) {
    warnings.push(`The sheet has ${partRoots.length + 1} separate pieces. The largest panel's piece is the main body; ${partRoots.length === 1 ? "the other is an extra part" : `the other ${partRoots.length} are extra parts`} that you place in 3D (for example as a lid).`);
  }
  const unreachable = materialFaces.filter((fi) => !depth.has(fi));
  if (unreachable.length > 0) {
    const where = unreachable.map((fi) => {
      const c = flatCentroid(flatOf(faces[fi]!.vids));
      return `(${c.x.toFixed(1)}, ${c.y.toFixed(1)})`;
    });
    warnings.push(`${unreachable.length} panel${unreachable.length === 1 ? " is" : "s are"} not connected to the main body by a fold line and ${unreachable.length === 1 ? "was" : "were"} left out. Near x, y (mm): ${where.join(", ")}.`);
  }

  // 11. Ids and labels: reading order of panel centres (left to right, then top to bottom).
  const kept = [...depth.keys()];
  const centre = new Map(kept.map((fi) => [fi, flatCentroid(flatOf(faces[fi]!.vids))]));
  kept.sort((p, q) => {
    const a = centre.get(p)!;
    const b = centre.get(q)!;
    return Math.round(a.x) - Math.round(b.x) || a.y - b.y || a.x - b.x;
  });
  const idOf = new Map(kept.map((fi, i) => [fi, `p${i + 1}`]));
  const labelOf = new Map(kept.map((fi, i) => [fi, `Panel ${i + 1}`]));

  // Hinges numbered in tree order.
  const hingeList = treeHinges.map((t, i) => ({ ...t, id: `h${i + 1}`, c: candidates[t.cand]! }));
  const keepVerts = new Map<number, Set<number>>();
  for (const h of hingeList) {
    for (const fi of [h.parent, h.child]) {
      const s = keepVerts.get(fi) ?? new Set<number>();
      s.add(h.c.lo);
      s.add(h.c.hi);
      keepVerts.set(fi, s);
    }
  }

  const panels: FoldPanelSpec[] = kept.map((fi) => {
    const f = faces[fi]!;
    const simple = simplifyLoop(f.vids, pts.xs, pts.ys, keepVerts.get(fi) ?? new Set());
    // Start at the top-left vertex so the output does not depend on where the walk began.
    let s = 0;
    for (let i = 1; i < simple.length; i++) {
      const a = simple[i]!;
      const b = simple[s]!;
      if (pts.ys[a]! < pts.ys[b]! - 1e-9 || (Math.abs(pts.ys[a]! - pts.ys[b]!) <= 1e-9 && pts.xs[a]! < pts.xs[b]!)) s = i;
    }
    const polygon = flatOf([...simple.slice(s), ...simple.slice(0, s)]);
    const d = depth.get(fi)!;
    let role: FoldPanelSpec["role"] = "body";
    if (d >= 2) {
      const parent = faces[parentOf.get(fi)!]!;
      role = f.area >= 0.6 * parent.area ? "closure" : "tuck";
    }
    return { id: idOf.get(fi)!, label: labelOf.get(fi)!, role, printable: role !== "tuck", polygon };
  });
  panels.sort((p, q) => Number(p.id.slice(1)) - Number(q.id.slice(1)));

  const hinges: FoldHingeSpec[] = hingeList.map((h) => ({
    id: h.id,
    parentId: idOf.get(h.parent)!,
    childId: idOf.get(h.child)!,
    line: [pts.xs[h.c.lo]!, pts.ys[h.c.lo]!, pts.xs[h.c.hi]!, pts.ys[h.c.hi]!],
    angleDeg: 90,
    order: depth.get(h.child)!,
  }));

  for (const fi of kept) {
    const n = holesIn.get(fi) ?? 0;
    if (n > 0) warnings.push(`${labelOf.get(fi)} has ${n} hole${n === 1 ? "" : "s"} (a window or cut-out) inside it. ${n === 1 ? "It is" : "They are"} cut through in 3D when ${n === 1 ? "it lies" : "they lie"} clear of the panel's edges.`);
    if (faces[fi]!.extraParts > 0) warnings.push(`${labelOf.get(fi)} touches itself at a point. Only its largest part is used.`);
  }

  const setup: FoldSetup = {
    rootId: idOf.get(root)!,
    panels,
    hinges,
    ...(partRoots.length > 0 ? { parts: partRoots.map((fi) => ({ rootId: idOf.get(fi)!, placement: { mode: "open" as const, openDeg: 30 } })) } : {}),
  };
  // Rings: every fold line that was left out because it would close a loop, with the other fold lines of that loop.
  const hingeOfChild = new Map(treeHinges.map((t) => [t.child, t.cand]));
  const lineOf = (cand: number, a: number, b: number): FoldRingLine => {
    const c = candidates[cand]!;
    return { line: [pts.xs[c.lo]!, pts.ys[c.lo]!, pts.xs[c.hi]!, pts.ys[c.hi]!], a: idOf.get(a)!, b: idOf.get(b)! };
  };
  const upChain = (f: number) => {
    const out = [f];
    while (parentOf.has(out[out.length - 1]!)) out.push(parentOf.get(out[out.length - 1]!)!);
    return out;
  };
  const rings: FoldRing[] = [];
  let tiny = 0;
  candidates.forEach((c, i) => {
    if (used.has(i) || !depth.has(c.fa) || !depth.has(c.fb)) return;
    const ca = upChain(c.fa);
    const cb = upChain(c.fb);
    const meet = ca.find((f) => cb.includes(f));
    if (meet === undefined) return;
    const ring: FoldRingLine[] = [];
    for (const chain of [ca, cb]) {
      for (let k = 0; chain[k] !== meet; k++) {
        const child = chain[k]!;
        ring.push(lineOf(hingeOfChild.get(child)!, child, chain[k + 1]!));
      }
    }
    const open = lineOf(i, c.fa, c.fb);
    // A very short shared edge (a corner of one panel touching another) is not a fold: nothing to decide, so it is left out of the list.
    const len = (l: FoldRingLine) => Math.hypot(l.line[2] - l.line[0], l.line[3] - l.line[1]);
    if (!isKeptOpen(c) && len(open) < Math.max(TINY_SEAM_MM, TINY_SEAM_SHARE * Math.max(...ring.map(len)))) {
      tiny++;
      return;
    }
    rings.push({ open, lines: [open, ...ring] });
  });
  if (rings.length > 0) warnings.push(`${rings.length} fold line${rings.length === 1 ? "" : "s"} would fold a panel back onto one it is already attached to (a loop), so ${rings.length === 1 ? "it was" : "they were"} left open as a slit.`);
  if (tiny > 0) warnings.push(`${tiny} very short shared edge${tiny === 1 ? "" : "s"} between panels (a corner touching another panel) ${tiny === 1 ? "was" : "were"} ignored: ${tiny === 1 ? "it is" : "they are"} not real folds.`);
  return { setup: deepestAsMain(setup), warnings, ...(rings.length > 0 ? { loops: rings } : {}) };
}
