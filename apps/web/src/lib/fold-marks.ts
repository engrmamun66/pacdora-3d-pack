import type { DielineGeometry } from "@packaging/dieline-engine";

/** Where a fold line is drawn on the box: on the panel that stays (`parentId`), in mm of the flat sheet. */
export interface FoldMark {
  hingeId: string;
  parentId: string;
  childId: string;
  /** The stretches where the two panels touch, [x1, y1, x2, y2]. There are several when a hole or a cut lies on the line. */
  lines: [number, number, number, number][];
}

type Point = { readonly x: number; readonly y: number };
type Span = [number, number];

/** The stretches of the edge of a panel on the line from `a` in direction `u`, in mm from `a`, in order and joined where they meet. */
function spansOn(poly: readonly Point[], a: Point, u: Point): Span[] {
  const off = (p: Point) => Math.abs((p.x - a.x) * u.y - (p.y - a.y) * u.x);
  const at = (p: Point) => (p.x - a.x) * u.x + (p.y - a.y) * u.y;
  const spans: Span[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    if (off(p) < 0.1 && off(q) < 0.1) spans.push(at(p) < at(q) ? [at(p), at(q)] : [at(q), at(p)]);
  });
  spans.sort((p, q) => p[0] - q[0]);
  const out: Span[] = [];
  for (const s of spans) {
    const last = out.at(-1);
    if (last && s[0] <= last[1] + 0.05) last[1] = Math.max(last[1], s[1]);
    else out.push([...s]);
  }
  return out;
}

/** The fold lines of a box, each only where both of its panels are. */
export function foldMarks(tree: DielineGeometry["foldTree"]): FoldMark[] {
  const panels = new Map(tree.panels.map((p) => [p.id, p]));
  return tree.hinges.flatMap((h) => {
    const [parent, child] = [panels.get(h.parentId), panels.get(h.childId)];
    const length = Math.hypot(h.b.x - h.a.x, h.b.y - h.a.y);
    if (!parent || !child || length < 0.01) return [];
    const u = { x: (h.b.x - h.a.x) / length, y: (h.b.y - h.a.y) / length };
    const [p, c] = [spansOn(parent.polygon, h.a, u), spansOn(child.polygon, h.a, u)];
    const both = p.flatMap((s) => c.map((t): Span => [Math.max(s[0], t[0], 0), Math.min(s[1], t[1], length)])).filter((s) => s[1] - s[0] > 0.2);
    // An edge drawn a little off the line: the line itself, as the fold has it.
    const spans: Span[] = both.length > 0 ? both : [[0, length]];
    return [{ hingeId: h.id, parentId: h.parentId, childId: h.childId, lines: spans.map(([s, e]): [number, number, number, number] => [h.a.x + u.x * s, h.a.y + u.y * s, h.a.x + u.x * e, h.a.y + u.y * e]) }];
  });
}

/** How clear a fold line is at this fold angle (degrees): full on a flat sheet, gone when the panels tell themselves apart by their light. */
export function markOpacity(angleDeg: number): number {
  const t = Math.min(1, Math.max(0, (Math.abs(angleDeg) - 15) / 45));
  return 1 - t * t * (3 - 2 * t);
}

/**
 * The length (mm) of a dash and the gap after it, for about `px` on the screen when one pixel shows `mmPerPx`. It goes in steps of two:
 * zooming does not make the dashes crawl along the lines, they only become twice as many now and then.
 */
export function dashPeriod(px: number, mmPerPx: number): number {
  const mm = px * mmPerPx;
  return Number.isFinite(mm) && mm > 0 ? 2 ** Math.round(Math.log2(mm)) : 8;
}

/**
 * How a fold line stands out from the board as it is drawn, in light and in shade: this much of the way to black, or to white where the
 * board (or the artwork on it) is darker than `dark`, 0 to 1.
 */
export const MARK = { dark: 0.35, toBlack: 0.2, toWhite: 0.28 } as const;

/** Whether a board of this colour (#rrggbb) is so dark that its fold lines must be lighter than it. */
export function isDarkBoard(board: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(board.slice(i, i + 2), 16));
  return (0.299 * r! + 0.587 * g! + 0.114 * b!) / 255 < MARK.dark;
}
