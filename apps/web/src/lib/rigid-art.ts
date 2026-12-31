import { BOARD_ROOM } from "./piece-drag";
import { boxOf } from "./rigid-boards";
import type { RigidBox } from "./rigid-box";

type PaintPaper = ((c: CanvasRenderingContext2D, w: number, h: number, pxPerMm: number) => void) | undefined;

/** A paper is painted this far (mm) past the edge of a board that can lie close to another one: half of the room there always is between two. */
const BESIDE = BOARD_ROOM / 2;

/** Part of a sheet (mm) a picture covers. */
interface Rect {
  readonly minX: number;
  readonly minY: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The same box for one picture that is laid over it as a whole, not a design made on the sheet: only the outside papers, taken from where
 * they lie on the boards. The picture has to cover the bleed bounds of `geo`, as it does for an ordinary dieline. The inside stays plain.
 * A panel without a paper of its own (some trays have a strip around their walls, which lies on no board) gets the picture straight on it.
 */
export function outsideOnly(box: RigidBox): RigidBox {
  const papers = box.prints.filter((p) => p.side === "outside").map((p) => ({ ...p, x: p.toX, y: p.toY }));
  const bare = box.geo.foldTree.panels
    .map((p) => boxOf(p.polygon))
    .filter(({ cx, cy }) => !papers.some((p) => cx > p.x && cx < p.x + p.w && cy > p.y && cy < p.y + p.h))
    .map(({ x0, y0, x1, y1 }) => ({ side: "outside" as const, x: x0, y: y0, w: x1 - x0, h: y1 - y0, toX: x0, toY: y0, mirror: null, board: { x0, y0, x1, y1 } }));
  const prints = [...papers, ...bare];
  const min = { x: Math.min(...prints.map((p) => p.x)), y: Math.min(...prints.map((p) => p.y)) };
  const max = { x: Math.max(...prints.map((p) => p.x + p.w)), y: Math.max(...prints.map((p) => p.y + p.h)) };
  return { ...box, geo: { ...box.geo, bleedBounds: { min, max } }, prints };
}

/**
 * The design of a split template on its 3D box: every paper is cut out of the picture of the sheet and laid on its board, outside papers
 * on the outside, inside papers on the inside. `art` is the sheet with the design and nothing behind it, `rect` the part of the sheet it covers.
 * `paper` paints the pattern of the paper over its colour (as `paperUnder` gives it).
 */
export function rigidPictures(box: RigidBox, art: HTMLCanvasElement, rect: Rect, colors: { outside: string; inside: string }, paper?: { outside?: PaintPaper; inside?: PaintPaper }): { outside: HTMLCanvasElement; inside: HTMLCanvasElement; rect: Rect } {
  const { min, max } = box.geo.cutBounds;
  const to: Rect = { minX: min.x - 2, minY: min.y - 2, width: max.x - min.x + 4, height: max.y - min.y + 4 };
  const px = art.width / rect.width;
  /** The outside papers are bigger than their boards. What sticks out is folded over the edge and glued inside: the same picture, mirrored at the edge. */
  const turnIns = (c: CanvasRenderingContext2D) => {
    for (const p of box.prints) {
      if (p.side !== "outside") continue;
      const { x0, y0, x1, y1 } = p.board;
      const [w, h] = [x1 - x0, y1 - y0];
      const [left, top, right, bottom] = [x0 - p.toX, y0 - p.toY, p.toX + p.w - x1, p.toY + p.h - y1].map((v) => Math.max(0, v)) as [number, number, number, number];
      const X = (x: number) => (x - to.minX) * px;
      const Y = (y: number) => (y - to.minY) * px;
      const sides: { area: [number, number, number, number]; flip: [number, number, number, number, number, number] }[] = [
        { area: [x0, y0, Math.min(left, w), h], flip: [-1, 0, 0, 1, 2 * X(x0), 0] },
        { area: [x1 - Math.min(right, w), y0, Math.min(right, w), h], flip: [-1, 0, 0, 1, 2 * X(x1), 0] },
        { area: [x0, y0, w, Math.min(top, h)], flip: [1, 0, 0, -1, 0, 2 * Y(y0)] },
        { area: [x0, y1 - Math.min(bottom, h), w, Math.min(bottom, h)], flip: [1, 0, 0, -1, 0, 2 * Y(y1)] },
      ];
      for (const { area: [x, y, aw, ah], flip } of sides) {
        if (aw <= 0 || ah <= 0) continue;
        c.save();
        c.beginPath();
        c.rect(X(x), Y(y), aw * px, ah * px);
        c.clip();
        c.fillStyle = colors.outside;
        c.fillRect(X(x), Y(y), aw * px, ah * px);
        paper?.outside?.(c, c.canvas.width, c.canvas.height, px);
        c.transform(...flip);
        c.drawImage(art, (p.x - rect.minX) * px, (p.y - rect.minY) * px, p.w * px, p.h * px, X(p.toX), Y(p.toY), p.w * px, p.h * px);
        c.restore();
      }
    }
  };
  const make = (side: "outside" | "inside") => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(to.width * px));
    canvas.height = Math.max(1, Math.round(to.height * px));
    const c = canvas.getContext("2d")!;
    c.fillStyle = colors[side];
    c.fillRect(0, 0, canvas.width, canvas.height);
    paper?.[side]?.(c, canvas.width, canvas.height, px);
    if (side === "inside") turnIns(c);
    for (const p of box.prints) {
      if (p.side !== side) continue;
      const [w, h] = [p.w * px, p.h * px];
      c.save();
      if (p.alone) {
        const { x0, y0, x1, y1 } = p.board;
        c.beginPath();
        c.rect((x0 - BESIDE - to.minX) * px, (y0 - BESIDE - to.minY) * px, (x1 - x0 + 2 * BESIDE) * px, (y1 - y0 + 2 * BESIDE) * px);
        c.clip();
      }
      c.translate((p.toX - to.minX) * px, (p.toY - to.minY) * px);
      // An inside paper is drawn as its printed side is seen; the board is seen from its other side.
      if (p.mirror === "x") c.transform(-1, 0, 0, 1, w, 0);
      if (p.mirror === "y") c.transform(1, 0, 0, -1, 0, h);
      c.drawImage(art, (p.x - rect.minX) * px, (p.y - rect.minY) * px, w, h, 0, 0, w, h);
      c.restore();
    }
    return canvas;
  };
  return { outside: make("outside"), inside: make("inside"), rect: to };
}
