import type { Vec2 } from "../primitives/vec2";
import type { Panel } from "./types";

/**
 * The inside face of a hard board whose edges are cut at a slant (`Panel.inset`). The polygon of the panel is its outside face.
 */

type Board = Pick<Panel, "polygon" | "inset">;

/** The edges of the inside face, one for each edge of the polygon. They meet in the corners, but for a straight edge that is slanted in one part only. Null = the two faces are the same. */
export function insideEdges({ polygon, inset }: Board): { from: Vec2; to: Vec2 }[] | null {
  if (!inset?.some((d) => d > 0)) return null;
  const n = polygon.length;
  const around = Math.sign(polygon.reduce((sum, a, i) => { const b = polygon[(i + 1) % n]!; return sum + a.x * b.y - b.x * a.y; }, 0)) || 1;
  const lines = polygon.map((a, i) => {
    const b = polygon[(i + 1) % n]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const d = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const by = (inset[i] ?? 0) * around;
    const to = (p: Vec2): Vec2 => ({ x: p.x - d.y * by, y: p.y + d.x * by });
    return { d, from: to(a), to: to(b) };
  });
  const out = lines.map(({ from, to }) => ({ from, to }));
  lines.forEach((q, i) => {
    const k = (i + n - 1) % n;
    const p = lines[k]!;
    const cross = p.d.x * q.d.y - p.d.y * q.d.x;
    if (Math.abs(cross) < 1e-6) return;
    const along = ((q.from.x - p.to.x) * q.d.y - (q.from.y - p.to.y) * q.d.x) / cross;
    out[k]!.to = out[i]!.from = { x: p.to.x + p.d.x * along, y: p.to.y + p.d.y * along };
  });
  return out;
}

/** The outline of the inside face. */
export function insideOutline(panel: Board): readonly Vec2[] {
  const edges = insideEdges(panel);
  if (!edges) return panel.polygon;
  const points = edges.flatMap((e) => [e.from, e.to]);
  return points.filter((p, i) => { const q = points[(i + points.length - 1) % points.length]!; return Math.hypot(p.x - q.x, p.y - q.y) > 1e-6; });
}
