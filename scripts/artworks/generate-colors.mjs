/**
 * Draws 114 box backgrounds (original, procedural): 40 colour gradients, 24 solid colours and 50 abstract pictures (10 kinds, 5 colour sets
 * each). Writes them to assets/artworks/, plus assets/artworks/colors.json and the migration that adds the rows to the database.
 * Seeded, so a re-run gives the same files. Run from the repo root:
 *   node scripts/artworks/generate-colors.mjs [--sheet <file.png> [from-to]]   (--sheet writes a contact sheet only, of the pictures from-to)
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
const MIG = path.resolve(here, "../../apps/web/prisma/migrations/20261231100000_seed_color_backgrounds");
/** Size of a picture, px. */
const S = 1200;
const WORKERS = 5;

/* ---------- colours: four or five of each, from dark to light where that fits ---------- */
const PALS = {
  "Peach sorbet": ["#ff7e5f", "#feb47b", "#ffd8a8", "#fff1e0"],
  "Ocean deep": ["#03045e", "#0077b6", "#00b4d8", "#90e0ef"],
  "Northern lights": ["#0b132b", "#1c7c7d", "#4be3a2", "#c2f9bb"],
  "Violet dusk": ["#2d1b69", "#7b2cbf", "#c77dff", "#ffc8dd"],
  "Rose gold": ["#8e4a49", "#d98880", "#f2c6b4", "#fbe9e1"],
  Mango: ["#ff5400", "#ff9e00", "#ffd000", "#fff3b0"],
  "Mint breeze": ["#127475", "#3dccc7", "#a8f0dc", "#f2fff9"],
  "Berry smoothie": ["#590d22", "#c9184a", "#ff758f", "#ffccd5"],
  "Midnight blue": ["#020024", "#0f2c67", "#3a6ea5", "#a9c9e8"],
  "Lemon lime": ["#3f8f29", "#a4de02", "#e5f77d", "#fdffe0"],
  "Cotton candy": ["#ff99c8", "#fcc6ff", "#a9def9", "#e4f7ff"],
  "Desert sand": ["#8c5e3c", "#cf9d6c", "#ecd2ae", "#fbf3e6"],
  Emerald: ["#04331f", "#0b7a4b", "#3cc88f", "#c9f7e0"],
  Flamingo: ["#b5179e", "#f72585", "#ff8fab", "#ffe0e9"],
  Steel: ["#1f2933", "#52606d", "#9aa5b1", "#e4e7eb"],
  Sunrise: ["#355c7d", "#c06c84", "#f67280", "#ffd3a5"],
  "Grape soda": ["#240046", "#5a189a", "#9d4edd", "#e0aaff"],
  Tropical: ["#00a896", "#5be7a9", "#fff07c", "#ff8552"],
  Lagoon: ["#023e4a", "#028090", "#00bfb2", "#b8f3e6"],
  Autumn: ["#4a1c09", "#a63c06", "#e08e45", "#f7d9a3"],
  Ice: ["#4a86b8", "#9ccbe8", "#d6eefb", "#ffffff"],
  "Lavender mist": ["#6c5ba7", "#a594d3", "#d7ccf0", "#f8f4ff"],
  Ruby: ["#2b0308", "#7d0a1e", "#d4213d", "#ff8a80"],
  Champagne: ["#a5824a", "#d9bd84", "#f1e1bd", "#fffaf0"],
  Electric: ["#3a0ca3", "#4361ee", "#4cc9f0", "#d0fbff"],
  "Coral reef": ["#ff4d6d", "#ff8e72", "#ffd6ba", "#9be3de"],
  "Sage garden": ["#45594b", "#7f9c82", "#bfd0b8", "#f1f5ec"],
  "Neon night": ["#10002b", "#ff006e", "#8338ec", "#3a86ff"],
  Blueberry: ["#1b1b4b", "#4a4ea8", "#8f94e6", "#dfe1ff"],
  Honey: ["#7a4100", "#d98200", "#ffc145", "#fff0c9"],
  Orchid: ["#5c1a72", "#b052c9", "#eaa6f0", "#fdeaff"],
  "Fresh sky": ["#2980d9", "#6dc2f5", "#c4ecff", "#fffbe6"],
  Mocha: ["#2e1c14", "#6d4634", "#b08968", "#ede0d4"],
  Watermelon: ["#d81e4a", "#ff5d73", "#ffa5ab", "#fff1ee"],
  Galaxy: ["#0b0630", "#3b1f8f", "#b5379a", "#ffb36b"],
  Pistachio: ["#5e7d32", "#a6c36f", "#dbe8ae", "#fcfbea"],
  "Slate teal": ["#122c34", "#224e5c", "#4ea5a5", "#cdeae5"],
  Apricot: ["#e2711d", "#ffb56b", "#ffe0b5", "#ffd1dc"],
  "Fuchsia blue": ["#ff2a93", "#b04cf0", "#5a78ff", "#8fe3ff"],
  Pearl: ["#c9c3d8", "#e6ddea", "#f7eef0", "#fffdf8"],
};
const SOLIDS = [
  ["White", "#ffffff"], ["Ivory", "#fbf6e9"], ["Cream", "#f3e6c8"], ["Kraft brown", "#c29a6b"], ["Chocolate", "#4b2e20"], ["Light grey", "#d9dcdf"],
  ["Charcoal", "#36393f"], ["Black", "#111111"], ["Blush pink", "#f6cfd0"], ["Hot pink", "#ec3f8c"], ["Coral", "#ff7a62"], ["Red", "#d7263d"],
  ["Burgundy", "#6d1a2d"], ["Orange", "#f6851f"], ["Mustard", "#dba520"], ["Lemon yellow", "#ffe24a"], ["Mint", "#b5e8d0"], ["Sage", "#9db49a"],
  ["Emerald", "#0f8a5f"], ["Forest green", "#1f4d33"], ["Sky blue", "#8fcdf0"], ["Royal blue", "#2456c9"], ["Navy", "#14274e"], ["Lavender", "#c9b8ec"],
];

/* ---------- numbers, noise, colour ---------- */
const { sin, cos, PI, floor, sqrt, exp, abs, min, max, pow, hypot, atan2 } = Math;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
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
/** Smooth noise, about -1..1, one wave per unit. */
function noiseOf(rnd) {
  const perm = new Uint8Array(512), gx = new Float64Array(256), gy = new Float64Array(256);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  for (let i = 0; i < 256; i++) { const a = rnd() * 2 * PI; gx[i] = cos(a); gy[i] = sin(a); }
  return (x, y) => {
    const xi = floor(x), yi = floor(y), fx = x - xi, fy = y - yi, X = xi & 255, Y = yi & 255;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = perm[perm[X] + Y], b = perm[perm[X + 1] + Y], c = perm[perm[X] + Y + 1], d = perm[perm[X + 1] + Y + 1];
    const top = (gx[a] * fx + gy[a] * fy) * (1 - u) + (gx[b] * (fx - 1) + gy[b] * fy) * u;
    const low = (gx[c] * fx + gy[c] * (fy - 1)) * (1 - u) + (gx[d] * (fx - 1) + gy[d] * (fy - 1)) * u;
    return (top * (1 - v) + low * v) * 1.5;
  };
}
const layered = (noise, octaves) => (x, y) => {
  let sum = 0, amp = 0.5, f = 1;
  for (let i = 0; i < octaves; i++) { sum += amp * noise(x * f, y * f); amp *= 0.5; f *= 2.03; }
  return sum;
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c) => `#${c.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
const toLinear = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4));
const toByte = (v) => 255 * clamp(v <= 0.0031308 ? 12.92 * v : 1.055 * pow(v, 1 / 2.4) - 0.055);
/** OKLab: colours that are mixed in it stay clean, without the grey middle of plain RGB. */
const lab = (hex) => {
  const [r, g, b] = rgb(hex).map(toLinear);
  const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const unlab = ([L, A, B]) => {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(toByte);
};
/** The colours in a row, as a table: `at(t)` with t 0..1 gives r, g, b (0..255) at `table[i..i+2]`. */
function ramp(colors) {
  const labs = colors.map(lab), N = 2048, table = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const at = (i / (N - 1)) * (labs.length - 1), k = min(labs.length - 2, floor(at));
    let f = at - k;
    f = f * 0.4 + 0.6 * f * f * (3 - 2 * f); // softer where two stretches meet
    table.set(unlab(labs[k].map((v, c) => v + (labs[k + 1][c] - v) * f)), i * 3);
  }
  const at = (t) => floor(clamp(t) * (N - 1)) * 3;
  return { table, at, hex: (t) => { const i = at(t); return hexOf([...table.slice(i, i + 3)]); } };
}

/* ---------- a picture point by point: paint(x, y, out) with x and y 0..1 ---------- */
function pixels(size, paint, rnd, grain = 1.2) {
  const data = Buffer.alloc(size * size * 3), out = [0, 0, 0];
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i += 3) {
    paint((x + 0.5) / size, (y + 0.5) / size, out);
    const g = (rnd() + rnd() - 1) * grain; // a little grain, so soft colours do not show steps
    for (let c = 0; c < 3; c++) data[i + c] = clamp(Math.round(out[c] + g), 0, 255);
  }
  return sharp(data, { raw: { width: size, height: size, channels: 3 } });
}
const tint = (out, r, t, light = 1, white = 0) => { const i = r.at(t); for (let c = 0; c < 3; c++) out[c] = r.table[i + c] * light + (255 - r.table[i + c] * light) * white; };
/** A field worked out once on a grid, read back smoothly: for noise that is looked at several times per point. */
function fieldOf(f, n = 620) {
  const lo = -0.1, span = 1.2, v = new Float32Array((n + 1) * (n + 1));
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) v[y * (n + 1) + x] = f(lo + (span * x) / n, lo + (span * y) / n);
  return (x, y) => {
    const px = clamp(((x - lo) / span) * n, 0, n - 1e-6), py = clamp(((y - lo) / span) * n, 0, n - 1e-6), i = floor(px), j = floor(py), a = px - i, b = py - j, k = j * (n + 1) + i;
    return (v[k] * (1 - a) + v[k + 1] * a) * (1 - b) + (v[k + n + 1] * (1 - a) + v[k + n + 2] * a) * b;
  };
}
const svg = (body) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">${body}</svg>`));
const ground = (c) => `<rect width="${S}" height="${S}" fill="${c}"/>`;
/** A closed soft line through points. */
const blob = (pts) => {
  const n = pts.length, at = (i) => pts[(i + n) % n];
  return `M ${n1(pts[0][0])} ${n1(pts[0][1])} ` + pts.map((p, i) => { const [a, c, d] = [at(i - 1), at(i + 1), at(i + 2)]; return `C ${n1(p[0] + (c[0] - a[0]) / 6)} ${n1(p[1] + (c[1] - a[1]) / 6)} ${n1(c[0] - (d[0] - p[0]) / 6)} ${n1(c[1] - (d[1] - p[1]) / 6)} ${n1(c[0])} ${n1(c[1])}`; }).join(" ") + " Z";
};
const roundish = (rnd, cx, cy, r, wild = 0.28, n = 9) => { const a0 = rnd() * 6; return blob(Array.from({ length: n }, (_, i) => { const a = a0 + (i / n) * 2 * PI, q = r * (1 + (rnd() * 2 - 1) * wild); return [cx + q * cos(a), cy + q * sin(a)]; })); };

/* ---------- gradients ---------- */
const GRADIENTS = [
  {
    label: "Mesh gradient", tag: "mesh", colors: ["Peach sorbet", "Violet dusk", "Mint breeze", "Coral reef", "Fuchsia blue", "Cotton candy", "Electric", "Tropical", "Fresh sky", "Orchid", "Rose gold", "Pearl"],
    draw: (p, rnd, size) => {
      const noise = noiseOf(rnd), labs = p.map(lab);
      // Every colour twice, spread over the sheet in a mixed order.
      const spots = [...labs, ...labs].map((c) => [rnd(), c]).sort((a, b) => a[0] - b[0]).map(([, c]) => c).map((c, i) => ({ c, x: ((i % 3) + 0.15 + rnd() * 0.7) / 3, y: (floor(i / 3) + 0.15 + rnd() * 0.7) / 3, s: 0.15 + rnd() * 0.1 }));
      return pixels(size, (x, y, out) => {
        const X = x + 0.12 * noise(x * 1.7, y * 1.7), Y = y + 0.12 * noise(x * 1.7 + 9, y * 1.7 + 4);
        let [L, A, B, sum] = [0, 0, 0, 0];
        for (const { c, x: cx, y: cy, s } of spots) { const w = exp(-((X - cx) ** 2 + (Y - cy) ** 2) / (2 * s * s)) + 1e-5; L += w * c[0]; A += w * c[1]; B += w * c[2]; sum += w; }
        [out[0], out[1], out[2]] = unlab([L / sum, A / sum, B / sum]);
      }, rnd);
    },
  },
  {
    label: "Smooth blend", tag: "linear", colors: ["Mango", "Ocean deep", "Berry smoothie", "Sage garden", "Sunrise", "Champagne", "Blueberry", "Apricot"],
    draw: (p, rnd, size, i) => {
      const r = ramp(i % 2 ? p : [...p].reverse()), noise = noiseOf(rnd), a = [0.9, 0.35, 2.2, 1.57, 0.7, 2.6, 1.2, 0.2][i], [c, s] = [cos(a), sin(a)], reach = abs(c) + abs(s);
      return pixels(size, (x, y, out) => tint(out, r, 0.5 + ((x - 0.5) * c + (y - 0.5) * s) / reach + 0.09 * noise(x * 1.3, y * 1.3)), rnd);
    },
  },
  {
    label: "Aurora", tag: "aurora", colors: ["Northern lights", "Midnight blue", "Grape soda", "Lagoon", "Neon night", "Ruby"],
    draw: (p, rnd, size) => {
      const noise = noiseOf(rnd), r = ramp(p), base = rgb(p[0]);
      // Ribbons of light: a sharp lower edge that waves, long soft rays above it.
      const ribbons = [0.42, 0.66, 0.92].map((y, k) => ({ y: y + (rnd() - 0.5) * 0.1, lean: (rnd() - 0.5) * 0.5, at: rnd() * 40 + k * 50, power: [0.62, 0.85, 0.55][k] }));
      return pixels(size, (x, y, out) => {
        let dark = 1, tone = 0;
        for (const { y: low, lean, at, power } of ribbons) {
          const edge = low + lean * (x - 0.5) + 0.2 * noise(x * 1.5 + at, 0.5) + 0.05 * noise(x * 4 + at, 3.5), up = edge - y;
          const rays = 0.72 + 0.28 * noise(x * 9 + at, 0.5 + y * 0.6) + 0.16 * noise(x * 24 + at, 1.5 + y * 0.6);
          const light = power * rays * (up > 0 ? exp(-up / 0.24) : exp(-pow(up / 0.035, 2))) * smooth(-0.1, 0.03, up);
          dark *= 1 - clamp(light);
          tone = max(tone, light);
        }
        const light = 1 - dark, k = r.at(0.1 + 1.05 * tone), sky = 1.15 - 0.5 * y;
        for (let c = 0; c < 3; c++) out[c] = base[c] * sky * (1 - light) + r.table[k + c] * light;
      }, rnd);
    },
  },
  {
    label: "Soft glow", tag: "glow", colors: ["Flamingo", "Galaxy", "Honey", "Lavender mist", "Watermelon", "Slate teal"],
    draw: (p, rnd, size, i) => {
      const r = ramp(p), [cx, cy] = [[0.5, 1.05], [0.15, 0.1], [0.5, 0.5], [0.85, 0.2], [0.5, -0.1], [0.2, 0.95]][i], far = i === 2 ? 0.72 : 1.25, noise = noiseOf(rnd);
      return pixels(size, (x, y, out) => { const d = hypot(x - cx, y - cy) / far + 0.05 * noise(x * 1.5, y * 1.5); tint(out, r, 1 - pow(clamp(d), 0.85)); }, rnd);
    },
  },
  {
    label: "Swirl", tag: "swirl", colors: ["Emerald", "Lemon lime", "Ice", "Autumn", "Steel", "Pistachio", "Mocha", "Desert sand"],
    draw: (p, rnd, size, i) => {
      const r = ramp(p), noise = noiseOf(rnd), [cx, cy, turn] = [0.25 + rnd() * 0.5, 0.25 + rnd() * 0.5, i % 2 ? -1 : 1], a0 = rnd() * 6;
      return pixels(size, (x, y, out) => { const [dx, dy] = [x - cx, y - cy], d = hypot(dx, dy); const a = atan2(dy, dx) * turn + 5.2 * sqrt(d + 0.01) + a0; const w = smooth(0, 0.22, d); tint(out, r, 0.5 + 0.47 * w * sin(a + 1.1 * noise(x * 1.4, y * 1.4)) + (1 - w) * 0.1); }, rnd);
    },
  },
];

/* ---------- abstract pictures ---------- */
const ABSTRACTS = [
  {
    label: "Silk folds", tags: ["silk", "waves"], colors: ["Ruby", "Champagne", "Violet dusk", "Lagoon", "Rose gold"],
    draw: (p, rnd, size) => {
      const noise = noiseOf(rnd), r = ramp(p.slice(0, 4)), a = 0.4 + rnd() * 0.7, [c, s] = [cos(a), sin(a)];
      const bend = (x, y) => 5.5 * (x * c + y * s) + 2.3 * noise(x * 1.5 + 3, y * 1.5) + 0.9 * noise(x * 3.1, y * 3.1 + 7);
      return pixels(size, (x, y, out) => {
        const f = bend(x, y) * 1.9, fold = 0.5 + 0.5 * sin(f + 0.55 * sin(f)), shine = pow(max(0, sin(f + 0.75)), 26);
        tint(out, r, 0.08 + 0.72 * fold, 0.82 + 0.18 * fold, 0.34 * shine);
      }, rnd);
    },
  },
  {
    label: "Fluid ink", tags: ["fluid", "ink", "liquid"], colors: ["Galaxy", "Ocean deep", "Coral reef", "Emerald", "Fuchsia blue"],
    draw: (p, rnd, size) => {
      const f = layered(noiseOf(rnd), 3), r = ramp(p), accent = rgb(p[p.length - 1]);
      const qx = fieldOf((x, y) => f(x * 1.3, y * 1.3)), qy = fieldOf((x, y) => f(x * 1.3 + 5.2, y * 1.3 + 1.3));
      return pixels(size, (x, y, out) => {
        const [a, b] = [qx(x, y), qy(x, y)], u = f(x * 1.2 + 2.4 * a + 1.7, y * 1.2 + 2.4 * b + 9.2), v = f(x * 1.2 + 2.8 * u, y * 1.2 + 2.8 * a + 2.8);
        tint(out, r, 0.42 + 1.25 * v + 0.35 * a, 0.88 + 0.35 * u);
        const vein = smooth(0.035, 0, abs(u - 0.06)) * 0.45;
        for (let c = 0; c < 3; c++) out[c] = clamp(out[c] + (accent[c] - out[c]) * vein, 0, 255);
      }, rnd);
    },
  },
  {
    label: "Paper cut", tags: ["paper cut", "layers"], colors: ["Slate teal", "Sunrise", "Blueberry", "Sage garden", "Apricot"], over: 2,
    draw: (p, rnd, size) => {
      const noise = noiseOf(rnd), r = ramp(p), levels = 7, [ox, oy] = [rnd() * 0.6 + 0.2, rnd() * 0.6 + 0.2];
      const height = fieldOf((x, y) => clamp(0.98 - 1.05 * hypot(x - ox, y - oy) + 0.42 * noise(x * 2.3, y * 2.3)), 900);
      const level = (x, y) => floor(height(x, y) * levels - 1e-6);
      const around = Array.from({ length: 10 }, (_, i) => [-0.006 - 0.0016 * i + 0.004 * sin(i * 2.4), -0.008 - 0.0022 * i + 0.004 * cos(i * 2.4)]);
      return pixels(size, (x, y, out) => {
        const own = level(x, y);
        let shade = 0;
        for (const [dx, dy] of around) if (level(x + dx, y + dy) < own) shade += 1; // the sheet above, up and left, throws a shadow down into the hole
        tint(out, r, 1 - own / (levels - 0.4), 1 - 0.042 * shade);
      }, rnd, 2);
    },
  },
  {
    label: "Contour lines", tags: ["contour", "lines", "topographic"], colors: ["Midnight blue", "Desert sand", "Mint breeze", "Mocha", "Neon night"],
    draw: (p, rnd, size, i) => {
      const f = layered(noiseOf(rnd), 2), r = ramp(p), light = i === 1 || i === 2, back = light ? r.at(1) : r.at(0), lines = 17, e = 1 / size;
      const height = (x, y) => (f(x * 1.9, y * 1.9) + 0.5) * lines;
      return pixels(size, (x, y, out) => {
        const h = height(x, y), slope = hypot(height(x + e, y) - h, height(x, y + e) - h) + 1e-6, near = abs(h - Math.round(h)) / slope;
        const bold = Math.round(h) % 4 === 0, on = clamp((bold ? 2.6 : 1.3) * (size / S) + 0.5 - near), t = clamp(h / lines), k = r.at(light ? 0.55 * (1 - t) : 0.32 + 0.68 * t);
        const wash = 0.1 * smooth(0.2, 0.9, t), w = r.at(light ? 0.6 : 0.45);
        for (let c = 0; c < 3; c++) { const b = r.table[back + c] + (r.table[w + c] - r.table[back + c]) * wash; out[c] = b + (r.table[k + c] - b) * on * (bold ? 1 : 0.75); }
      }, rnd, 0.8);
    },
  },
  {
    label: "Flow lines", tags: ["flow", "lines", "wind"], colors: ["Electric", "Mango", "Grape soda", "Lagoon", "Berry smoothie"],
    draw: (p, rnd) => {
      const noise = noiseOf(rnd), r = ramp(p);
      let s = ground(r.hex(0));
      for (let i = 0; i < 1500; i++) {
        let [x, y] = [rnd() * 1.2 - 0.1, rnd() * 1.2 - 0.1];
        const t = clamp(0.2 + 0.8 * (0.5 + 0.6 * noise(x * 1.6 + 20, y * 1.6)) + (rnd() - 0.5) * 0.2);
        const pts = [];
        for (let k = 0; k < 34; k++) { pts.push(`${n1(x * S)} ${n1(y * S)}`); const a = 0.5 + 3.4 * noise(x * 1.25, y * 1.25); x += cos(a) * 0.011; y += sin(a) * 0.011; }
        s += `<path d="M ${pts.join(" L ")}" fill="none" stroke="${r.hex(t)}" stroke-width="${n1(1.5 + rnd() * rnd() * 12)}" stroke-linecap="round" stroke-linejoin="round" opacity="${n1(0.5 + rnd() * 0.5)}"/>`;
      }
      return svg(s);
    },
  },
  {
    label: "Bauhaus shapes", tags: ["bauhaus", "geometric", "retro"], colors: [["Classic", ["#f4ead6", "#1d3557", "#e63946", "#f4a51c", "#2a9d8f"]], ["Terracotta", ["#f7ede2", "#3d405b", "#e07a5f", "#f2cc8f", "#81b29a"]], ["Candy", ["#fff4f8", "#5b2a86", "#ff5d8f", "#ffc857", "#58c4dd"]], ["Forest", ["#f1f0e3", "#22402f", "#6a994e", "#d9a441", "#bc4749"]], ["Night", ["#141b33", "#f6f1e4", "#ff6b5e", "#ffc24b", "#3fa7d6"]]],
    draw: (p, rnd) => {
      const [bg, ...cs] = p, n = 5, q = S / n, h = q / 2;
      let s = ground(bg), last = -1;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const a = floor(rnd() * 4), [c1, c2, c3] = [cs[a], cs[(a + 1 + floor(rnd() * 3)) % 4], cs[(a + 2) % 4]];
        let k = floor(rnd() * 9);
        if (k === last) k = (k + 1) % 9;
        last = k;
        const tile = [
          `<rect width="${q}" height="${q}" fill="${c1}"/><path d="M 0 0 A ${q} ${q} 0 0 1 ${q} ${q} L 0 ${q} Z" fill="${c2}"/>`,
          `<rect width="${q}" height="${q}" fill="${c1}"/><circle cx="${h}" cy="${h}" r="${h * 0.72}" fill="${c2}"/><circle cx="${h}" cy="${h}" r="${h * 0.32}" fill="${bg}"/>`,
          `<path d="M 0 0 H ${q} A ${h} ${h} 0 0 1 0 0 Z" fill="${c1}"/><path d="M 0 ${h} H ${q} A ${h} ${h} 0 0 1 0 ${h} Z" fill="${c2}"/>`,
          `<rect width="${q}" height="${q}" fill="${c2}"/>${[0, 1, 2, 3].map((m) => `<rect x="${(m * q) / 4}" width="${q / 8}" height="${q}" fill="${c1}"/>`).join("")}`,
          `<path d="M 0 0 L ${q} 0 L 0 ${q} Z" fill="${c1}"/><path d="M ${q} ${q} L ${q} 0 L 0 ${q} Z" fill="${c2}"/>`,
          [1, 0.75, 0.5, 0.25].map((m, z) => `<path d="M 0 0 H ${q * m} A ${q * m} ${q * m} 0 0 1 0 ${q * m} Z" fill="${[c1, bg, c2, c3][z]}"/>`).join(""),
          `<rect width="${q}" height="${q}" fill="${c1}"/><path d="M ${h} 0 A ${h} ${h} 0 0 1 ${h} ${q} A ${h} ${h} 0 0 1 ${h} 0" fill="${bg}"/><path d="M ${h} 0 A ${h} ${h} 0 0 1 ${h} ${q} Z" fill="${c2}"/>`,
          `<path d="M 0 0 A ${q} ${q} 0 0 1 ${q} ${q} A ${q} ${q} 0 0 1 0 0" fill="${c1}"/>`,
          `<rect width="${q}" height="${q}" fill="${c2}"/>${[0, 1, 2].flatMap((m) => [0, 1, 2].map((o) => `<circle cx="${(q * (m + 0.5)) / 3}" cy="${(q * (o + 0.5)) / 3}" r="${q * 0.085}" fill="${bg}"/>`)).join("")}`,
        ][k];
        s += `<g transform="translate(${i * q} ${j * q}) rotate(${90 * floor(rnd() * 4)} ${h} ${h})">${tile}</g>`;
      }
      return svg(s);
    },
  },
  {
    label: "Overlapping circles", tags: ["circles", "overlap", "transparent"], colors: ["Tropical", "Orchid", "Fresh sky", "Honey", "Flamingo"],
    draw: (p, rnd) => {
      const r = ramp(p.slice(0, 3)), light = p[3] === "#ff8552" ? "#fffbe8" : p[3];
      let s = ground(light);
      for (let i = 0; i < 30; i++) {
        const [cx, cy, q, c] = [rnd() * S, rnd() * S, 70 + rnd() * rnd() * 330, i % 6 === 0 && p[3] === "#ff8552" ? p[3] : r.hex(rnd())];
        s += i % 4 === 3 ? `<circle cx="${n1(cx)}" cy="${n1(cy)}" r="${n1(q * 0.8)}" fill="none" stroke="${c}" stroke-width="${n1(10 + rnd() * 34)}" opacity="0.6"/>` : `<circle cx="${n1(cx)}" cy="${n1(cy)}" r="${n1(q)}" fill="${c}" opacity="${n1(0.3 + rnd() * 0.3)}"/>`;
      }
      return svg(s);
    },
  },
  {
    label: "Low poly", tags: ["low poly", "triangles", "crystal"], colors: ["Ice", "Autumn", "Emerald", "Fuchsia blue", "Steel"],
    draw: (p, rnd) => {
      const noise = noiseOf(rnd), r = ramp(p), n = 11, q = S / n, at = [];
      for (let j = -1; j <= n + 1; j++) for (let i = -1; i <= n + 1; i++) at.push([(i + (j % 2 ? 0.5 : 0) + (rnd() - 0.5) * 0.72) * q, (j + (rnd() - 0.5) * 0.72) * q]);
      const w = n + 3;
      let s = ground(p[1]);
      for (let j = 0; j < n + 2; j++) for (let i = 0; i < n + 2; i++) {
        const k = j * w + i, [a, b, c, d] = [at[k], at[k + 1], at[k + w], at[k + w + 1]];
        for (const t of j % 2 === 0 ? [[a, b, d], [a, d, c]] : [[a, b, c], [b, d, c]]) {
          const [x, y] = [0, 1].map((m) => (t[0][m] + t[1][m] + t[2][m]) / 3 / S), color = r.hex(0.5 + 0.55 * noise(x * 1.7, y * 1.7) + (y - 0.5) * 0.35 + (rnd() - 0.5) * 0.24);
          s += `<path d="M ${t.map((v) => `${n1(v[0])} ${n1(v[1])}`).join(" L ")} Z" fill="${color}" stroke="${color}" stroke-width="1.4" stroke-linejoin="round"/>`;
        }
      }
      return svg(s);
    },
  },
  {
    label: "Organic shapes", tags: ["organic", "boho", "shapes"], colors: [["Clay", ["#f8efe4", "#c8553d", "#e9a178", "#7a8b69", "#3a3a35"]], ["Ocean", ["#eef6f7", "#1f6f8b", "#99c9d3", "#f0b67f", "#1c2b39"]], ["Blossom", ["#fff3f1", "#d9627d", "#f7b7a3", "#7c6a9c", "#3b2a45"]], ["Olive", ["#f6f3e4", "#6b7b3a", "#c7c78a", "#d98f3d", "#2f3320"]], ["Lilac", ["#f5f1fb", "#7c5cbf", "#c6b2ec", "#f2a65a", "#2c2250"]]],
    draw: (p, rnd, _size, i) => {
      const [bg, a, b, c, ink] = p, spot = (x, y) => [x + (rnd() - 0.5) * 120, y + (rnd() - 0.5) * 120];
      let s = "";
      const places = [[130, 170], [1050, 130], [160, 1050], [1070, 1010], [600, 600]].sort(() => rnd() - 0.5);
      places.slice(0, 4).forEach(([x, y], i) => { s += `<path d="${roundish(rnd, ...spot(x, y), 210 + rnd() * 110)}" fill="${[a, b, c, b][i]}" opacity="${i === 3 ? 0.55 : 0.95}"/>`; });
      // An arch of rings, a disc, dots and loose lines on top.
      const [ax, ay] = spot(620, 760), turn = floor(rnd() * 360);
      s += `<g transform="translate(${n1(ax)} ${n1(ay)}) rotate(${turn})" fill="none" stroke-width="26">${[230, 180, 130, 80].map((q, i) => `<path d="M ${-q} 0 A ${q} ${q} 0 0 1 ${q} 0" stroke="${[a, c, ink, b][i]}"/>`).join("")}</g>`;
      const [dx, dy] = spot(640, 330);
      s += `<circle cx="${n1(dx)}" cy="${n1(dy)}" r="95" fill="${c}"/>`;
      const [px, py] = spot(300, 620);
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) s += `<circle cx="${n1(px - 100 + i * 36)}" cy="${n1(py - 100 + j * 36)}" r="6.5" fill="${ink}"/>`;
      for (let i = 0; i < 3; i++) { const [x, y] = [rnd() * 900 + 100, rnd() * 1000 + 100]; s += `<path d="M ${n1(x)} ${n1(y)} q 60 -90 120 0 t 120 0 t 120 0" fill="none" stroke="${ink}" stroke-width="7" stroke-linecap="round"/>`; }
      const [lx, ly] = spot(930, 560);
      s += `<g transform="translate(${n1(lx)} ${n1(ly)}) rotate(${n1(rnd() * 50 - 25)})" stroke="${ink}" stroke-width="6" fill="none" stroke-linecap="round"><path d="M 0 190 Q 14 40 0 -170"/>${[-1, 1].flatMap((d) => [120, 60, 0, -60, -120].map((y) => `<path d="M 4 ${y} Q ${d * 34} ${y - 58} ${d * 92} ${y - 62} Q ${d * 66} ${y - 4} 4 ${y}"/>`)).join("")}</g>`;
      // The same kinds of shapes, turned or mirrored, so no two pictures have one layout.
      return svg(`${ground(bg)}<g transform="${["", "matrix(-1 0 0 1 1200 0)", "rotate(90 600 600)", "matrix(1 0 0 -1 0 1200)", "rotate(-90 600 600)"][i]}">${s}</g>`);
    },
  },
  {
    label: "Brush strokes", tags: ["brush", "paint", "strokes"], colors: ["Peach sorbet", "Blueberry", "Watermelon", "Champagne", "Northern lights"],
    draw: (p, rnd) => {
      const r = ramp(p), light = p[p.length - 1];
      let s = "";
      for (let k = 0; k < 17; k++) {
        const y0 = -60 + (k * 1320) / 16 + (rnd() - 0.5) * 60, wide = 90 + rnd() * 110, [b1, b2, b3] = [0, 1, 2].map(() => (rnd() - 0.5) * 260), [from, to] = [rnd() * 420 - 260, S + 260 - rnd() * 420], tone = clamp((k / 16) * 0.75 + rnd() * 0.3);
        for (let i = 0; i < 46; i++) {
          const o = (i / 45 - 0.5) * wide, edge = abs(i / 45 - 0.5) * 2, x0 = from + rnd() * 70 * (0.4 + edge), x1 = to - rnd() * 130 * (0.3 + edge), w = 2 + rnd() * 5;
          s += `<path d="M ${n1(x0)} ${n1(y0 + o + b1 * 0.3)} C ${n1(x0 + 380)} ${n1(y0 + o + b2)} ${n1(x1 - 420)} ${n1(y0 + o + b3)} ${n1(x1)} ${n1(y0 + o - b1 * 0.3)}" fill="none" stroke="${r.hex(tone + (rnd() - 0.5) * 0.16)}" stroke-width="${n1(w)}" stroke-linecap="round" opacity="${n1(0.55 + rnd() * 0.45)}"/>`;
        }
      }
      return svg(`${ground(light)}<g transform="rotate(-14 600 600) translate(600 600) scale(1.22) translate(-600 -600)">${s}</g>`);
    },
  },
];

/* ---------- the pack ---------- */
const word = (name) => name.toLowerCase();
const two = (n) => String(n).padStart(2, "0");
const pack = [];
GRADIENTS.forEach((f, fi) => f.colors.forEach((name, i) => pack.push({ slug: `bg-gradients-${two(51 + pack.length)}`, ext: "jpg", category: "Backgrounds: Gradients", name: `${f.label} ${name}`, tags: ["background", "gradient", f.tag, ...word(name).split(" ")], render: (size) => f.draw(PALS[name], rng(9100 + fi * 100 + i), size, i) })));
SOLIDS.forEach(([name, hex], i) => pack.push({ slug: `bg-solid-${two(i + 1)}`, ext: "png", category: "Backgrounds: Solid Colors", name: `Solid ${name}`, tags: ["background", "solid", "plain", "color", ...word(name).split(" "), hex.slice(1)], render: (size) => sharp({ create: { width: size, height: size, channels: 3, background: hex } }) }));
let abstract = 0;
ABSTRACTS.forEach((f, fi) => f.colors.forEach((entry, i) => {
  const [name, colors] = Array.isArray(entry) ? entry : [entry, PALS[entry]];
  pack.push({ slug: `bg-abstract-${two(++abstract)}`, ext: "jpg", category: "Backgrounds: Abstract", name: `${f.label} ${name}`, tags: ["background", "abstract", ...f.tags, ...word(name).split(" ")], render: (size) => f.draw(colors, rng(9900 + fi * 100 + i), size * (f.over ?? 1), i) });
}));

/** One picture as a file, `size` px wide. */
const file = async (it, size, ext = it.ext) => {
  // Drawn bigger where edges are hard, then made smaller: smooth edges.
  const { data, info } = await (await it.render(size)).resize(size, size, { kernel: "lanczos3" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
  return ext === "png" ? img.png({ palette: true, compressionLevel: 9 }).toBuffer() : img.jpeg({ quality: 88, mozjpeg: true, chromaSubsampling: "4:4:4" }).toBuffer();
};

if (!isMainThread) {
  for (const i of workerData.items) parentPort.postMessage({ i, bytes: await file(pack[i], workerData.size, workerData.ext) });
} else {
  const sheetAt = process.argv.indexOf("--sheet");
  const [from, to] = (process.argv[sheetAt + 2] ?? `1-${pack.length}`).split("-").map(Number);
  const wanted = sheetAt > 0 ? pack.map((_, i) => i).slice(from - 1, to) : pack.map((_, i) => i);
  const cell = 240;
  const done = new Map();
  await Promise.all(Array.from({ length: WORKERS }, (_, w) => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { items: wanted.filter((_, k) => k % WORKERS === w), size: sheetAt > 0 ? cell : S, ext: sheetAt > 0 ? "png" : undefined } });
    worker.on("message", ({ i, bytes }) => done.set(i, Buffer.from(bytes)));
    worker.on("error", reject);
    worker.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`worker ${w} stopped with ${code}`))));
  })));

  if (sheetAt > 0) {
    const cols = 10;
    const tiles = wanted.map((i, k) => ({ input: done.get(i), left: (k % cols) * cell, top: floor(k / cols) * cell }));
    await sharp({ create: { width: cols * cell, height: Math.ceil(wanted.length / cols) * cell, channels: 3, background: "#fff" } }).composite(tiles).png().toFile(process.argv[sheetAt + 1]);
    console.log("sheet written");
  } else {
    mkdirSync(OUT, { recursive: true });
    mkdirSync(MIG, { recursive: true });
    const q = (v) => `'${String(v).replaceAll("'", "''")}'`;
    const rows = [], meta = [];
    let total = 0;
    pack.forEach((it, i) => {
      const bytes = done.get(i), name = `${it.slug}.${it.ext}`;
      writeFileSync(path.join(OUT, name), bytes);
      total += bytes.length;
      const tags = [...new Set(it.tags.map((t) => t.toLowerCase().trim().slice(0, 30)).filter(Boolean))].slice(0, 12);
      meta.push({ file: name, name: it.name, tags, category: it.category });
      rows.push(`  (${q("seed-" + it.slug)}, ${q(it.name)}, ARRAY[${tags.map(q).join(", ")}]::TEXT[], ${q(it.category)}, ${q(`artworks/seed-${name}`)}, ${q(it.ext === "png" ? "image/png" : "image/jpeg")}, ${S}, ${S}, ${bytes.length}, CURRENT_TIMESTAMP)`);
    });
    writeFileSync(path.join(OUT, "colors.json"), JSON.stringify(meta, null, 2) + "\n");
    writeFileSync(
      path.join(MIG, "migration.sql"),
      `-- 40 gradients, 24 solid colours and 50 abstract pictures for box backgrounds (generated by scripts/artworks/generate-colors.mjs).\n` +
        `-- Files: assets/artworks/<name>, served by apps/web/src/server/storage.ts for keys artworks/seed-<name>.\n` +
        `INSERT INTO "artwork_item" ("id", "name", "tags", "category", "storageKey", "mime", "widthPx", "heightPx", "sizeBytes", "updatedAt") VALUES\n` +
        rows.join(",\n") +
        `\nON CONFLICT ("storageKey") DO NOTHING;\n`,
    );
    console.log(`${pack.length} files, ${(total / 1e6).toFixed(1)} MB`);
  }
}
