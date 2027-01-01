import type { PaperTexture } from "@/lib/paper-patterns";

/**
 * The drawn paper surfaces behind the patterns of `lib/paper-patterns.ts` (docs/paper-patterns.md). Every texture is a height
 * map made by our own code. Two pictures come from it: the colour (that surface lit from the top left, see-through, laid over
 * the board colour) and the relief (what the light of the 3D view feels). So the two always lie exactly on each other.
 */

/** A tile is 1024 px = 128 mm wide and repeats without a seam. */
export const TILE_PX = 1024;
export const TILE_PX_PER_MM = 8;
export const TILE_MM = TILE_PX / TILE_PX_PER_MM;
const LAST = TILE_PX - 1;

type Field = Float32Array;
type Rgb = readonly [number, number, number];

/** Repeatable random numbers, so the paper looks the same every time. */
export function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const field = (): Field => new Float32Array(TILE_PX * TILE_PX);

/** Smooth random hills (gradient noise), `cols` x `rows` of them in the tile, about -1 to 1. Few columns and many rows = streaks along the paper. */
function hills(seed: number, cols: number, rows: number, add: (i: number, v: number) => void): void {
  const rnd = random(seed);
  const gx = new Float32Array(cols * rows);
  const gy = new Float32Array(cols * rows);
  for (let i = 0; i < gx.length; i++) {
    const turn = rnd() * Math.PI * 2;
    gx[i] = Math.cos(turn) * 1.5;
    gy[i] = Math.sin(turn) * 1.5;
  }
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  // Half a cell off the pixels, so the grid of the noise never shows.
  const place = (n: number) => Array.from({ length: TILE_PX }, (_, p) => {
    const at = ((p + 0.37) * n) / TILE_PX;
    const from = Math.floor(at);
    return { from: from % n, to: (from + 1) % n, d: at - from, e: ease(at - from) };
  });
  const across = place(cols);
  const down = place(rows);
  for (let y = 0; y < TILE_PX; y++) {
    const { from: j0, to: j1, d: dy, e: ey } = down[y]!;
    const up = j0 * cols;
    const low = j1 * cols;
    for (let x = 0; x < TILE_PX; x++) {
      const { from: i0, to: i1, d: dx, e: ex } = across[x]!;
      const a = gx[up + i0]! * dx + gy[up + i0]! * dy;
      const b = gx[up + i1]! * (dx - 1) + gy[up + i1]! * dy;
      const c = gx[low + i0]! * dx + gy[low + i0]! * (dy - 1);
      const d = gx[low + i1]! * (dx - 1) + gy[low + i1]! * (dy - 1);
      const top = a + (b - a) * ex;
      add(y * TILE_PX + x, top + (c + (d - c) * ex - top) * ey);
    }
  }
}

const plus = (out: Field, amount: number) => (i: number, v: number) => {
  out[i]! += v * amount;
};

/** The finest tooth: every point its own height, softened with its neighbours. */
function grit(out: Field, seed: number, amount: number): void {
  const rnd = random(seed);
  const raw = Float32Array.from({ length: out.length }, () => rnd() * 2 - 1);
  for (let y = 0; y < TILE_PX; y++) {
    const [up, on, down] = [((y - 1) & LAST) * TILE_PX, y * TILE_PX, ((y + 1) & LAST) * TILE_PX];
    for (let x = 0; x < TILE_PX; x++) {
      const [l, r] = [(x - 1) & LAST, (x + 1) & LAST];
      out[on + x]! += ((raw[on + x]! * 2 + raw[on + l]! + raw[on + r]! + raw[up + x]! + raw[down + x]!) / 3) * amount;
    }
  }
}

/** Thin bent creases: the lines where two sets of hills cross zero, kept only here and there. About 0 to 1. */
function creases(seed: number, cols: number, rows: number, thin: number, share: number): Field {
  const line = field();
  hills(seed, cols, rows, plus(line, 1));
  hills(seed + 1, cols * 3, rows * 3, plus(line, 0.35)); // bends them
  const where = field();
  hills(seed + 2, Math.round(cols * 0.8), Math.round(rows * 1.3), plus(where, 1));
  for (let i = 0; i < line.length; i++) {
    const near = Math.max(0, 1 - Math.abs(line[i]!) * thin);
    line[i] = near * near * Math.min(1, Math.max(0, (where[i]! - share) * 3));
  }
  return line;
}

/** Inks for the dark and the light side of the surface. Kraft lies nearer to its light one, so that has to cover more (`lift`). */
interface Ink {
  readonly dark: Rgb;
  readonly light: Rgb;
  readonly lift: number;
}
const BROWN: Ink = { dark: [88, 56, 22], light: [255, 234, 190], lift: 1.7 };
const GREY: Ink = { dark: [96, 92, 84], light: [255, 255, 255], lift: 1.4 };

interface Surface {
  /** What can be felt. About -1 to 1, creases higher. */
  readonly height: Field;
  /** Darker and lighter places that are flat (clouds in the pulp), in the same units as the tone: 0 to 255. */
  readonly tone?: Field;
  readonly ink: Ink;
  /** How much a high place is lighter, and how much a slope is lit or in shade (tone per unit of height). */
  readonly body: number;
  readonly light: number;
  /** Grey levels of the relief picture per unit of height. */
  readonly gain: number;
  /** Bits lying in the paper, drawn over the colour. */
  readonly bits?: (c: CanvasRenderingContext2D) => void;
}

/** Draw at (x, y) and again across the edges it crosses, so the tile repeats without a seam. */
export function wrapped(size: number, x: number, y: number, reach: number, draw: (x: number, y: number) => void): void {
  const across = (v: number) => (v < reach ? [v, v + size] : v > size - reach ? [v, v - size] : [v]);
  for (const at of across(x)) for (const down of across(y)) draw(at, down);
}

/** Specks of bark: small, dark and few. */
function specks(c: CanvasRenderingContext2D, seed: number, count: number, ink: string, most: number): void {
  const rnd = random(seed);
  for (let i = 0; i < count; i++) {
    c.fillStyle = `rgba(${ink},${(0.18 + rnd() * most).toFixed(3)})`;
    c.beginPath();
    c.ellipse(rnd() * TILE_PX, rnd() * TILE_PX, 0.8 + rnd() * 1.6, 0.6 + rnd() * 0.8, rnd() * Math.PI, 0, Math.PI * 2);
    c.fill();
  }
}

/** Mottled brown with a fine grain that runs a little along the paper, and small pale creases. */
function natural(): Surface {
  const height = field();
  grit(height, 11, 0.6);
  hills(12, 170, 290, plus(height, 0.7));
  hills(13, 76, 134, plus(height, 0.5));
  const fold = creases(14, 26, 62, 9, 0.12);
  const tone = field();
  hills(17, 5, 6, plus(tone, 11));
  hills(18, 17, 23, plus(tone, 10));
  hills(19, 46, 74, plus(tone, 13));
  for (let i = 0; i < tone.length; i++) {
    height[i]! += fold[i]! * 1.3;
    tone[i]! += fold[i]! * 26;
  }
  return { height, tone, ink: BROWN, body: 13, light: 20, gain: 16, bits: (c) => specks(c, 21, 240, "62,38,16", 0.4) };
}

/** Even brown: weak long streaks, as the paper ran through the machine, and a very fine tooth. */
function smooth(): Surface {
  const height = field();
  grit(height, 31, 0.35);
  hills(32, 60, 300, plus(height, 0.3));
  const tone = field();
  hills(33, 5, 7, plus(tone, 7));
  hills(34, 7, 120, plus(tone, 6));
  hills(35, 22, 290, plus(tone, 7));
  return { height, tone, ink: BROWN, body: 10, light: 9, gain: 12, bits: (c) => specks(c, 36, 110, "70,44,20", 0.25) };
}

/** Ribs of about 1.7 mm with uneven edges, over a fine tooth. */
function ribbed(): Surface {
  const height = field();
  const wander = field();
  hills(41, 40, 9, plus(wander, 0.55));
  hills(42, 9, 5, plus(wander, 0.5));
  for (let y = 0, i = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++, i++) height[i] = Math.sin((x / TILE_PX) * Math.PI * 2 * 76 + wander[i]! * 1.3) * (0.85 + wander[i]! * 0.3);
  grit(height, 43, 0.35);
  hills(44, 330, 60, plus(height, 0.3));
  const tone = field();
  hills(45, 5, 6, plus(tone, 9));
  hills(46, 24, 30, plus(tone, 6));
  return { height, tone, ink: BROWN, body: 13, light: 13, gain: 15, bits: (c) => specks(c, 47, 120, "66,42,18", 0.3) };
}

/** Pulp of old boxes: bits of every size, dark and light, and a few thin hairs. */
function recycled(): Surface {
  const height = field();
  grit(height, 51, 0.7);
  hills(52, 230, 260, plus(height, 0.45));
  const tone = field();
  hills(53, 6, 7, plus(tone, 11));
  hills(54, 30, 34, plus(tone, 9));
  hills(55, 88, 96, plus(tone, 7));
  const bits = (c: CanvasRenderingContext2D) => {
    const rnd = random(56);
    const inks = ["52,34,18", "52,34,18", "92,58,26", "255,240,208", "255,240,208", "128,62,34"];
    for (let i = 0; i < 1500; i++) {
      const ink = inks[Math.floor(rnd() * inks.length)]!;
      const size = 1 + rnd() ** 3 * 6;
      const turn = rnd() * Math.PI;
      const flat = 0.35 + rnd() * 0.5;
      const alpha = 0.2 + rnd() * 0.42;
      const corners = Array.from({ length: 6 }, (_, k) => [(k / 6) * Math.PI * 2, 0.6 + rnd() * 0.7] as const);
      wrapped(TILE_PX, rnd() * TILE_PX, rnd() * TILE_PX, 10, (x, y) => {
        c.fillStyle = `rgba(${ink},${alpha.toFixed(3)})`;
        c.beginPath();
        for (const [at, far] of corners) {
          const [px, py] = [Math.cos(at) * size * far, Math.sin(at) * size * far * flat];
          c.lineTo(x + px * Math.cos(turn) - py * Math.sin(turn), y + px * Math.sin(turn) + py * Math.cos(turn));
        }
        c.fill();
      });
    }
    for (let i = 0; i < 170; i++) {
      const len = 14 + rnd() * 40;
      const turn = rnd() * Math.PI * 2;
      const bend = (rnd() - 0.5) * len * 0.55;
      c.strokeStyle = `rgba(${rnd() < 0.6 ? "58,38,20" : "255,242,214"},${(0.22 + rnd() * 0.3).toFixed(3)})`;
      c.lineWidth = 0.7 + rnd() * 0.6;
      wrapped(TILE_PX, rnd() * TILE_PX, rnd() * TILE_PX, len * 1.5, (x, y) => {
        const [ex, ey] = [x + Math.cos(turn) * len, y + Math.sin(turn) * len];
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo((x + ex) / 2 - Math.sin(turn) * bend, (y + ey) / 2 + Math.cos(turn) * bend, ex, ey);
        c.stroke();
      });
    }
  };
  return { height, tone, ink: BROWN, body: 12, light: 14, gain: 14, bits };
}

/** Coated card: only the finest tooth and hardly a cloud. */
function soft(): Surface {
  const height = field();
  grit(height, 61, 0.45);
  hills(62, 170, 190, plus(height, 0.35));
  const tone = field();
  hills(63, 6, 7, plus(tone, 3));
  hills(64, 40, 52, plus(tone, 2));
  return { height, tone, ink: GREY, body: 3, light: 7, gain: 11 };
}

/** Soft bumps of about a millimetre. */
function eggshell(): Surface {
  const height = field();
  hills(71, 74, 80, plus(height, 0.85));
  hills(72, 158, 172, plus(height, 0.5));
  grit(height, 73, 0.18);
  return { height, ink: GREY, body: 12, light: 48, gain: 30 };
}

/** Two sets of threads that go over and under each other, each thread a little thicker here and thinner there. */
function weave(): Field {
  const height = field();
  const THREADS = 84; // about 1.5 mm each
  const along = field();
  const down = field();
  hills(81, 26, THREADS * 2, plus(along, 0.6));
  hills(82, THREADS * 2, 26, plus(down, 0.6));
  const pitch = TILE_PX / THREADS;
  const round = (v: number) => Math.sin((v / pitch) * Math.PI) ** 2;
  for (let y = 0, i = 0; y < TILE_PX; y++) {
    const row = Math.floor(y / pitch);
    for (let x = 0; x < TILE_PX; x++, i++) {
      const over = (row + Math.floor(x / pitch)) % 2 === 0;
      const weft = round(y) * (0.8 + along[i]!) * (over ? 1 : 0.55);
      const warp = round(x) * (0.8 + down[i]!) * (over ? 0.55 : 1);
      height[i] = Math.max(weft, warp) * 1.7 - 0.9;
    }
  }
  grit(height, 83, 0.12);
  return height;
}

/** White or coated card pressed between cloth. */
const linen = (): Surface => ({ height: weave(), ink: GREY, body: 20, light: 20, gain: 30 });

/** The same cloth pressed into kraft: the clouds and specks of the pulp stay under it. */
function kraftLinen(): Surface {
  const tone = field();
  hills(86, 5, 6, plus(tone, 9));
  hills(87, 19, 24, plus(tone, 7));
  hills(88, 90, 160, plus(tone, 6));
  return { height: weave(), tone, ink: BROWN, body: 25, light: 22, gain: 30, bits: (c) => specks(c, 89, 170, "62,38,16", 0.35) };
}

/** Close straight lines, crossed every 25 mm by a wide soft one: the wires of the mould. */
function laid(): Surface {
  const height = field();
  const wander = field();
  hills(91, 14, 90, plus(wander, 0.7));
  const LINES = 72; // about 1.8 mm apart
  for (let y = 0, i = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++, i++) {
      const wire = Math.abs(((x / TILE_PX) * 5) % 1 - 0.5) * 2; // 1 on a chain line, falling to 0 half way
      height[i] = Math.sin((y / TILE_PX) * Math.PI * 2 * LINES + wander[i]! * 0.5) * (0.75 + wander[i]! * 0.35) - Math.max(0, wire - 0.95) * 14;
    }
  }
  grit(height, 92, 0.25);
  hills(93, 150, 170, plus(height, 0.25));
  return { height, ink: GREY, body: 13, light: 16, gain: 24 };
}

/**
 * A point in every cell of `cells` x `cells`, out of line by chance (`loose`, 0 to 1), and the borders bent a little. For every pixel: how far the nearest
 * point and the one after it are (squared, 1 = a cell), and which cell the nearest one is in.
 */
function nearest(rnd: () => number, cells: number, loose: number, bend: readonly [seed: number, hills: number, amount: number], each: (i: number, first: number, second: number, own: number) => void): void {
  const px = Float32Array.from({ length: cells * cells }, () => (1 - loose) / 2 + rnd() * loose);
  const py = Float32Array.from({ length: cells * cells }, () => (1 - loose) / 2 + rnd() * loose);
  const bendX = field();
  const bendY = field();
  hills(bend[0], bend[1], bend[1], plus(bendX, bend[2]));
  hills(bend[0] + 1, bend[1], bend[1], plus(bendY, bend[2]));
  for (let y = 0, i = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++, i++) {
      const u = (x / TILE_PX) * cells + bendX[i]!;
      const v = (y / TILE_PX) * cells + bendY[i]!;
      const cu = Math.floor(u);
      const cv = Math.floor(v);
      let first = 9;
      let second = 9;
      let own = 0;
      for (let b = -1; b <= 1; b++) {
        const row = ((cv + b + cells) % cells) * cells;
        for (let a = -1; a <= 1; a++) {
          const k = row + ((cu + a + cells) % cells);
          const dx = cu + a + px[k]! - u;
          const dy = cv + b + py[k]! - v;
          const far = dx * dx + dy * dy;
          if (far < first) {
            second = first;
            first = far;
            own = k;
          } else if (far < second) second = far;
        }
      }
      each(i, first, second, own);
    }
  }
}

/** Small uneven cushions with a groove between them. */
function leather(): Surface {
  const CELLS = 62; // about 2 mm each
  const rnd = random(101);
  const height = field();
  let up: Field | undefined;
  nearest(rnd, CELLS, 0.76, [102, 120, 0.22], (i, first, second, own) => {
    up ??= Float32Array.from({ length: CELLS * CELLS }, () => (rnd() - 0.5) * 0.5);
    const groove = Math.min(1, (Math.sqrt(second) - Math.sqrt(first)) * 3.2);
    height[i] = groove * (2 - groove) * 1.5 - 0.9 + up[own]! * groove;
  });
  grit(height, 104, 0.1);
  return { height, ink: GREY, body: 22, light: 18, gain: 30 };
}

/** Shallow round dents that meet in soft edges, as a round hammer leaves them. */
function hammered(): Surface {
  const CELLS = 44; // about 3 mm each
  const SOFT = 24; // the higher, the sharper the edge where two dents meet
  const height = field();
  nearest(random(111), CELLS, 0.55, [112, 46, 0.06], (i, first, second) => {
    height[i] = (first - Math.log(1 + Math.exp(-SOFT * (second - first))) / SOFT) * 5 - 0.6;
  });
  grit(height, 114, 0.08);
  return { height, ink: GREY, body: 2, light: 52, gain: 40 }; // all slope: a dent is seen by its shaded side, a darker middle would look like a spot
}

/** Hair-thin lines along the sheet, each a different length. */
function brushed(): Surface {
  const height = field();
  hills(121, 5, 430, plus(height, 0.6));
  hills(122, 12, 340, plus(height, 0.55));
  hills(123, 34, 480, plus(height, 0.4));
  hills(124, 3, 120, plus(height, 0.3));
  const tone = field();
  hills(125, 3, 40, plus(tone, 4));
  return { height, tone, ink: GREY, body: 34, light: 14, gain: 30 };
}

/** Low cushions in rows, with a pressed line between them: diamonds of about 3.5 by 5.5 mm. */
function diamond(): Surface {
  const [ACROSS, DOWN] = [36, 23]; // whole numbers, so the lines meet at the edge of the tile
  const height = field();
  for (let y = 0, i = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++, i++) {
      const [u, v] = [(x / TILE_PX) * ACROSS, (y / TILE_PX) * DOWN];
      const side = (t: number) => Math.abs(Math.sin(t * Math.PI)); // 0 on a line, 1 in the middle between two
      const cushion = Math.min(side(u + v), side(u - v));
      height[i] = Math.sqrt(cushion) * 1.9 - 1.2;
    }
  }
  grit(height, 131, 0.1);
  hills(132, 120, 130, plus(height, 0.08));
  return { height, ink: GREY, body: 30, light: 16, gain: 32 };
}

const MAKERS: Readonly<Record<Exclude<PaperTexture, `old-${string}`>, () => Surface>> = { natural, smooth, ribbed, recycled, soft, eggshell, linen, laid, leather, hammered, "kraft-linen": kraftLinen, brushed, diamond };
export type DrawnTexture = keyof typeof MAKERS;

export function blankTile(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  return [canvas, canvas.getContext("2d")!];
}

/** The strongest a tone may cover the board colour (0 to 255). */
const MOST = 165;

function colourOf({ height, tone, ink, body, light, bits }: Surface): HTMLCanvasElement {
  const [canvas, c] = blankTile(TILE_PX);
  const picture = c.createImageData(TILE_PX, TILE_PX);
  const px = picture.data;
  for (let y = 0; y < TILE_PX; y++) {
    const up = ((y - 1) & LAST) * TILE_PX;
    const low = ((y + 1) & LAST) * TILE_PX;
    for (let x = 0; x < TILE_PX; x++) {
      const i = y * TILE_PX + x;
      const slope = height[low + ((x + 1) & LAST)]! - height[up + ((x - 1) & LAST)]!;
      const t = height[i]! * body + slope * light + (tone ? tone[i]! : 0);
      const [r, g, b] = t < 0 ? ink.dark : ink.light;
      const at = i * 4;
      px[at] = r;
      px[at + 1] = g;
      px[at + 2] = b;
      px[at + 3] = Math.min(MOST, t < 0 ? -t : t * ink.lift);
    }
  }
  c.putImageData(picture, 0, 0);
  bits?.(c);
  return canvas;
}

function reliefOf({ height, gain }: Surface): HTMLCanvasElement {
  const [canvas, c] = blankTile(TILE_PX);
  const picture = c.createImageData(TILE_PX, TILE_PX);
  for (let i = 0; i < height.length; i++) {
    const at = i * 4;
    picture.data[at] = picture.data[at + 1] = picture.data[at + 2] = 128 + height[i]! * gain;
    picture.data[at + 3] = 255;
  }
  c.putImageData(picture, 0, 0);
  return canvas;
}

const drawn = new Map<DrawnTexture, { colour: HTMLCanvasElement; relief: HTMLCanvasElement }>();

/** The two tiles of a texture, drawn the first time they are asked for and then kept. */
export function drawnTexture(id: DrawnTexture): { colour: HTMLCanvasElement; relief: HTMLCanvasElement } {
  const known = drawn.get(id);
  if (known) return known;
  const surface = MAKERS[id]();
  const tiles = { colour: colourOf(surface), relief: reliefOf(surface) };
  drawn.set(id, tiles);
  return tiles;
}

export const isDrawn = (id: PaperTexture | "waves"): id is DrawnTexture => id in MAKERS;
