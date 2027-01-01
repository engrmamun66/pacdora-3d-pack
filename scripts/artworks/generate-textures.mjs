/**
 * Draws box backgrounds (original, procedural): metals, woods, materials and patterns. Every picture runs on into itself at all four
 * edges, so it repeats without a seam. Writes them to assets/artworks/, plus assets/artworks/textures.json and the migration that adds the
 * rows to the database. Seeded, so a re-run gives the same files. Run from the repo root:
 *   node scripts/artworks/generate-textures.mjs [--sheet <file.png> [from-to] [crop]]   (--sheet writes a contact sheet only; crop = show the middle at full size)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, "../../apps/web/package.json"));
const sharp = require("sharp");
const OUT = path.resolve(here, "../../assets/artworks");
const MIG = path.resolve(here, "../../apps/web/prisma/migrations/20270101120000_seed_texture_backgrounds");
/** Size of a picture, px: also the length after which it repeats. */
const S = 1200;
const WORKERS = 6;

/* ---------- numbers, colour ---------- */
const { sin, cos, PI, floor, sqrt, exp, abs, min, max, pow, hypot, atan2 } = Math;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const mod = (v, n) => ((v % n) + n) % n;
const n1 = (v) => (Math.round(v * 10) / 10).toString();
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A number 0..1 that belongs to two whole numbers. */
const hash = (x, y, seed = 0) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};
const WAVES = Array.from({ length: 256 }, (_, i) => [cos((i / 256) * 2 * PI), sin((i / 256) * 2 * PI)]);
/** Smooth noise, about -1..1, with `fx` by `fy` waves over the picture (u and v 0..1), the same again after each picture. */
function noise(u, v, fx, fy, seed = 0) {
  const x = u * fx, y = v * fy, xi = floor(x), yi = floor(y), a = x - xi, b = y - yi;
  const s = a * a * a * (a * (a * 6 - 15) + 10), t = b * b * b * (b * (b * 6 - 15) + 10);
  const at = (i, j) => { const g = WAVES[floor(hash(mod(xi + i, fx), mod(yi + j, fy), seed) * 256)]; return g[0] * (a - i) + g[1] * (b - j); };
  return mix(mix(at(0, 0), at(1, 0), s), mix(at(0, 1), at(1, 1), s), t) * 1.5;
}
/** Noise with finer noise on top. */
const layered = (u, v, fx, fy, octaves, seed = 0) => {
  let sum = 0, amp = 0.55;
  for (let i = 0; i < octaves; i++) { sum += amp * noise(u, v, fx << i, fy << i, seed + i * 17); amp *= 0.5; }
  return sum;
};
/** Cells around scattered points, `n` by `n`: distance to the nearest point and the one after it (1 = a cell), and the number of the cell. */
function cells(u, v, n, seed = 0, loose = 0.9) {
  const x = u * n, y = v * n, xi = floor(x), yi = floor(y);
  let [d1, d2, id] = [9, 9, 0];
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const [cx, cy] = [mod(xi + i, n), mod(yi + j, n)];
    const d = hypot(xi + i + 0.5 + (hash(cx, cy, seed) - 0.5) * loose - x, yi + j + 0.5 + (hash(cx, cy, seed + 1) - 0.5) * loose - y);
    if (d < d1) [d2, d1, id] = [d1, d, cy * n + cx];
    else if (d < d2) d2 = d;
  }
  return { d1, d2, id };
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c) => `#${c.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
/** The colours in a row, from dark to light: `at(t)` with t 0..1 gives [r, g, b]. */
function ramp(colors) {
  const c = colors.map(rgb), N = 1024;
  const table = Array.from({ length: N }, (_, i) => { const p = (i / (N - 1)) * (c.length - 1), k = min(c.length - 2, floor(p)); return [0, 1, 2].map((m) => mix(c[k][m], c[k + 1][m], p - k)); });
  return { at: (t) => table[floor(clamp(t) * (N - 1))], hex: (t) => hexOf(table[floor(clamp(t) * (N - 1))]) };
}

/* ---------- ways to draw ---------- */
/** Point by point: paint(u, v, out). `over` = drawn so many times bigger, for hard edges and fine threads. */
function pixels(paint, { rnd, grain = 2, over = 1 }) {
  const size = S * over, data = Buffer.alloc(size * size * 3), out = [0, 0, 0];
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i += 3) {
    paint((x + 0.5) / size, (y + 0.5) / size, out);
    const g = (rnd() + rnd() - 1) * grain;
    for (let c = 0; c < 3; c++) data[i + c] = clamp(Math.round(out[c] + g), 0, 255);
  }
  return sharp(data, { raw: { width: size, height: size, channels: 3 } });
}
/** A surface with hills and dents, lit from the top left: `height(u, v)` in px, paint(u, v, light, out, h, slopes) with light 1 = flat. */
function surface(height, paint, { rnd, grain = 2, over = 1 }) {
  const size = S * over, h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height((x + 0.5) / size, (y + 0.5) / size);
  const L = [-0.46, -0.54, 0.705];
  return pixels((u, v, out) => {
    const x = floor(u * size), y = floor(v * size), row = y * size;
    const gx = ((h[row + ((x + 1) % size)] - h[row + ((x + size - 1) % size)]) / 2) * over, gy = ((h[((y + 1) % size) * size + x] - h[((y + size - 1) % size) * size + x]) / 2) * over;
    paint(u, v, max(0, (-gx * L[0] - gy * L[1] + L[2]) / sqrt(gx * gx + gy * gy + 1) / L[2]), out, h[row + x], [gx, gy]);
  }, { rnd, grain, over });
}
const put = (out, c, light = 1, white = 0) => { for (let i = 0; i < 3; i++) out[i] = c[i] * light + (255 - c[i] * light) * white; };
const svg = (body, defs = "") => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${2 * S}" height="${2 * S}" viewBox="0 0 ${S} ${S}"><defs>${defs}</defs>${body}</svg>`), { unlimited: true });
const ground = (c) => `<rect width="${S}" height="${S}" fill="${c}"/>`;
/** `body` laid side by side every w by h px. What hangs over its edges is there too. */
const grid = (w, h, body, id = "t") => {
  let s = "";
  for (let y = -1; y <= S / h; y++) for (let x = -1; x <= S / w; x++) s += `<use xlink:href="#${id}" x="${n1(x * w)}" y="${n1(y * h)}"/>`;
  return { defs: `<g id="${id}">${body}</g>`, body: s };
};
/** Things that lie over the edges of the picture come in again at the other side. */
const around = (ground, body, defs = "") => { const g = grid(S, S, body, "all"); return svg(ground + g.body, defs + g.defs); };
/** Points that keep a distance from each other, also over the edges. */
function scattered(rnd, count, apart) {
  const out = [];
  for (let n = 0; n < count * 60 && out.length < count; n++) {
    const [x, y] = [rnd() * S, rnd() * S];
    if (out.every(([a, b]) => { const dx = abs(a - x), dy = abs(b - y); return hypot(min(dx, S - dx), min(dy, S - dy)) > apart; })) out.push([x, y]);
  }
  return out;
}

/* ---------- wood ---------- */
/** From the dark late wood to the light early wood. */
const WOODS = {
  Oak: ["#8a5f36", "#b98a55", "#d3a973", "#e3c394"],
  Walnut: ["#2b1a12", "#4f3222", "#704a33", "#8f6548"],
  Pine: ["#b9813f", "#dcae6c", "#eecb92", "#f7dfb4"],
  Cherry: ["#6a2d18", "#96492a", "#b56740", "#cd875d"],
  Maple: ["#c09a6c", "#dcbd92", "#ebd3af", "#f4e4c9"],
  Ebony: ["#0f0b0a", "#211917", "#382b27", "#51413a"],
  White: ["#b6b0a5", "#d8d3c9", "#e9e5dd", "#f6f4ef"],
  Weathered: ["#4e4a46", "#77726c", "#98928a", "#b6b0a7"],
  Chestnut: ["#4a2a17", "#7a4a29", "#9c6539", "#bb834f"],
};
/**
 * The colour of a cut board at u (along the grain) and v (across it). `rings` = year rings over the picture, `wild` = how far they wander,
 * `pores` = the short dark dashes of oak and walnut, `knots` = [u, v, size] of branches.
 */
function board(colors, { rings = 16, wild = 0.1, pores = 0.5, contrast = 1, knots = [], seed = 0 } = {}) {
  const r = ramp(colors);
  return (u, v, out, tone = 0, light = 1) => {
    let bend = wild * (noise(u, v, 1, 3, seed) + 0.3 * noise(u, v, 2, 8, seed + 1)) + 0.0022 * noise(u, v, 5, 60, seed + 2), dark = 0;
    for (const [ku, kv, size] of knots) {
      const du = mod(u - ku + 0.5, 1) - 0.5, dv = mod(v - kv + 0.5, 1) - 0.5, d = hypot(du / 1.9, dv) / size;
      if (d > 5) continue;
      bend -= (dv / max(1, d * d)) * smooth(5, 3, d); // the grain goes around it, as water around a stone
      const inner = d + 0.12 * noise(u, v, 30, 50, seed + 9);
      dark = max(dark, smooth(1.05, 0.75, inner) * (0.55 + 0.3 * sin(inner * 22)) + 0.35 * smooth(1.25, 1, inner) * smooth(0.85, 1, inner));
    }
    const w = v + bend, at = w * rings + 0.9 * noise(0.5, w, 1, max(3, rings >> 2), seed + 3); // years are not all as wide
    const ring = mod(floor(at), rings), f = at - floor(at), power = 0.3 + 0.7 * hash(ring, 3, seed);
    const late = (0.3 * f + 0.7 * pow(f, 5)) * smooth(1, 0.9, f) * power; // slowly darker, then soon the light wood of the next spring
    const g = v + 0.35 * bend; // the fibres follow the rings only a part of the way, else they smear where a ring turns
    const fibre = 0.5 * noise(u, g, 4, 300, seed + 4) + 0.5 * noise(u, g, 11, 560, seed + 5), cloud = noise(u, v, 1, 7, seed + 6);
    const pore = pores * smooth(0.28, 0.6, noise(u + 0.06 * noise(0.5, g, 1, 215, seed + 8), g, 24, 430, seed + 7)) * (0.5 + late);
    put(out, r.at(0.72 + tone - contrast * (0.66 * late + 0.17 * fibre) + 0.1 * cloud - 0.3 * pore - 0.75 * dark), light * (1 + 0.06 * fibre - 0.16 * pore));
  };
}
/** Floorboards: `rows` of them, cut at other places in every row. */
function planks(woods, rows, rnd, { gap = 1.6, spread = 0.2, worn = 0, ...grain } = {}) {
  const list = woods.map((w, i) => board(WOODS[w], { ...grain, seed: 31 * i + 7 }));
  const row = Array.from({ length: rows }, () => { const first = rnd(); return { cuts: [first, mod(first + 0.38 + rnd() * 0.24, 1)].sort((a, b) => a - b), at: rnd() }; });
  return pixels((u, v, out) => {
    const j = floor(v * rows), q = v * rows - j, { cuts, at } = row[j], k = u < cuts[0] || u >= cuts[1] ? 0 : 1, id = hash(j, k, 5);
    const wood = list[floor(hash(j, k, 8) * list.length)];
    const toCut = min(...cuts.map((c) => abs(mod(u - c + 0.5, 1) - 0.5))) * S, up = (q / rows) * S, down = ((1 - q) / rows) * S, edge = min(up, down, toCut);
    const light = (1 - 0.72 * smooth(gap + 1, gap - 0.6, edge)) * (1 - 0.14 * smooth(9, 0, down)) * (1 + 0.1 * smooth(gap + 4, gap + 1, up));
    wood(u + id * 7.3, v + at + id * 3.1, out, (id - 0.5) * spread, light);
    if (worn) {
      const bare = smooth(0.12, 0.42, layered(u + id, v, 5, 60, 3, 77) + 0.15 * noise(u, v, 3, 4, 78)) * worn; // paint that came off along the grain
      for (let c = 0; c < 3; c++) out[c] = mix(out[c], [122, 98, 74][c] * light, bare);
    }
  }, { rnd, grain: 3 });
}
/** Short boards in a zigzag: each one ends at the side of the next. `n` = how many times longer than wide. */
function herringbone(wood, n, turns, rnd) {
  const grain = board(WOODS[wood], { rings: 52, wild: 0.1, seed: 3 }), W = S / (sqrt(2) * n * turns), line = 1.5;
  return pixels((u, v, out) => {
    const [x, y] = [u * S, v * S], p = (x + y) / sqrt(2) / W, q = (x - y) / sqrt(2) / W, i = floor(p), j = floor(q), k = mod(i - j, 2 * n), flat = k < n;
    const along = flat ? k + p - i : 2 * n - 1 - k + q - j, across = flat ? q - j : p - i;
    // Where its middle lies in the picture: the same board at the other side of the picture has the same number.
    const [cp, cq] = flat ? [i - k + n / 2, j + 0.5] : [i + 0.5, j - (2 * n - 1 - k) + n / 2];
    const [cx, cy] = [((cp + cq) * W) / sqrt(2), ((cp - cq) * W) / sqrt(2)].map((c) => mod(Math.round(c), S)), id = hash(cx, cy, 11);
    const edge = min(across, 1 - across, along, n - along) * W;
    const light = (1 - 0.6 * smooth(line + 1, line - 0.5, edge)) * (flat ? 1.03 : 0.95) * (1 + 0.07 * smooth(line + 4, line + 1, min(across, along) * W));
    grain((along * W) / S + id * 5.7, (across * W) / S + id * 9.3, out, (id - 0.5) * 0.3, light);
  }, { rnd, grain: 3, over: 2 });
}
/** Slanting boards that meet in straight lines. */
function chevron(wood, columns, rows, rnd) {
  const grain = board(WOODS[wood], { rings: 52, wild: 0.1, seed: 5 }), C = S / columns, H = S / rows, lean = 0.72, k = 1 / sqrt(1 + lean * lean);
  return pixels((u, v, out) => {
    const col = floor(u * columns), x = u * S - col * C, rise = col % 2 ? x * lean : (C - x) * lean, y = (v * S + rise) / H, j = floor(y), id = hash(col, mod(j, rows), 21);
    const edge = min(min(y - j, 1 - y + j) * H * k, x, C - x), light = (1 - 0.6 * smooth(2.4, 0.9, edge)) * (col % 2 ? 1.03 : 0.96);
    grain(x / k / S + id * 4.1, ((y - j) * H * k) / S + id * 8.7, out, (id - 0.5) * 0.28, light);
  }, { rnd, grain: 3, over: 2 });
}
const plain = (wood, options) => (rnd) => { const b = board(WOODS[wood], options); return pixels((u, v, out) => b(u, v, out), { rnd, grain: 3 }); };
const WOOD = [
  ["Oak grain", "oak grain veneer", plain("Oak", { rings: 34, wild: 0.2, pores: 1, seed: 12 })],
  ["Walnut grain", "walnut grain dark", plain("Walnut", { rings: 30, wild: 0.24, pores: 0.8, contrast: 1.15, seed: 25 })],
  ["Oak planks", "oak planks floor", (rnd) => planks(["Oak"], 6, rnd, { rings: 40, wild: 0.1, pores: 0.9 })],
  ["Walnut planks", "walnut planks floor dark", (rnd) => planks(["Walnut"], 6, rnd, { rings: 40, wild: 0.1, pores: 0.7, contrast: 1.15 })],
  ["Oak herringbone", "oak herringbone parquet floor", (rnd) => herringbone("Oak", 5, 2, rnd)],
  ["Pine with knots", "pine knots light", plain("Pine", { rings: 30, wild: 0.13, pores: 0.1, contrast: 1.2, seed: 41, knots: [[0.22, 0.3, 0.026], [0.7, 0.62, 0.034], [0.48, 0.9, 0.018], [0.9, 0.16, 0.021]] })],
  ["Whitewashed planks", "white whitewashed planks shabby", (rnd) => planks(["White"], 6, rnd, { rings: 36, wild: 0.1, pores: 0.6, contrast: 1.2, spread: 0.12, worn: 0.5 })],
  ["Weathered planks", "grey weathered planks barn rustic", (rnd) => planks(["Weathered"], 6, rnd, { rings: 46, wild: 0.1, pores: 1, contrast: 1.35, gap: 2.4, spread: 0.3 })],
  ["Cherry grain", "cherry red grain", plain("Cherry", { rings: 24, wild: 0.26, pores: 0.3, seed: 58 })],
  ["Walnut herringbone", "walnut herringbone parquet dark", (rnd) => herringbone("Walnut", 5, 2, rnd)],
  ["Maple grain", "maple light pale grain", plain("Maple", { rings: 22, wild: 0.24, pores: 0.15, contrast: 0.85, seed: 66 })],
  ["Reclaimed planks", "reclaimed mixed planks rustic", (rnd) => planks(["Chestnut", "Weathered", "Oak", "Walnut", "Pine"], 8, rnd, { rings: 40, wild: 0.11, pores: 0.6, gap: 2, spread: 0.25 })],
  ["Ebony grain", "ebony black dark grain", plain("Ebony", { rings: 48, wild: 0.16, pores: 0.4, contrast: 1.35, seed: 73 })],
  ["Chestnut chevron", "chestnut chevron parquet floor", (rnd) => chevron("Chestnut", 4, 15, rnd)],
  ["Bamboo", "bamboo cane asian", (rnd) => {
    const n = 12, r = ramp(["#8d6a2c", "#c49a4a", "#dfbf74", "#f0dca2"]), stalk = Array.from({ length: n }, () => ({ at: [rnd(), rnd() * 0.3 + 0.35], tone: rnd() }));
    return pixels((u, v, out) => {
      const i = floor(u * n), x = (u * n - i) * 2 - 1, { at, tone } = stalk[i];
      let [node, glow] = [0, 0];
      for (const a of [at[0], at[0] + at[1]]) { const d = (mod(v - a - 0.006 * x * x + 0.5, 1) - 0.5) * S; node = max(node, smooth(5, 1.5, abs(d))); glow += 0.6 * smooth(34, 0, d) * (d > 0) - 0.5 * smooth(18, 0, -d) * (d < 0); }
      const round = sqrt(max(0, 1 - x * x * 0.97)), fibre = noise(u, v, 330, 5, 3) * 0.6 + noise(u, v, 560, 14, 4) * 0.4;
      put(out, r.at(0.56 + 0.3 * (tone - 0.5) + 0.1 * fibre + 0.08 * noise(u, v, 12, 3, 6) + 0.12 * glow - 0.42 * node), 0.45 + 0.62 * round, 0.16 * smooth(0.35, 0, abs(x + 0.35)));
    }, { rnd, grain: 3 });
  }],
  ["Chipboard", "chipboard osb strand board", (rnd) => {
    const r = ramp(["#9c6c38", "#c4935a", "#dbb27c", "#edd0a0", "#f6e2bd"]);
    let s = "";
    for (let i = 0; i < 2300; i++) {
      const [x, y, a] = [rnd() * S, rnd() * S, rnd() * 180], [l, w] = [34 + rnd() * 78, 7 + rnd() * 17], t = 0.15 + rnd() * 0.8, skew = (rnd() - 0.5) * 22;
      const lines = [0.3, 0.55, 0.8].map((k) => `<path d="M ${n1(-l + 4)} ${n1(-w + 2 * w * k)} L ${n1(l - 4)} ${n1(-w + 2 * w * k + (rnd() - 0.5) * 4)}" stroke="${r.hex(t - 0.22)}" stroke-width="${n1(0.8 + rnd())}" opacity="0.55"/>`).join("");
      s += `<g transform="translate(${n1(x)} ${n1(y)}) rotate(${n1(a)})"><path d="M ${n1(-l)} ${n1(-w + skew * 0.3)} L ${n1(l - skew)} ${n1(-w)} L ${n1(l)} ${n1(w - 3)} L ${n1(-l + skew)} ${n1(w)} Z" transform="translate(1.6 2)" fill="#5a3714" opacity="0.28"/><path d="M ${n1(-l)} ${n1(-w + skew * 0.3)} L ${n1(l - skew)} ${n1(-w)} L ${n1(l)} ${n1(w - 3)} L ${n1(-l + skew)} ${n1(w)} Z" fill="${r.hex(t)}"/>${lines}</g>`;
    }
    return around(ground("#b98850"), s);
  }],
  ["End grain blocks", "end grain blocks butcher block rings", (rnd) => {
    const n = 8, kinds = ["Oak", "Chestnut", "Walnut", "Maple", "Oak", "Chestnut"].map((w) => ramp(WOODS[w]));
    return pixels((u, v, out) => {
      const [i, j] = [floor(u * n), floor(v * n)], [x, y] = [u * n - i - 0.5, v * n - j - 0.5], h = (k) => hash(i, j, k), turn = h(1) * 2 * PI;
      const [dx, dy] = [x - cos(turn) * (0.35 + h(2) * 0.9), y - sin(turn) * (0.35 + h(2) * 0.9)], d = hypot(dx, dy) + 0.018 * noise(u, v, 40, 40, 4), at = d * (9 + h(3) * 7), f = at - floor(at);
      const ray = smooth(0.35, 0.8, abs(noise(mod(atan2(dy, dx) / (2 * PI), 1), d / 4, 240, 24, 5))), edge = min(0.5 - abs(x), 0.5 - abs(y)) * (S / n);
      put(out, kinds[floor(h(4) * kinds.length)].at(0.66 + 0.22 * (h(5) - 0.5) - 0.5 * pow(f, 2) * smooth(1, 0.92, f) + 0.07 * noise(u, v, 260, 260, 6) - 0.12 * ray), (1 - 0.65 * smooth(2.6, 1, edge)) * (1 + 0.08 * smooth(7, 2, edge) * (x + y < 0 ? 1 : -1)));
    }, { rnd, grain: 4 });
  }],
];

/* ---------- materials ---------- */
/** Threads over and under each other: `n` each way. `over(i, j)` = the upright one is on top there. */
function woven(n, warp, weft, { rnd, on = (i, j) => (i + j) % 2 === 0, slub = 0.2, gap = [60, 50, 40], wide = 0.47, uneven = 0.12, deep = 0.5 }) {
  return pixels((u, v, out) => {
    const [X, Y] = [u * n, v * n], [i, j] = [floor(X), floor(Y)], [x, y] = [X - i - 0.5, Y - j - 0.5];
    const thick = (k, along, seed) => wide + uneven * noise(along, (k + 0.5) / n, 24, n, seed);
    const [a, b] = [1 - (x / thick(i, v, 1)) ** 2, 1 - (y / thick(j, u, 2)) ** 2], up = on(i, j) ? 1 : -1;
    const [za, zb] = [a > 0 ? sqrt(a) * 0.6 + up * cos(PI * y) * 0.5 : -9, b > 0 ? sqrt(b) * 0.6 - up * cos(PI * x) * 0.5 : -9];
    if (za < -2 && zb < -2) return put(out, gap);
    const top = za > zb, z = max(za, zb), side = top ? x : y, [k, along] = top ? [i, v] : [j, u];
    const tone = 1 + slub * (hash(k, top ? 1 : 2, 9) - 0.5) + slub * noise(along, (k + 0.5) / n, 16, n, top ? 5 : 6) + 0.1 * noise(u, v, top ? n * 5 : n, top ? n : n * 5, 7);
    put(out, top ? warp : weft, tone * mix(1 - deep, 1.06, clamp(z + 0.1)) * (1 - 0.22 * side));
  }, { rnd, grain: 3, over: 2 });
}
/** Paper or foil that was crumpled and opened again: flat three-cornered pieces that meet in sharp folds, larger and smaller ones. */
function crumpled(u, v, seed, sizes) {
  let h = 0;
  for (const [n, high] of sizes) {
    const x = u * n + 0.55 * noise(u, v, n >> 1, n >> 1, seed + n), y = v * n + 0.55 * noise(u, v, n >> 1, n >> 1, seed + n + 1), xi = floor(x), yi = floor(y), [a, b] = [x - xi, y - yi];
    const at = (i, j) => hash(mod(xi + i, n), mod(yi + j, n), seed + n + 2), [p, q, r, t] = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
    if (hash(mod(xi, n), mod(yi, n), seed + n + 3) > 0.5) h += high * (a > b ? p + a * (q - p) + b * (t - q) : p + b * (r - p) + a * (t - r));
    else h += high * (a + b < 1 ? p + a * (q - p) + b * (r - p) : t + (1 - a) * (r - t) + (1 - b) * (q - t));
  }
  return h;
}
/** Grain of leather: small cushions with creases between them. */
const leather = (colors, seed, shine) => (rnd) => {
  const r = ramp(colors);
  return surface((u, v) => {
    const [a, b] = [u + 0.004 * noise(u, v, 18, 18, seed), v + 0.004 * noise(u, v, 18, 18, seed + 1)], big = cells(a, b, 62, seed), small = cells(a, b, 128, seed + 3);
    return 3.4 * smooth(0, 0.38, big.d2 - big.d1) + 1.1 * smooth(0, 0.4, small.d2 - small.d1) + 5 * layered(u, v, 4, 4, 3, seed + 5);
  }, (u, v, light, out, h) => {
    const crease = smooth(1.6, 0, h - 5 * layered(u, v, 4, 4, 3, seed + 5));
    put(out, r.at(0.56 + 0.35 * layered(u, v, 3, 3, 4, seed + 7) - 0.3 * crease), 0.35 + 0.65 * light, shine * smooth(1.12, 1.5, light));
  }, { rnd, grain: 3 });
};
const MATERIAL = [
  ["Natural linen", "linen fabric cloth natural", (rnd) => woven(140, rgb("#d9c9ab"), rgb("#cfbd9b"), { rnd, gap: rgb("#8f7d5d"), slub: 0.3 })],
  ["Tan leather", "leather tan brown", leather(["#5b2f16", "#8a4f28", "#ab6c3c", "#c98d5a"], 4, 0.3)],
  ["Concrete", "concrete cement grey wall", (rnd) => {
    const r = ramp(["#7d7c79", "#9c9a96", "#b4b2ad", "#cbc9c4"]);
    return surface((u, v) => { const c = cells(u, v, 34, 9, 1), hole = hash(c.id, 2, 9) > 0.86 ? smooth(0.08 + 0.13 * hash(c.id, 3, 9), 0.02, c.d1) : 0; return 2.6 * layered(u, v, 60, 60, 3, 3) - 9 * hole; },
      (u, v, light, out, h) => put(out, r.at(0.52 + 0.62 * layered(u, v, 3, 3, 5, 5) + 0.16 * noise(u, v, 240, 240, 6) - 0.5 * smooth(-3, -8, h)), 0.3 + 0.7 * light), { rnd, grain: 7 });
  }],
  ["Blue denim", "denim jeans blue fabric", (rnd) => woven(200, rgb("#35557f"), rgb("#c9d2dc"), { rnd, on: (i, j) => (i + j) % 4 !== 0, slub: 0.55, gap: rgb("#1c2f4b"), uneven: 0.1 })],
  ["Burlap", "burlap jute sack rustic", (rnd) => woven(56, rgb("#c29a63"), rgb("#b88e57"), { rnd, gap: rgb("#4d361a"), wide: 0.41, uneven: 0.2, slub: 0.35, deep: 0.62 })],
  ["Terrazzo stone", "terrazzo stone chips floor", (rnd) => {
    const chips = ["#3f4a55", "#c9744f", "#e0b07a", "#8fa59a", "#d9d2c6", "#7d5a4a", "#f4efe6", "#a9b4ba"];
    const chip = (x, y, size) => { const n = 5 + floor(rnd() * 3), a0 = rnd() * 6; return `<path d="M ${Array.from({ length: n }, (_, i) => { const a = a0 + ((i + (rnd() - 0.5) * 0.7) / n) * 2 * PI, q = size * (0.62 + rnd() * 0.5); return `${n1(x + q * cos(a))} ${n1(y + q * sin(a) * 0.85)}`; }).join(" L ")} Z" fill="${chips[floor(rnd() * chips.length)]}"/>`; };
    const big = scattered(rnd, 210, 62), dust = Array.from({ length: 1500 }, () => [rnd() * S, rnd() * S]);
    return around(ground("#ece7de"), dust.map(([x, y]) => chip(x, y, 2.5 + rnd() * 5)).join("") + big.map(([x, y]) => chip(x, y, 14 + rnd() * 24)).join(""));
  }],
  ["Cream knit", "knit wool sweater cream", (rnd) => {
    const [w, h] = [50, 40], leg = (d) => `<path d="M ${25 + d * 2} 52 C ${25 + d * 1} 34 ${25 + d * 9} 14 ${25 + d * 20} 2 C ${25 + d * 27} 8 ${25 + d * 25} 26 ${25 + d * 16} 38 C ${25 + d * 10} 46 ${25 + d * 5} 50 ${25 + d * 2} 52 Z" fill="url(#k${d})"/>${[[5, 15], [10, 20]].map(([a, b]) => `<path d="M ${25 + d * (a - 1)} 47 C ${25 + d * (a + 1)} 32 ${25 + d * b} 18 ${25 + d * (b + 3)} 7" fill="none" stroke="#b7a27f" stroke-width="1.5" opacity="0.5"/>`).join("")}`;
    const g = grid(w, h, leg(-1) + leg(1)), shade = (d) => `<linearGradient id="k${d}" x1="${d < 0 ? 1 : 0}" x2="${d < 0 ? 0 : 1}" y1="0.3" y2="0.6"><stop offset="0" stop-color="#b9a582"/><stop offset="0.35" stop-color="#efe3cc"/><stop offset="0.7" stop-color="#f8f0df"/><stop offset="1" stop-color="#c6b391"/></linearGradient>`;
    void rnd;
    return svg(ground("#8f7b59") + g.body, shade(-1) + shade(1) + g.defs);
  }],
  ["Black leather", "leather black dark", leather(["#0c0c0e", "#19191c", "#27272b", "#3b3b40"], 14, 0.34)],
  ["Crumpled kraft paper", "kraft paper crumpled brown", (rnd) => {
    const r = ramp(["#8f6a42", "#b58d60", "#c9a477", "#dcbd94"]);
    return surface((u, v) => crumpled(u, v, 33, [[5, 44], [11, 26], [24, 11], [52, 3.5]]), (u, v, light, out) => put(out, r.at(0.6 + 0.1 * layered(u, v, 5, 5, 3, 6) + 0.1 * noise(u, v, 120, 340, 7)), 0.3 + 0.7 * light), { rnd, grain: 8, over: 2 });
  }],
  ["Cork", "cork board natural", (rnd) => {
    const r = ramp(["#6b4423", "#a87744", "#c89a63", "#deb987", "#ecd0a4"]);
    return pixels((u, v, out) => {
      const [a, b] = [u + 0.006 * noise(u, v, 40, 40, 1), v + 0.006 * noise(u, v, 40, 40, 2)], c = cells(a, b, 58, 3, 1), f = cells(a, b, 120, 8, 1);
      const seam = smooth(0.14, 0, c.d2 - c.d1), speck = hash(c.id, 4, 3) > 0.9 ? 0.5 * smooth(0.5, 0.2, c.d1) : 0;
      put(out, r.at(0.58 + 0.42 * (hash(c.id, 1, 3) - 0.5) + 0.2 * (hash(f.id, 1, 8) - 0.5) - 0.24 * seam - speck + 0.16 * noise(u, v, 200, 200, 4)));
    }, { rnd, grain: 10 });
  }],
  ["Emerald velvet", "velvet emerald green luxury fabric", (rnd) => {
    const r = ramp(["#01160f", "#03402c", "#0a6e4b", "#2fa377", "#8fdcba"]);
    return pixels((u, v, out) => {
      const f = 2 * PI * (3 * u + 2 * v + 0.34 * noise(u, v, 2, 2, 5) + 0.12 * noise(u, v, 5, 4, 6)), fold = 0.5 + 0.5 * sin(f + 0.7 * sin(f));
      put(out, r.at(0.1 + 0.56 * pow(fold, 1.7) + 0.2 * pow(max(0, sin(f + 0.9)), 14) + 0.07 * noise(u, v, 300, 240, 7) + 0.06 * noise(u, v, 90, 90, 8)));
    }, { rnd, grain: 9 });
  }],
  ["Carbon fibre", "carbon fibre black weave tech", (rnd) => {
    const n = 40;
    return pixels((u, v, out) => {
      const [X, Y] = [u * n, v * n], [i, j] = [floor(X), floor(Y)], k = (i + j) % 4, up = k < 2; // each strand goes over two and under two
      const along = up ? (k + Y - j) / 2 : (k - 2 + X - i) / 2, side = up ? X - i : Y - j, strand = noise(u, v, up ? 600 : 12, up ? 12 : 600, 3);
      const bow = sin(PI * clamp(along)), base = (up ? 30 : 46) + (up ? 62 : 84) * pow(bow, 1.6) * (up ? 1 - along * 0.35 : 0.65 + along * 0.35);
      const t = (base + 13 * strand) * (1 - 0.6 * smooth(0.42, 0.5, abs(side - 0.5)));
      [out[0], out[1], out[2]] = [t, t * 1.02, t * 1.07];
    }, { rnd, grain: 3, over: 2 });
  }],
  ["Granite", "granite stone speckled grey", (rnd) => {
    const tones = ["#1f2124", "#55585c", "#8c8f92", "#b9babb", "#dcdcda", "#c9b3a4", "#efeeec"].map(rgb), share = [0.12, 0.25, 0.45, 0.68, 0.84, 0.93, 1];
    return pixels((u, v, out) => {
      const [a, b] = [u + 0.0035 * layered(u, v, 90, 90, 2, 1), v + 0.0035 * layered(u, v, 90, 90, 2, 2)], big = cells(a, b, 84, 5, 1), fine = cells(a, b, 190, 6, 1), cloud = 0.12 * noise(u, v, 4, 4, 7);
      const t = (id, s) => tones[share.findIndex((q) => clamp(hash(id, 1, s) + cloud, 0, 1) <= q)], [p, q] = [t(big.id, 5), t(fine.id, 6)], w = hash(big.id, 2, 5) > 0.45 ? 0.3 : 0.75;
      for (let c = 0; c < 3; c++) out[c] = mix(p[c], q[c], w);
    }, { rnd, grain: 10 });
  }],
  ["Grey felt", "felt wool grey fabric", (rnd) => {
    let s = "";
    for (let i = 0; i < 9000; i++) {
      const [x, y, a, l, b] = [rnd() * S, rnd() * S, rnd() * 2 * PI, 14 + rnd() * 34, (rnd() - 0.5) * 30], light = rnd();
      s += `<path d="M ${n1(x)} ${n1(y)} q ${n1((cos(a) * l) / 2 - sin(a) * b)} ${n1((sin(a) * l) / 2 + cos(a) * b)} ${n1(cos(a) * l)} ${n1(sin(a) * l)}" stroke="${light > 0.5 ? "#c9ccd0" : "#4d5156"}" stroke-width="${n1(0.7 + rnd() * 1.5)}" opacity="${n1(0.25 + rnd() * 0.45)}"/>`;
    }
    return around(ground("#878b90"), `<g fill="none" stroke-linecap="round">${s}</g>`);
  }],
  ["Navy linen", "linen fabric navy blue cloth", (rnd) => woven(140, rgb("#2e436b"), rgb("#253859"), { rnd, gap: rgb("#101a2d"), slub: 0.4 })],
];

/* ---------- patterns ---------- */
const PATTERN = [
  ["Houndstooth", "houndstooth check classic black white", (rnd) => {
    const n = 10, [dark, light] = [rgb("#1c1b1d"), rgb("#f5f1ea")];
    return pixels((u, v, out) => { const x = mod(u * n, 1), y = mod(v * n, 1), stripe = mod((x + y) * 2, 1) < 0.5; put(out, (stripe ? x < 0.5 : y < 0.5) ? dark : light); }, { rnd, grain: 2, over: 3 });
  }],
  ["Moroccan lattice", "moroccan lattice trellis teal gold", () => {
    const [w, h] = [150, 200], shape = "M 75 8 C 78 34 92 46 112 52 C 130 58 142 74 142 100 C 142 126 130 142 112 148 C 92 154 78 166 75 192 C 72 166 58 154 38 148 C 20 142 8 126 8 100 C 8 74 20 58 38 52 C 58 46 72 34 75 8 Z";
    const one = `<path d="${shape}" fill="#0f5a5e" stroke="#d9b25f" stroke-width="5"/><path d="${shape}" transform="translate(75 100) scale(0.72) translate(-75 -100)" fill="none" stroke="#e9d29a" stroke-width="2.6"/><path d="M 75 74 L 88 100 L 75 126 L 62 100 Z" fill="#d9b25f"/>`;
    const g = grid(w, h, `${one}<g transform="translate(75 100)">${one}</g>`);
    return svg(ground("#0b4347") + g.body, g.defs);
  }],
  ["Tumbling blocks", "cubes blocks 3d geometric", () => {
    const [w, h] = [150, 240], [a, s] = [w / 2, h / 3], cube = (x, y) => `<path d="M ${x} ${y - s} l ${a} ${s / 2} l ${-a} ${s / 2} l ${-a} ${-s / 2} Z" fill="#f2d9b8"/><path d="M ${x - a} ${y - s / 2} l ${a} ${s / 2} v ${s} l ${-a} ${-s / 2} Z" fill="#c9835a"/><path d="M ${x + a} ${y - s / 2} l ${-a} ${s / 2} v ${s} l ${a} ${-s / 2} Z" fill="#5f3a3a"/>`;
    const g = grid(w, h, `<g shape-rendering="geometricPrecision" stroke-linejoin="round" stroke="#fff6ea" stroke-width="1.6">${cube(a, s)}${cube(w, s * 2.5)}</g>`);
    return svg(ground("#c9835a") + g.body, g.defs);
  }],
  ["Rattan cane", "rattan cane webbing woven natural", () => {
    const q = 100, band = (id, a, b) => `<linearGradient id="${id}" ${a}><stop offset="0" stop-color="${b[0]}"/><stop offset="0.45" stop-color="${b[1]}"/><stop offset="1" stop-color="${b[0]}"/></linearGradient>`;
    const up = (x) => `<rect x="${x}" y="-2" width="11" height="104" fill="url(#v)" stroke="#7d5526" stroke-width="0.9"/>`, flat = (y) => `<rect x="-2" y="${y}" width="104" height="11" fill="url(#h)" stroke="#7d5526" stroke-width="0.9"/>`;
    const slant = (a) => `<g transform="rotate(${a} 50 50)"><rect x="-30" y="43" width="160" height="14" fill="url(#h)" stroke="#7d5526" stroke-width="0.9"/></g>`;
    const over = `<rect x="-2" y="18" width="42" height="11" fill="url(#h)" stroke="#7d5526" stroke-width="0.9"/><rect x="60" y="71" width="42" height="11" fill="url(#h)" stroke="#7d5526" stroke-width="0.9"/>`;
    const g = grid(q, q, `${flat(18)}${flat(71)}${up(18)}${up(71)}${over}${slant(45)}${slant(-45)}`);
    return svg(ground("#4a3016") + g.body, band("v", 'x1="0" x2="1"', ["#c0904e", "#eccb92"]) + band("h", 'x1="0" x2="0" y1="0" y2="1"', ["#c0904e", "#eccb92"]) + g.defs);
  }],
  ["Damask", "damask floral classic burgundy luxury", () => {
    const [w, h] = [300, 400], light = "#a23a4c", dark = "#5e1424";
    const both = (d, rest = "") => `<path d="${d}" ${rest}/><path d="${d}" transform="scale(-1 1)" ${rest}/>`, leaf = (x, y, a, l) => both(`M ${x} ${y} q ${n1(cos(a) * l * 0.5 - sin(a) * l * 0.3)} ${n1(sin(a) * l * 0.5 + cos(a) * l * 0.3)} ${n1(cos(a) * l)} ${n1(sin(a) * l)} q ${n1(-cos(a) * l * 0.5 + sin(a) * l * 0.3)} ${n1(-sin(a) * l * 0.5 - cos(a) * l * 0.3)} ${n1(-cos(a) * l)} ${n1(-sin(a) * l)} Z`);
    // A frame of two vines that meet above and below, leaves along them, and a flower in the middle.
    const vine = both("M 0 -200 C 20 -150 130 -110 130 0 C 130 110 20 150 0 200", `fill="none" stroke="${light}" stroke-width="9"`);
    const leaves = [[62, -128, -1, 42], [104, -84, -0.55, 40], [104, -84, 2.2, 40], [128, -20, 2.6, 46], [128, 24, -2.5, 44], [106, 82, 3.4, 42], [66, 126, -2.1, 40], [66, 126, 0.95, 40]].map(([x, y, a, l]) => leaf(x, y, a, l)).join("");
    const flower = `${both("M 0 -118 C 22 -92 26 -66 8 -42 C 34 -62 62 -56 64 -30 C 66 -8 44 2 30 -8 C 42 10 30 34 10 36 L 0 36 Z")}${both("M 0 44 C 26 40 50 52 52 78 C 52 98 30 102 24 86 C 20 74 10 70 0 92 Z")}${both("M 0 96 C 8 108 10 122 0 142 Z")}`;
    const core = `<g fill="${dark}">${both("M 0 -92 C 10 -74 10 -58 0 -40 Z")}${both("M 16 -30 C 30 -42 46 -38 50 -26 C 40 -16 26 -16 16 -30 Z")}${both("M 0 -24 C 12 -12 12 8 0 24 Z")}${both("M 20 62 C 32 62 40 70 40 82 C 32 80 24 74 20 62 Z")}</g>`;
    const motif = `<g fill="${light}">${vine}${leaves}${flower}${core}<circle r="9" cy="-200"/><circle r="9" cy="200"/></g>`;
    const g = grid(w, h, `<g transform="translate(75 100)">${motif}</g><g transform="translate(225 300)">${motif}</g>`);
    return svg(ground(dark) + g.body, g.defs);
  }],
  ["Azulejo tiles", "azulejo portuguese tiles blue ceramic", () => {
    const q = 200, c = q / 2, turn = (n, body) => Array.from({ length: n }, (_, i) => `<g transform="rotate(${(360 / n) * i} ${c} ${c})">${body}</g>`).join("");
    const corner = `<path d="M 0 0 H 62 A 62 62 0 0 1 0 62 Z" fill="#1d4f91"/><path d="M 0 0 H 44 A 44 44 0 0 1 0 44 Z" fill="#f7f5ef"/><path d="M 0 0 H 28 A 28 28 0 0 1 0 28 Z" fill="#e3a93c"/>`;
    const petal = `<path d="M 100 100 C 78 76 82 42 100 22 C 118 42 122 76 100 100 Z" fill="#1d4f91"/><path d="M 100 90 C 90 74 92 54 100 42 C 108 54 110 74 100 90 Z" fill="#8fb8e0"/>`;
    const leaf = `<g transform="rotate(45 100 100)"><path d="M 100 92 C 88 74 92 54 100 40 C 108 54 112 74 100 92 Z" fill="#4f86c2"/><circle cx="100" cy="28" r="6" fill="#e3a93c"/></g>`;
    const g = grid(q, q, `<rect width="${q}" height="${q}" fill="#f7f5ef"/>${turn(4, corner)}${turn(4, leaf)}${turn(4, petal)}<circle cx="100" cy="100" r="15" fill="#e3a93c"/><circle cx="100" cy="100" r="7" fill="#1d4f91"/><rect x="0.8" y="0.8" width="${q - 1.6}" height="${q - 1.6}" fill="none" stroke="#c9c6bc" stroke-width="1.8"/>`);
    return svg(ground("#f7f5ef") + g.body, g.defs);
  }],
  ["Basket weave", "basket weave woven brown", () => {
    const q = 150, n = 3, b = q / n, strip = (x, y, w, h, id) => `<rect x="${x + 1.5}" y="${y + 1.5}" width="${w - 3}" height="${h - 3}" rx="7" fill="url(#${id})"/>`;
    const block = (x, y, flat) => `<g transform="translate(${x} ${y})">${Array.from({ length: n }, (_, i) => (flat ? strip(0, i * b, q, b, "h") : strip(i * b, 0, b, q, "v"))).join("")}<rect width="${q}" height="${q}" fill="url(#${flat ? "sh" : "sv"})"/></g>`;
    const tone = (id, a) => `<linearGradient id="${id}" ${a}><stop offset="0" stop-color="#9a6a38"/><stop offset="0.4" stop-color="#d9ae74"/><stop offset="1" stop-color="#8a5c2e"/></linearGradient>`;
    const dim = (id, a) => `<linearGradient id="${id}" ${a}><stop offset="0" stop-color="#2a1706" stop-opacity="0.55"/><stop offset="0.2" stop-color="#2a1706" stop-opacity="0"/><stop offset="0.8" stop-color="#2a1706" stop-opacity="0"/><stop offset="1" stop-color="#2a1706" stop-opacity="0.55"/></linearGradient>`;
    const [across, down] = ['x1="0" x2="1" y1="0" y2="0"', 'x1="0" x2="0" y1="0" y2="1"'], g = grid(2 * q, 2 * q, block(0, 0, true) + block(q, 0, false) + block(0, q, false) + block(q, q, true));
    return svg(ground("#3a230f") + g.body, tone("h", down) + tone("v", across) + dim("sh", across) + dim("sv", down) + g.defs);
  }],
  ["Leopard spots", "leopard animal print spots", (rnd) => {
    const loop = (x, y, r, n, wild, turn) => { const p = Array.from({ length: n }, (_, i) => { const a = turn + (i / n) * 2 * PI, q = r * (1 + (rnd() - 0.5) * wild); return [x + q * cos(a) * 1.15, y + q * sin(a) * 0.9]; }); return p.map((c, i) => { const [a, b, d] = [p[(i + n - 1) % n], p[(i + 1) % n], p[(i + 2) % n]]; return `${i ? "" : `M ${n1(c[0])} ${n1(c[1])} `}C ${n1(c[0] + (b[0] - a[0]) / 6)} ${n1(c[1] + (b[1] - a[1]) / 6)} ${n1(b[0] - (d[0] - c[0]) / 6)} ${n1(b[1] - (d[1] - c[1]) / 6)} ${n1(b[0])} ${n1(b[1])}`; }).join(" ") + " Z"; };
    const spots = scattered(rnd, 190, 72);
    const rose = ([x, y]) => { const r = 24 + rnd() * 11, parts = 3 + floor(rnd() * 2), a0 = rnd() * 6; return `<path d="${loop(x, y, r * 0.86, 8, 0.35, a0)}" fill="#a5642a"/>${Array.from({ length: parts }, (_, i) => { const a = a0 + (i / parts) * 2 * PI + (rnd() - 0.5) * 0.4, span = (0.56 + rnd() * 0.26) * ((2 * PI) / parts), at = (t, q) => `${n1(x + cos(a + t) * q * 1.15)} ${n1(y + sin(a + t) * q * 0.92)}`; return `<path d="M ${at(0, r)} Q ${at(span / 2, r * 1.14)} ${at(span, r * 0.98)}" stroke="#1f1209" stroke-width="${n1(11 + rnd() * 6)}" stroke-linecap="round" fill="none"/>`; }).join("")}`; };
    const small = Array.from({ length: 900 }, () => [rnd() * S, rnd() * S]).filter(([x, y]) => spots.every(([a, b]) => { const dx = abs(a - x), dy = abs(b - y); return hypot(min(dx, S - dx), min(dy, S - dy)) > 50; })).slice(0, 130);
    return around(ground("#d9a25c"), small.map(([x, y]) => `<path d="${loop(x, y, 4 + rnd() * 5, 6, 0.5, rnd() * 6)}" fill="#2a180c"/>`).join("") + spots.map(rose).join(""));
  }],
  ["Asanoha", "asanoha japanese star hemp leaf indigo", () => {
    const [w, h] = [S / 7, S / 4], [a, b] = [w / 2, h / 2], lines = [];
    // Three-cornered cells; in each, lines go from the corners to the middle.
    const tri = (...p) => { const m = [0, 1].map((k) => (p[0][k] + p[1][k] + p[2][k]) / 3); p.forEach((c, i) => lines.push([c, p[(i + 1) % 3]], [c, m])); };
    for (const [x, y] of [[0, 0], [a, b]]) { tri([x, y], [x + w, y], [x + a, y + b]); tri([x, y], [x + a, y + b], [x - a, y + b]); }
    const g = grid(w, h, `<g stroke="#f1ead9" stroke-width="4.5" stroke-linecap="round">${lines.map(([p, q]) => `<path d="M ${n1(p[0])} ${n1(p[1])} L ${n1(q[0])} ${n1(q[1])}"/>`).join("")}</g>`);
    return svg(ground("#1f3357") + g.body, g.defs);
  }],
  ["Palm leaves", "palm leaves tropical jungle green", (rnd) => {
    const greens = [["#0f5a3c", "#0b452e"], ["#1d7a4f", "#135c3a"], ["#4f9d63", "#33794a"], ["#8dbf7a", "#629a58"]];
    const frond = (x, y, size, turn, [fill, line]) => {
      let s = "";
      for (let i = 0; i < 15; i++) for (const d of [-1, 1]) {
        const t = i / 14, [px, py] = [0, mix(0, -size, t)], l = size * 0.52 * sin(PI * (0.16 + 0.8 * t)) + size * 0.05, a = d * mix(1.5, 0.45, t), [ex, ey] = [px + sin(a) * l, py - cos(a) * l + l * 0.18], [nx, ny] = [cos(a) * size * 0.03, sin(a) * size * 0.03];
        s += `<path d="M ${n1(px)} ${n1(py)} Q ${n1((px + ex) / 2 - nx)} ${n1((py + ey) / 2 - ny - size * 0.02)} ${n1(ex)} ${n1(ey)} Q ${n1((px + ex) / 2 + nx)} ${n1((py + ey) / 2 + ny + size * 0.02)} ${n1(px)} ${n1(py + size * 0.03)} Z" fill="${fill}"/>`;
      }
      return `<g transform="translate(${n1(x)} ${n1(y)}) rotate(${n1(turn)})">${s}<path d="M 0 ${n1(size * 0.22)} L 0 ${n1(-size)}" stroke="${line}" stroke-width="${n1(size * 0.018)}" stroke-linecap="round"/></g>`;
    };
    const layers = [[26, 130, 0, 300], [22, 150, 1, 280], [17, 170, 2, 250], [11, 210, 3, 210]];
    return around(ground("#08301f"), layers.map(([n, apart, c, size]) => scattered(rnd, n, apart).map(([x, y]) => frond(x, y + size / 2, size * (0.85 + rnd() * 0.3), rnd() * 360, greens[c])).join("")).join(""));
  }],
  ["Greek key", "greek key meander gold navy classic", () => {
    const [w, h] = [150, 150], k = 12.5, at = (pts) => pts.map(([x, y], i) => `${i ? "L" : "M"} ${x * k} ${y * k}`).join(" ");
    const g = grid(w, h, `<path d="${at([[0, 9], [1, 9], [1, 2], [10, 2], [10, 7], [5, 7], [5, 5], [8, 5], [8, 4], [3, 4], [3, 9], [12, 9]])}" fill="none" stroke="#d8b25a" stroke-width="8" stroke-linejoin="miter" stroke-linecap="square"/><path d="M 0 ${0.4 * k} H ${w} M 0 ${10.6 * k} H ${w}" stroke="#d8b25a" stroke-width="4"/>`);
    return svg(ground("#14213d") + g.body, g.defs);
  }],
  ["Ikat diamonds", "ikat diamonds boho ethnic", (rnd) => {
    const bands = ["#f4ead8", "#c8452f", "#f4ead8", "#1f4e63", "#e5a13a", "#f4ead8", "#1f4e63"].map(rgb), [nx, ny] = [4, 3];
    return pixels((u, v, out) => {
      const thread = floor(u * 400), slip = 0.07 * (hash(thread, 1, 3) - 0.5) + 0.05 * noise(u, 0.5, 90, 1, 4) + 0.012 * noise(u, v, 400, 30, 5); // the dye has run along the threads
      const x = abs(mod(u * nx, 1) - 0.5) * 2, y = abs(mod(v * ny + slip, 1) - 0.5) * 2, step = floor(x * 7) / 7, d = (step * 0.6 + x * 0.4 + y) / 2;
      const at = d * bands.length * 0.999, k = floor(at), c = bands[k], next = bands[min(k + 1, bands.length - 1)], soft = smooth(0.9, 1, at - k) * 0.5;
      for (let m = 0; m < 3; m++) out[m] = mix(c[m], next[m], soft) * (0.97 + 0.06 * hash(thread, 2, 3) + 0.05 * noise(u, v, 400, 200, 6));
    }, { rnd, grain: 4, over: 2 });
  }],
  ["Zebra stripes", "zebra animal print stripes black white", (rnd) => pixels((u, v, out) => {
    const f = sin(2 * PI * (11 * v + 1.5 * noise(u, v, 1, 2, 4) + 0.75 * noise(u, v, 3, 3, 5) + 0.1 * noise(u, v, 14, 14, 6))) + 0.95 * noise(u, v, 3, 11, 7) - 0.05, t = smooth(-0.07, 0.07, f);
    put(out, [mix(28, 246, t), mix(24, 241, t), mix(24, 231, t)]);
  }, { rnd, grain: 3, over: 2 })],
  ["Argyle", "argyle diamonds knit classic", () => {
    const [w, h] = [200, 300], dia = (x, c) => `<path d="M ${x} 0 L ${x + w / 2} ${h / 2} L ${x} ${h} L ${x - w / 2} ${h / 2} Z" fill="${c}"/>`;
    const line = (x) => `<path d="M ${x} 0 l ${w} ${h} M ${x + w} 0 l ${-w} ${h}"/>`;
    const g = grid(2 * w, h, `${dia(w / 2, "#2f4a43")}${dia(1.5 * w, "#b5623f")}<g stroke="#fbf5e8" stroke-width="3" stroke-dasharray="11 7.03" fill="none">${line(0)}${line(w)}</g>`);
    return svg(ground("#e9dcc3") + g.body, g.defs);
  }],
  ["Shippo circles", "shippo japanese circles overlapping", () => {
    const q = 150, r = q / 2, petal = (x, y, a) => `<path transform="translate(${x} ${y}) rotate(${a})" d="M ${-r * 0.707} 0 A ${r} ${r} 0 0 1 ${r * 0.707} 0 A ${r} ${r} 0 0 1 ${-r * 0.707} 0 Z" fill="#e98b7a"/>`;
    const k = r / 2, g = grid(q, q, `${petal(k, k, 45)}${petal(3 * k, k, -45)}${petal(k, 3 * k, -45)}${petal(3 * k, 3 * k, 45)}<circle cx="${r}" cy="0" r="7" fill="#b8473f"/><circle cx="0" cy="${r}" r="7" fill="#b8473f"/>`);
    return svg(ground("#fdf1e7") + g.body, g.defs);
  }],
];

/* ---------- metals ---------- */
/** From the dark to the light parts of a metal. */
const METALS = {
  Steel: ["#3e4348", "#71767c", "#a3a8ad", "#cdd1d5", "#f4f6f7"],
  Silver: ["#4b4d52", "#85888e", "#b8bbc0", "#dfe1e4", "#ffffff"],
  Gold: ["#6b430d", "#a8761f", "#d3a13a", "#ecc769", "#f8e5a6", "#fffcec"],
  Brass: ["#4d3a10", "#86691f", "#b7963a", "#dac069", "#f7eab4"],
  Copper: ["#4a1d0e", "#8c4324", "#bf6c42", "#e29c72", "#fbdcc4"],
  Gunmetal: ["#121417", "#25292e", "#3d434a", "#616971", "#a0a8b0"],
  Iron: ["#25272a", "#4a4d51", "#6e7276", "#94989b", "#c9cccd"],
};
/** Metal rubbed in one direction: fine lines, and a soft light that comes and goes. */
const brushed = (colors, seed) => (rnd) => {
  const r = ramp(colors);
  return pixels((u, v, out) => {
    const line = 0.4 * noise(u, v, 3, 600, seed) + 0.35 * noise(u, v, 9, 400, seed + 1) + 0.25 * noise(u, v, 30, 600, seed + 2), sheen = 0.5 + 0.5 * sin(2 * PI * (u + v) + 1.3 * noise(u, v, 2, 2, seed + 3));
    put(out, r.at(0.3 + 0.42 * sheen + 0.22 * line));
  }, { rnd, grain: 4 });
};
/** Crumpled foil. */
const foil = (metal, seed) => (rnd) => {
  const r = ramp(METALS[metal]);
  return surface((u, v) => crumpled(u, v, seed, [[7, 70], [15, 42], [32, 20], [66, 8]]), (u, v, light, out, h, [gx, gy]) => put(out, r.at(0.5 + 0.34 * sin(2.6 * (gx * 0.7 + gy * 0.8) + 0.4) + 0.16 * sin(7 * (gx - gy * 0.6)) + 0.03 * noise(u, v, 90, 90, 4))), { rnd, grain: 3, over: 2 });
};
/** Beaten with a round hammer: shallow bowls, `n` by `n`, that meet in soft edges. */
const hammered = (metal, n, seed) => (rnd) => {
  const r = ramp(METALS[metal]), deep = (S / n) * 0.42;
  return surface((u, v) => {
    const { d1, d2 } = cells(u, v, n, seed, 0.66);
    return deep * (d1 * d1 - Math.log(1 + exp(-16 * (d2 * d2 - d1 * d1))) / 16) + 1.6 * layered(u, v, 11, 11, 3, seed + 4);
  }, (u, v, light, out, h, [gx, gy]) => {
    const lean = gx * 0.62 + gy * 0.78; // a bowl is dark on the side of the light, bright on the other
    put(out, r.at(0.56 + 0.95 * lean + 0.06 * noise(u, v, 2, 2, seed + 8) + 0.03 * noise(u, v, 200, 200, seed + 9)), 1, 0.55 * smooth(0.3, 0.5, lean));
  }, { rnd, grain: 3, over: 2 });
};
/** How high a round head stands at a distance from its middle. */
const dome = (d, radius, high) => (d < radius ? high * sqrt(1 - (d / radius) ** 2) : 0);
const METAL = [
  ["Brushed steel", "steel brushed silver stainless", brushed(["#6f747a", "#9da2a8", "#c5c9cd", "#eceef0"], 3)],
  ["Brushed gold", "gold brushed luxury", brushed(["#8a611c", "#bd8f3a", "#dcb867", "#f7e4ae"], 13)],
  ["Gold foil", "gold foil crumpled luxury", foil("Gold", 21)],
  ["Brushed copper", "copper brushed orange", brushed(["#7a3a1f", "#b0623c", "#d58d63", "#f4c9a8"], 23)],
  ["Hammered copper", "copper hammered beaten", hammered("Copper", 15, 31)],
  ["Diamond plate", "steel diamond plate tread floor industrial", (rnd) => {
    const r = ramp(METALS.Steel), n = 14, c = S / n;
    return surface((u, v) => {
      let h = 0.5 * noise(u, v, 160, 160, 3);
      for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { // a bar lies over the corners of its cell a little
        const [ci, cj] = [floor(u * n - 0.5) + i, floor(v * n - 0.5) + j], [x, y] = [(u * n - ci - 0.5) * c, (v * n - cj - 0.5) * c];
        const turn = (ci + cj) & 1 ? 1 : -1, [a, b] = [(x + turn * y) * 0.7071, (x - turn * y) * 0.7071];
        h += 9 * smooth(0, 0.8, 1 - (a / 44) ** 2 - abs(b) / 15);
      }
      return h;
    }, (u, v, light, out, h, [gx, gy]) => put(out, r.at(0.5 - 0.42 * (gx * 0.94 + gy * 0.34) + 0.07 * layered(u, v, 3, 3, 4, 8) + 0.05 * noise(u, v, 20, 500, 9) + 0.2 * smooth(3, 8, h))), { rnd, grain: 4, over: 2 });
  }],
  ["Rose gold", "rose gold brushed pink luxury", brushed(["#a8695c", "#cf9385", "#e6b8ab", "#fae2d9"], 33)],
  ["Hammered brass", "brass hammered beaten yellow", hammered("Brass", 22, 41)],
  ["Silver foil", "silver foil crumpled aluminium", foil("Silver", 52)],
  ["Gunmetal", "gunmetal dark brushed black", brushed(["#1b1e22", "#31363c", "#4a5058", "#767e87"], 43)],
  ["Perforated steel", "steel perforated holes grille speaker", (rnd) => {
    const base = ramp(METALS.Steel), [w, h] = [60, 50];
    return pixels((u, v, out) => {
      const [x, y] = [u * S, v * S], j = floor(y / h), shift = j & 1 ? w / 2 : 0, dx = mod(x - shift, w) - w / 2, dy = y - (j + 0.5) * h, d = hypot(dx, dy), lean = (dx * 0.6 + dy * 0.8) / max(d, 1);
      const plate = base.at(0.66 + 0.1 * noise(u, v, 2, 2, 5) + 0.09 * noise(u, v, 4, 500, 6) + 0.05 * noise(u, v, 20, 600, 7) + 0.3 * lean * smooth(22, 18.5, d)), t = smooth(18.6, 17.4, d);
      for (let c = 0; c < 3; c++) out[c] = mix(plate[c], [24, 26, 29][c] + 26 * smooth(0.2, 1, lean) * smooth(11, 17, d), t);
    }, { rnd, grain: 3, over: 2 });
  }],
  ["Hammered silver", "silver hammered beaten", hammered("Silver", 18, 61)],
  ["Engine turned steel", "steel engine turned swirl circles machined", (rnd) => {
    const r = ramp(METALS.Steel), n = 12;
    return pixels((u, v, out) => {
      const [x, y] = [u * n, v * n], [xi, yi] = [floor(x), floor(y)];
      for (let j = 1; j >= -1; j--) for (let i = 1; i >= -1; i--) { // each spot lies over the one before it and the row above
        const [dx, dy] = [x - xi - i - 0.5, y - yi - j - 0.5], d = hypot(dx, dy);
        if (d > 0.74) continue;
        const a = atan2(dy, dx), id = hash(mod(xi + i, n), mod(yi + j, n), 4);
        put(out, r.at(0.52 + 0.27 * cos(2 * (a - 0.9 - 0.4 * id)) + 0.1 * sin(d * 95 + id * 6) + 0.07 * sin(d * 210) + 0.05 * (id - 0.5)), 1 - 0.35 * smooth(0.69, 0.74, d));
        return;
      }
    }, { rnd, grain: 4, over: 2 });
  }],
  ["Liquid chrome", "chrome liquid mirror wavy silver", (rnd) => {
    const r = ramp(["#15181d", "#4a515c", "#8f97a3", "#c4cad2", "#eef1f4", "#ffffff"]);
    return pixels((u, v, out) => {
      const [a, b] = [u + 0.09 * noise(u, v, 2, 2, 3), v + 0.09 * noise(u, v, 2, 2, 4)], f = 2 * a + 3 * b + 0.75 * noise(a, b, 2, 3, 5) + 0.3 * noise(a, b, 5, 4, 6);
      put(out, r.at(0.55 + 0.36 * sin(2 * PI * f) + 0.16 * sin(4 * PI * f + 1.1) + 0.06 * sin(10 * PI * f)));
    }, { rnd, grain: 2, over: 2 });
  }],
  ["Galvanised zinc", "zinc galvanised crystals sheet", (rnd) => {
    const r = ramp(["#7c848b", "#a2a9af", "#c2c8cc", "#dfe3e6"]);
    return pixels((u, v, out) => {
      const [a, b] = [u + 0.012 * noise(u, v, 14, 14, 3), v + 0.012 * noise(u, v, 14, 14, 4)], { d1, d2, id } = cells(a, b, 15, 7, 1), dir = hash(id, 2, 6) * PI, [ku, kv] = [Math.round(cos(dir) * 80), Math.round(sin(dir) * 80)];
      const streak = sin(2 * PI * (ku * u + kv * v) + 5 * noise(u, v, 30, 30, 8)); // the crystal's own frost lines
      put(out, r.at(0.5 + 0.55 * (hash(id, 1, 5) - 0.5) + 0.07 * streak + 0.14 * layered(u, v, 24, 24, 3, 9) - 0.1 * smooth(0.06, 0, d2 - d1)));
    }, { rnd, grain: 4, over: 2 });
  }],
  ["Rusted iron", "iron rust rusty orange old", (rnd) => {
    const rust = ramp(["#3a1a0e", "#6b3014", "#9c4a1c", "#c26a2b", "#dd9450"]), iron = ramp(METALS.Iron);
    const where = (u, v) => smooth(-0.3, 0.02, layered(u, v, 3, 3, 6, 11));
    return surface((u, v) => where(u, v) * (5 + 9 * layered(u, v, 24, 24, 4, 13)), (u, v, light, out) => {
      const t = where(u, v), a = rust.at(0.5 + 0.55 * layered(u, v, 6, 6, 6, 15) + 0.18 * noise(u, v, 110, 110, 16)), b = iron.at(0.36 + 0.25 * layered(u, v, 5, 5, 5, 17));
      for (let c = 0; c < 3; c++) out[c] = mix(b[c], a[c], t) * (0.35 + 0.65 * light);
    }, { rnd, grain: 7 });
  }],
  ["Corrugated iron", "iron corrugated sheet roof ridges", (rnd) => {
    const r = ramp(METALS.Steel);
    return pixels((u, v, out) => {
      const a = 2 * PI * 16 * u, run = smooth(0.12, 0.5, layered(u, v, 60, 2, 3, 5) + 0.25 * noise(u, v, 3, 2, 6)); // rust that ran down
      put(out, r.at(0.56 - 0.3 * sin(a) + 0.1 * cos(2 * a) + 0.1 * layered(u, v, 6, 3, 4, 7) + 0.04 * noise(u, v, 300, 20, 8)));
      for (let c = 0; c < 3; c++) out[c] = mix(out[c], [150, 84, 42][c] * (0.95 - 0.3 * sin(a)), 0.5 * run);
    }, { rnd, grain: 4, over: 2 });
  }],
  ["Copper patina", "copper patina verdigris teal old", (rnd) => {
    const green = ramp(["#1f5750", "#3b857a", "#6bb3a4", "#a9d8ca"]), copper = ramp(["#3b1a10", "#6e3520", "#a35a37", "#cf8a61"]);
    const where = (u, v) => smooth(-0.22, 0.1, layered(u, v, 4, 3, 6, 21) + 0.18 * noise(u, v, 40, 9, 22));
    return surface((u, v) => 3.5 * where(u, v) + 2.5 * layered(u, v, 40, 40, 3, 23), (u, v, light, out) => {
      const t = where(u, v), a = green.at(0.55 + 0.6 * layered(u, v, 7, 5, 6, 25)), b = copper.at(0.5 + 0.5 * layered(u, v, 5, 5, 5, 27));
      for (let c = 0; c < 3; c++) out[c] = mix(b[c], a[c], t) * (0.45 + 0.55 * light);
    }, { rnd, grain: 6 });
  }],
  ["Riveted panels", "steel panels rivets industrial aircraft", (rnd) => {
    const r = ramp(METALS.Iron), n = 3, c = S / n;
    return surface((u, v) => {
      const [x, y] = [mod(u * S, c), mod(v * S, c)], [ex, ey] = [min(x, c - x), min(y, c - y)];
      const rivet = (e, along) => hypot(e - 26, mod(along, 50) - 25); // a row along each side, 50 px apart
      const d = min(ex < 52 ? rivet(ex, y) : 99, ey < 52 ? rivet(ey, x) : 99);
      return 5 * smooth(1, 6, min(ex, ey)) + dome(d, 11, 7);
    }, (u, v, light, out, h, [gx, gy]) => {
      const id = hash(floor(u * n), floor(v * n), 3);
      put(out, r.at(0.56 + 0.16 * (id - 0.5) - 0.3 * (gx * 0.6 + gy * 0.8) + 0.16 * layered(u, v, 4, 4, 5, 5) + 0.07 * noise(u, v, 8, 500, 6)), h < 3 ? 0.5 : 1);
    }, { rnd, grain: 4, over: 2 });
  }],
  ["Heat tinted titanium", "titanium heat tinted rainbow blue purple", (rnd) => {
    const r = ramp(["#c9a04a", "#b5623f", "#8d3f78", "#4a3f9d", "#2c6cb8", "#57a9c4", "#b7c6a0", "#d8b45c", "#c9a04a"]);
    return pixels((u, v, out) => {
      const t = mod(u + v + 0.22 * noise(u, v, 2, 2, 3) + 0.06 * noise(u, v, 5, 5, 4), 1), line = 0.5 * noise(u, v, 4, 600, 5) + 0.5 * noise(u, v, 16, 500, 6);
      put(out, r.at(t), 1 + 0.17 * line, 0.08 + 0.1 * noise(u, v, 3, 3, 7));
    }, { rnd, grain: 4 });
  }],
];

/* ---------- the pack, in the order the lists show it ---------- */
const two = (n) => String(n).padStart(2, "0");
const pack = [["metal", "Metal", METAL, 4100], ["wood", "Wood", WOOD, 5100], ["material", "Materials", MATERIAL, 6100], ["pattern", "Patterns", PATTERN, 7100]].flatMap(([slug, set, list, seed]) =>
  list.map(([name, tags, draw], i) => ({ slug: `bg-${slug}-${two(i + 1)}`, category: `Backgrounds: ${set}`, name, tags: ["background", "texture", slug, ...tags.split(" ")], render: () => draw(rng(seed + i)) })),
);

/** One picture as a file. Most are drawn bigger where edges are hard, then made smaller: smooth edges. */
const raw = async (it) => {
  const { data } = await (await it.render()).resize(S, S, { kernel: "lanczos3" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  // It repeats, so it may begin anywhere: where the lines next to each other are most alike, away from hard edges.
  const calmest = (at) => {
    const step = Array.from({ length: S }, (_, i) => {
      let sum = 0;
      for (let k = 0; k < S; k++) for (let c = 0; c < 3; c++) sum += abs(data[at(i, k) + c] - data[at((i + S - 1) % S, k) + c]);
      return sum;
    });
    const around = step.map((v, i) => { let most = v; for (let n = -8; n <= 8; n++) most = max(most, step[(i + n + S) % S]); return most + v; });
    return around.indexOf(min(...around));
  };
  const [left, top] = [calmest((i, k) => (k * S + i) * 3), calmest((i, k) => (i * S + k) * 3)], out = Buffer.alloc(data.length);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) data.copy(out, (y * S + x) * 3, (((y + top) % S) * S + ((x + left) % S)) * 3, (((y + top) % S) * S + ((x + left) % S)) * 3 + 3);
  return sharp(out, { raw: { width: S, height: S, channels: 3 } });
};
const file = async (it) => (await raw(it)).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
const cell = 300;
const thumb = async (it, crop) => (crop ? (await raw(it)).extract({ left: 300, top: 300, width: cell, height: cell }) : (await raw(it)).resize(cell, cell)).png().toBuffer();

if (!isMainThread) {
  for (const i of workerData.items) parentPort.postMessage({ i, bytes: await (workerData.sheet ? thumb(pack[i], workerData.crop) : file(pack[i])) });
} else {
  const at = process.argv.indexOf("--sheet"), sheet = at > 0, crop = process.argv.includes("crop");
  const [from, to] = (/^\d+-\d+$/.test(process.argv[at + 2] ?? "") && sheet ? process.argv[at + 2] : `1-${pack.length}`).split("-").map(Number);
  const wanted = pack.map((_, i) => i).slice(from - 1, to), done = new Map();
  await Promise.all(Array.from({ length: WORKERS }, (_, w) => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { items: wanted.filter((_, k) => k % WORKERS === w), sheet, crop } });
    worker.on("message", ({ i, bytes }) => done.set(i, Buffer.from(bytes)));
    worker.on("error", reject);
    worker.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`worker ${w} stopped with ${code}`))));
  })));

  if (sheet) {
    const cols = 6, tiles = wanted.map((i, k) => ({ input: done.get(i), left: (k % cols) * (cell + 8), top: floor(k / cols) * (cell + 8) }));
    await sharp({ create: { width: cols * (cell + 8), height: Math.ceil(wanted.length / cols) * (cell + 8), channels: 3, background: "#fff" } }).composite(tiles).png().toFile(process.argv[at + 1]);
    console.log("sheet written");
  } else {
    mkdirSync(OUT, { recursive: true });
    mkdirSync(MIG, { recursive: true });
    const q = (v) => `'${String(v).replaceAll("'", "''")}'`;
    const rows = [], meta = [];
    let total = 0;
    pack.forEach((it, i) => {
      const bytes = done.get(i), name = `${it.slug}.jpg`, tags = [...new Set(it.tags)].slice(0, 12);
      writeFileSync(path.join(OUT, name), bytes);
      total += bytes.length;
      meta.push({ file: name, name: it.name, tags, category: it.category });
      // The lists show the newest first: a second between two pictures keeps them in this order.
      rows.push(`  (${q("seed-" + it.slug)}, ${q(it.name)}, ARRAY[${tags.map(q).join(", ")}]::TEXT[], ${q(it.category)}, ${q(`artworks/seed-${name}`)}, 'image/jpeg', ${S}, ${S}, ${bytes.length}, CURRENT_TIMESTAMP - INTERVAL '${i} seconds', CURRENT_TIMESTAMP)`);
    });
    writeFileSync(path.join(OUT, "textures.json"), JSON.stringify(meta, null, 2) + "\n");
    writeFileSync(
      path.join(MIG, "migration.sql"),
      `-- ${METAL.length} metals, ${WOOD.length} woods, ${MATERIAL.length} materials and ${PATTERN.length} patterns for box backgrounds (generated by scripts/artworks/generate-textures.mjs).\n` +
        `-- Files: assets/artworks/<name>, served by apps/web/src/server/storage.ts for keys artworks/seed-<name>.\n` +
        `INSERT INTO "artwork_item" ("id", "name", "tags", "category", "storageKey", "mime", "widthPx", "heightPx", "sizeBytes", "createdAt", "updatedAt") VALUES\n` +
        rows.join(",\n") +
        `\nON CONFLICT ("storageKey") DO NOTHING;\n`,
    );
    console.log(`${pack.length} files, ${(total / 1e6).toFixed(1)} MB`);
  }
}
