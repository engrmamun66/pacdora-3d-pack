import { flatPoint, foldTree, pieceRoots, PRINTED_NORMAL, transformDirection, transformPoint, type Hinge, type Mat4, type Panel, type Vec2, type Vec3 } from "@packaging/dieline-engine";
import { boxOf } from "./rigid-boards";

/**
 * The corners of hard boards that are folded up and wrapped in paper. The drawing has the inside of the box, so where two boards stand
 * next to each other without a fold between them a corner of one board thickness stays open; some files also cut fingers there that go into
 * each other. The paper hides all of that. Here one of the two boards reaches over the edge of the other, and the fingers are filled.
 */

interface CornerPanel {
  id: string;
  poly: Vec2[];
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
        // The one further from the base goes over the other: then the corner of three boards is closed too. Of two walls, the one drawn longer, else the long one.
        const first = covers(a) !== covers(b) ? covers(a) : p.depth !== q.depth ? p.depth > q.depth : Math.abs(mine.past - theirs.past) > 0.5 ? mine.past > theirs.past : mine.edge.reach >= theirs.edge.reach;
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
    for (const edge of ends) if (edge.end === 1) {
      moves.push({ edge, to: edge.at + t });
      over.set(edge.panel.id, axis);
    }
  }
  for (const { edge, to } of moves) moveEdge(edge.panel, edge.axis, edge.at, to, 0.05);
  return over;
}
