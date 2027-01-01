import { flatPoint, foldTree, pieceRoots, PRINTED_NORMAL, transformDirection, transformPoint, type Hinge, type Mat4, type Panel, type Vec2, type Vec3 } from "@packaging/dieline-engine";
import { boxOf, tidy } from "./rigid-boards";

/**
 * The corners of hard boards that are folded up and wrapped in paper. Some files cut fingers there that go into each other; they are
 * filled. For the rest it depends on what the drawing measures:
 * - The outside of the box (a fold with `depth`: the paper around the boards bends on its line). Both boards reach the corner, so both are
 *   cut at a slant there, at the folds and where they stand next to each other without one: as thick boards joined by the thin paper.
 * - The inside of the box. Where two boards stand next to each other without a fold a corner of one board thickness stays open, and one of
 *   the two reaches over the edge of the other.
 */

interface CornerPanel {
  id: string;
  poly: Vec2[];
  /** How much further in the inside face ends, for each edge (`Panel.inset`). */
  inset?: number[];
}
type Axis = "x" | "y";
/** A free edge of a panel: where nothing is folded. */
interface Edge {
  panel: CornerPanel;
  axis: Axis;
  /** 0 = its low end on that axis, 1 = its high end. */
  end: 0 | 1;
  at: number;
  /** The panel is so long on that axis. */
  reach: number;
  /** In the closed box: both ends of the edge, and which way is out of the panel. */
  from: Vec3;
  to: Vec3;
  out: Vec3;
}

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const minus = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
/** A fold that goes further than this has no slanted edges: the boards would lie in each other. */
const MOST = 120;
/** How far under the inside face a fold turns (`Hinge.depth`) when the drawing has the outside of the box. 0 = a fold that only bends outward, or all the way back. */
export function foldDepth(h: Pick<Hinge, "foldAngleDeg" | "earlier">, t: number): number {
  const most = Math.max(h.foldAngleDeg, ...(h.earlier ?? []).map((f) => f.angleDeg));
  return most > 0 && most <= MOST ? t : 0;
}

/** Slant the part of the edges of a panel that lies on this line (an axis and where on it), from `lo` to `hi`. A rest shorter than `t` goes with it. */
function slant(p: CornerPanel, axis: Axis, at: number, [lo, hi]: readonly [number, number], depth: number, t: number): void {
  const other = axis === "x" ? "y" : "x";
  const poly: Vec2[] = [];
  const inset: number[] = [];
  // What is left of a filled finger would be an edge without a length.
  if (!p.inset) p.poly = tidy(p.poly);
  p.poly.forEach((v, i) => {
    const w = p.poly[(i + 1) % p.poly.length]!;
    const was = p.inset?.[i] ?? 0;
    const [a, b] = [Math.min(v[other], w[other]), Math.max(v[other], w[other])];
    const [from, to] = [lo - a < t ? a : lo, b - hi < t ? b : hi];
    if (Math.abs(v[axis] - at) > 0.1 || Math.abs(w[axis] - at) > 0.1 || to - from < 0.5) {
      poly.push(v);
      inset.push(was);
      return;
    }
    // The edge in up to three parts, in the order of the outline.
    const parts = [[a, from, was], [from, to, Math.max(was, depth)], [to, b, was]].filter(([x, y]) => y! - x! > 0.01) as [number, number, number][];
    const onward = v[other] <= w[other];
    for (const [x, y, d] of onward ? parts : [...parts].reverse()) {
      const start = onward ? x : y;
      poly.push(Math.abs(start - v[other]) < 1e-9 ? v : { ...v, [other]: start });
      inset.push(d);
    }
  });
  p.poly = poly;
  p.inset = inset;
}

const EDGES = [["x", 0], ["x", 1], ["y", 0], ["y", 1]] as const;

/**
 * Changes the outlines of these panels. `hinges` as they are in the closed box, `t` = thickness of the board. Returns the panels that now
 * reach over another board at their high end on that axis: a part is put in its place by its size without that.
 */
export function closeCorners(panels: readonly CornerPanel[], hinges: readonly Hinge[], t: number): Map<string, Axis> {
  const over = new Map<string, Axis>();
  if (!(t > 0)) return over;
  const isFree = (p: CornerPanel, axis: Axis, at: number) => !hinges.some((h) => (h.parentId === p.id || h.childId === p.id) && Math.abs(h.a[axis] - at) < 1.3 * t && Math.abs(h.b[axis] - at) < 1.3 * t);
  const sideOf = (p: CornerPanel, axis: Axis, end: 0 | 1) => boxOf(p.poly)[`${axis}${end}`];
  const moveEdge = (p: CornerPanel, axis: Axis, from: number, to: number, near: number) => { p.poly = p.poly.map((v) => (Math.abs(v[axis] - from) < near ? { ...v, [axis]: to } : v)); };
  // Fingers are as deep as the board is thick. What is deeper is a real cut, such as the one for a thumb.
  const fingers = new Set<string>();
  for (const p of panels) for (const [axis, end] of EDGES) {
    const at = sideOf(p, axis, end);
    if (!isFree(p, axis, at)) continue;
    if (p.poly.some((v) => Math.abs(v[axis] - at) > 0.3 * t && Math.abs(v[axis] - at) < 1.3 * t)) fingers.add(`${p.id} ${axis}${end}`);
    moveEdge(p, axis, at, at, 1.3 * t);
  }

  const tree = { panels: panels.map((p): Panel => ({ id: p.id, role: "body", label: "", polygon: p.poly, printable: true })), hinges };
  const roots = pieceRoots(tree);
  const world = new Map<string, Mat4>();
  for (const rootId of new Set(roots.values())) {
    const own = foldTree({ rootId, panels: tree.panels.filter((p) => roots.get(p.id) === rootId), hinges: hinges.filter((h) => roots.get(h.childId) === rootId) });
    own.forEach((m, id) => world.set(id, m));
  }
  const parent = new Map(hinges.map((h) => [h.childId, h.parentId]));
  const depth = (id: string) => { let n = 0; for (let at = id; parent.has(at) && n <= panels.length; n++) at = parent.get(at)!; return n; };

  const placed = panels.flatMap((p) => {
    const m = world.get(p.id);
    if (!m) return [];
    const b = boxOf(p.poly);
    const edges = EDGES.flatMap(([axis, end]): Edge[] => {
      const at = b[`${axis}${end}`];
      if (!isFree(p, axis, at)) return [];
      const [from, to] = axis === "x" ? [{ x: at, y: b.y0 }, { x: at, y: b.y1 }] : [{ x: b.x0, y: at }, { x: b.x1, y: at }];
      const sign = end === 1 ? 1 : -1;
      return [{ panel: p, axis, end, at, reach: axis === "x" ? b.w : b.h, from: transformPoint(m, flatPoint(from)), to: transformPoint(m, flatPoint(to)), out: transformDirection(m, axis === "x" ? { x: sign, y: 0, z: 0 } : { x: 0, y: sign, z: 0 }) }];
    });
    return [{ id: p.id, root: roots.get(p.id)!, depth: depth(p.id), normal: transformDirection(m, PRINTED_NORMAL), point: transformPoint(m, flatPoint(p.poly[0]!)), edges }];
  });

  const moves: { edge: Edge; to: number }[] = [];
  /** Edges that meet another one in the corner: from where to where. */
  const met: { edge: Edge; range: readonly [number, number] }[] = [];
  for (const [i, p] of placed.entries()) {
    for (const q of placed.slice(i + 1)) {
      if (p.root !== q.root || Math.abs(dot(p.normal, q.normal)) > 0.02) continue;
      /** The edges of `a` that end at the inside of `b`, and how far they go past it. One that ends before it stays short: a flap that closes in front of a box. */
      const ending = (a: typeof p, b: typeof p) => a.edges.flatMap((edge) => {
        const past = dot(minus(edge.from, b.point), b.normal);
        return dot(edge.out, b.normal) > 0.999 && past >= -1 && past <= 2 * t + 1 ? [{ edge, past }] : [];
      });
      const line = cross(p.normal, q.normal);
      const along = (e: Edge) => [dot(e.from, line), dot(e.to, line)].sort((a, b) => a - b) as [number, number];
      for (const mine of ending(p, q)) for (const theirs of ending(q, p)) {
        const [a, b] = [along(mine.edge), along(theirs.edge)];
        const shared = Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
        const covers = (r: readonly [number, number]) => shared >= 0.6 * (r[1] - r[0]);
        if (!covers(a) && !covers(b)) continue;
        if (Math.min(mine.past, theirs.past) > t / 2) {
          for (const { edge, past } of [mine, theirs]) {
            moves.push({ edge, to: edge.at + (edge.end === 1 ? 1 : -1) * (t - past) });
            // Back to the sheet: where on the edge the two are next to each other.
            const [from, to] = [dot(edge.from, line), dot(edge.to, line)];
            const box = boxOf(edge.panel.poly);
            const [lo, hi] = edge.axis === "x" ? [box.y0, box.y1] : [box.x0, box.x1];
            const flat = [Math.max(a[0], b[0]), Math.min(a[1], b[1])].map((v) => lo + ((v - from) / (to - from)) * (hi - lo));
            met.push({ edge, range: [Math.min(...flat), Math.max(...flat)] });
          }
          continue;
        }
        // The one drawn longer goes over the other. Else the one further from the base: then the corner of three boards is closed too. Of two walls, the long one.
        const longer = Math.abs(mine.past - theirs.past) > (p.depth !== q.depth ? t / 2 : 0.5);
        const first = longer ? mine.past > theirs.past : covers(a) !== covers(b) ? covers(a) : p.depth !== q.depth ? p.depth > q.depth : mine.edge.reach >= theirs.edge.reach;
        for (const [e, over] of [[mine, first], [theirs, !first]] as const) moves.push({ edge: e.edge, to: e.edge.at + (e.edge.end === 1 ? 1 : -1) * ((over ? t : 0) - e.past) });
      }
    }
  }
  // Half of a frame: two walls with fingers at both ends, which go into the other half. The halves are drawn the same way round, so the end
  // of one meets the start of the other, and each of them closes the corner at its end.
  for (const h of hinges) {
    const own = placed.filter((p) => p.root === roots.get(h.childId));
    const axis: Axis = Math.abs(h.a.x - h.b.x) < Math.abs(h.a.y - h.b.y) ? "x" : "y";
    const ends = own.flatMap((p) => p.edges.filter((e) => e.axis === axis && fingers.has(`${p.id} ${axis}${e.end}`)));
    if (own.length !== 2 || ends.length !== 2 || ends[0]!.panel === ends[1]!.panel) continue;
    if (h.depth) {
      for (const edge of ends) met.push({ edge, range: [-Infinity, Infinity] });
      continue;
    }
    for (const edge of ends) if (edge.end === 1) {
      moves.push({ edge, to: edge.at + t });
      over.set(edge.panel.id, axis);
    }
  }
  for (const { edge, to } of moves) moveEdge(edge.panel, edge.axis, edge.at, to, 0.05);
  for (const { edge, range } of met) slant(edge.panel, edge.axis, sideOf(edge.panel, edge.axis, edge.end), range, t, t);
  const byId = new Map(panels.map((p) => [p.id, p]));
  for (const h of hinges) {
    const both = [byId.get(h.parentId), byId.get(h.childId)];
    if (!h.depth || !both[0] || !both[1]) continue;
    const axis: Axis = Math.abs(h.a.x - h.b.x) < Math.abs(h.a.y - h.b.y) ? "x" : "y";
    const other = axis === "x" ? "y" : "x";
    // A fold line can be drawn shorter than the edges it joins: as far as both of them go.
    const on = both.map((p) => p!.poly.filter((v) => Math.abs(v[axis] - h.a[axis]) < 0.1).map((v) => v[other]));
    const range = [Math.max(...on.map((v) => Math.min(...v))), Math.min(...on.map((v) => Math.max(...v)))] as const;
    const most = Math.max(h.foldAngleDeg, ...(h.earlier ?? []).map((f) => f.angleDeg));
    for (const p of both) slant(p!, axis, h.a[axis], range, h.depth * Math.tan((most * Math.PI) / 360), t);
  }
  return over;
}
