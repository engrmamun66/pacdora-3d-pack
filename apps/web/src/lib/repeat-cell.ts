/** The part of a picture (from its top left corner) that can be laid next to itself, over and over, without a seam. */
export interface RepeatCell {
  readonly width: number;
  readonly height: number;
  /** Every second copy has to be turned over, left to right (`mirrorX`) or top to bottom (`mirrorY`): the picture does not repeat by itself. */
  readonly mirrorX: boolean;
  readonly mirrorY: boolean;
}

/** Mean difference (0 to 255) between two lines of points across the picture. `every`: look at one point in so many. */
type Difference = (a: number, b: number, every: number) => number;

/** One direction: how much of the picture's `size` repeats, or that it has to be mirrored. */
function along(size: number, difference: Difference): { size: number; mirror: boolean } {
  // A pattern looks the same again after a whole number of its repeats: the start of the picture is found once more further on.
  // The compared part is a quarter of the picture where there is room, so it is wider than the plain places of a large pattern.
  const least = Math.max(1, Math.floor(size * 0.08));
  const errorAt = (n: number, step: number, every: number) => {
    const strip = Math.min(size - n, Math.ceil(size / 4));
    let sum = 0;
    let lines = 0;
    for (let s = 0; s < strip; s += step, lines++) sum += difference(s, n + s, every);
    return sum / lines;
  };
  const [from, to] = [Math.ceil(size / 2), size - least];
  let best = { size, error: Infinity };
  let sum = 0;
  for (let n = from; n <= to; n++) {
    const error = errorAt(n, 3, 17);
    sum += error;
    if (error < best.error) best = { size: n, error };
  }
  if (to >= from) {
    // A closer look around the best one: thin lines can fall between the points of the quick search.
    const near = best.size;
    best = { size, error: Infinity };
    for (let n = Math.max(from, near - 3); n <= Math.min(to, near + 3); n++) {
      const error = errorAt(n, 1, 7);
      if (error < best.error) best = { size: n, error };
    }
    if (best.error <= Math.min(4, (sum / (to - from + 1)) * 0.15 + 0.3)) return { size: best.size, mirror: false };
  }
  // Made to repeat as a whole: its last line runs on into its first one like any two lines next to each other.
  let step = 0;
  for (let i = 1; i < 21; i++) step = Math.max(step, difference(Math.floor((i * size) / 21) - 1, Math.floor((i * size) / 21), 3));
  return { size, mirror: difference(size - 1, 0, 3) > step * 1.3 + 1 };
}

/** Find that part in the points (RGBA) of a picture. */
export function repeatCell(points: ArrayLike<number>, width: number, height: number): RepeatCell {
  const between = (lines: number, at: (line: number, k: number) => number): Difference => (a, b, every) => {
    let sum = 0;
    let count = 0;
    for (let k = 0; k < lines; k += every) {
      const i = at(a, k) * 4;
      const j = at(b, k) * 4;
      sum += Math.abs(points[i]! - points[j]!) + Math.abs(points[i + 1]! - points[j + 1]!) + Math.abs(points[i + 2]! - points[j + 2]!);
      count += 3;
    }
    return sum / count;
  };
  const x = along(width, between(height, (line, k) => k * width + line));
  const y = along(height, between(width, (line, k) => line * width + k));
  return { width: x.size, height: y.size, mirrorX: x.mirror, mirrorY: y.mirror };
}
