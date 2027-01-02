/**
 * Draws 20 more "Organic shapes" box backgrounds (original, procedural, boho style) for the category `Backgrounds: Abstract`:
 * 7 compositions (arches, leaf sprigs, pebbles, hills, terrazzo, flowers, totems) in 20 colour sets. Writes them to assets/artworks/
 * (bg-abstract-51..70.jpg), the list assets/artworks/organic.json and the migration that adds the rows to the database.
 * Seeded, so a re-run gives the same files. Run from the repo root:
 *   node scripts/artworks/generate-organic.mjs [--sheet <file.png>]   (--sheet writes a contact sheet only)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, "../../apps/web/package.json"));
const sharp = require("sharp");
const OUT = path.resolve(here, "../../assets/artworks");
const MIG = path.resolve(here, "../../apps/web/prisma/migrations/20270102090000_seed_organic_backgrounds");
const S = 1200;
/** First number of the new files: bg-abstract-51 (the first 50 are in generate-colors.mjs). */
const FIRST = 51;

const { sin, cos, PI, floor, abs } = Math;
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
const svg = (body) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">${body}</svg>`));
const ground = (c) => `<rect width="${S}" height="${S}" fill="${c}"/>`;
/** A closed soft line through points. */
const blob = (pts) => {
  const n = pts.length, at = (i) => pts[(i + n) % n];
  return `M ${n1(pts[0][0])} ${n1(pts[0][1])} ` + pts.map((p, i) => { const [a, c, d] = [at(i - 1), at(i + 1), at(i + 2)]; return `C ${n1(p[0] + (c[0] - a[0]) / 6)} ${n1(p[1] + (c[1] - a[1]) / 6)} ${n1(c[0] - (d[0] - p[0]) / 6)} ${n1(c[1] - (d[1] - p[1]) / 6)} ${n1(c[0])} ${n1(c[1])}`; }).join(" ") + " Z";
};
const roundish = (rnd, cx, cy, r, wild = 0.28, n = 9) => { const a0 = rnd() * 6; return blob(Array.from({ length: n }, (_, i) => { const a = a0 + (i / n) * 2 * PI, q = r * (1 + (rnd() * 2 - 1) * wild); return [cx + q * cos(a), cy + q * sin(a)]; })); };
const disc = (x, y, r, fill, o = 1) => `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r)}" fill="${fill}"${o < 1 ? ` opacity="${o}"` : ""}/>`;
const dots = (x, y, cols, rows, gap, r, fill) => { let s = ""; for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) s += disc(x + i * gap, y + j * gap, r, fill); return s; };
const squiggle = (x, y, ink, w = 7, n = 3) => `<path d="M ${n1(x)} ${n1(y)} q 60 -90 120 0${" t 120 0".repeat(n - 1)}" fill="none" stroke="${ink}" stroke-width="${w}" stroke-linecap="round"/>`;
/** A leaf pointing up from (0,0), length `len`. */
const leaf = (len, wide, fill) => `<path d="M 0 0 Q ${n1(wide)} ${n1(-len * 0.45)} 0 ${n1(-len)} Q ${n1(-wide)} ${n1(-len * 0.45)} 0 0 Z" fill="${fill}"/>`;
/** A stem with leaves along it, lying along the y axis, length about 2 * half. */
const sprig = (half, ink, fill, rnd, pairs = 5) => {
  let s = `<path d="M 0 ${half} Q ${n1(14 + rnd() * 20)} 0 0 ${-half}" stroke="${ink}" stroke-width="6" fill="none" stroke-linecap="round"/>`;
  for (let k = 0; k < pairs; k++) {
    const y = half - (k + 0.6) * ((half * 2) / (pairs + 0.6)), len = 70 + 35 * sin((k / pairs) * PI);
    for (const d of [-1, 1]) s += `<g transform="translate(0 ${n1(y)}) rotate(${d * 58})">${leaf(len, len * 0.27, fill)}</g>`;
  }
  return s + `<g transform="translate(0 ${-half})">${leaf(80, 22, fill)}</g>`;
};

/* ---------- the seven compositions: p = [ground, a, b, c, ink] ---------- */
const spotter = (rnd) => (x, y, d = 120) => [x + (rnd() - 0.5) * d, y + (rnd() - 0.5) * d];
const LAYOUTS = [
  {
    label: "Boho arches", tags: ["arches", "rainbow", "sun"],
    draw: (p, rnd) => {
      const [bg, a, b, c, ink] = p, spot = spotter(rnd);
      let s = "";
      [[170, 190, a], [1040, 1030, b], [1030, 150, c]].forEach(([x, y, f], i) => { s += `<path d="${roundish(rnd, ...spot(x, y), 190 + rnd() * 120)}" fill="${f}" opacity="${i === 2 ? 0.6 : 0.95}"/>`; });
      const [ax, ay] = spot(600, 930, 160), rings = [330, 270, 210, 150, 90], cols = [a, c, b, ink, a];
      s += `<g transform="translate(${n1(ax)} ${n1(ay)})" fill="none" stroke-width="30">${rings.map((q, i) => `<path d="M ${-q} 0 A ${q} ${q} 0 0 1 ${q} 0" stroke="${cols[i]}"/>`).join("")}</g>`;
      const [sx, sy] = spot(330, 360);
      s += disc(sx, sy, 110, b) + disc(sx, sy, 60, bg);
      s += dots(...spot(800, 330, 40), 5, 5, 40, 7, ink) + squiggle(...spot(140, 720, 100), ink) + squiggle(...spot(800, 620, 100), ink, 7, 2);
      return s;
    },
  },
  {
    label: "Leaf sprigs", tags: ["leaves", "botanical", "plants"],
    draw: (p, rnd) => {
      const [bg, a, b, c, ink] = p, spot = spotter(rnd);
      let s = `<path d="${roundish(rnd, ...spot(600, 600, 100), 430, 0.2, 10)}" fill="${b}" opacity="0.55"/>`;
      s += disc(...spot(930, 270, 100), 120, c) + disc(...spot(260, 930, 100), 95, a, 0.9);
      [[330, 500, -24, a], [640, 640, 8, ink], [900, 760, 28, c], [520, 300, 40, ink], [170, 880, -8, c]].forEach(([x, y, r, f], i) => {
        const [px, py] = spot(x, y, 80);
        s += `<g transform="translate(${n1(px)} ${n1(py)}) rotate(${n1(r + (rnd() - 0.5) * 16)}) scale(${n1(1.05 + (i % 3) * 0.2)})">${sprig(200, ink, f, rnd, 5)}</g>`;
      });
      s += dots(...spot(900, 1010, 30), 6, 2, 34, 6.5, ink) + squiggle(...spot(140, 150, 80), ink);
      return s;
    },
  },
  {
    label: "Pebbles", anyTurn: true, tags: ["pebbles", "stones", "scatter"],
    draw: (p, rnd) => {
      const [bg, a, b, c, ink] = p, spot = spotter(rnd);
      let s = `<path d="${roundish(rnd, ...spot(600, 600, 140), 460, 0.18, 12)}" fill="${b}" opacity="0.4"/>`;
      const placed = [];
      for (let tries = 0; tries < 900 && placed.length < 22; tries++) {
        const r = 40 + rnd() * rnd() * 150, x = 90 + rnd() * 1020, y = 90 + rnd() * 1020;
        if (placed.every(([qx, qy, qr]) => Math.hypot(x - qx, y - qy) > r + qr + 18)) placed.push([x, y, r]);
      }
      placed.forEach(([x, y, r], i) => { s += `<path d="${roundish(rnd, x, y, r, 0.16, 8)}" fill="${[a, b, c, ink, a, c][i % 6]}" opacity="${i % 6 === 3 ? 0.9 : 0.96}"/>`; });
      s += squiggle(...spot(150, 620, 80), ink, 6, 2);
      return s;
    },
  },
  {
    label: "Rolling hills", tags: ["hills", "landscape", "waves"],
    draw: (p, rnd) => {
      const [bg, a, b, c, ink] = p, spot = spotter(rnd);
      let s = disc(...spot(800, 330, 120), 170, c) + disc(...spot(250, 200, 60), 55, b, 0.8);
      [[560, b], [720, a], [880, ink], [1010, c]].forEach(([y0, f], k) => {
        const amp = 90 + rnd() * 60, ph = rnd() * 6, f2 = 1.4 + rnd() * 0.9;
        let d = `M -20 1240 L -20 ${n1(y0)}`;
        for (let x = -20; x <= 1220; x += 20) d += ` L ${x} ${n1(y0 + amp * sin(ph + (x / 1200) * PI * f2) + 40 * sin(ph * 2 + (x / 1200) * PI * 4.3))}`;
        s += `<path d="${d} L 1220 1240 Z" fill="${f}"/>`;
      });
      s += squiggle(...spot(140, 140, 60), ink, 6, 2) + squiggle(...spot(520, 90, 60), ink, 6, 2) + dots(...spot(1000, 620, 30), 3, 3, 40, 7, bg);
      return s;
    },
  },
  {
    label: "Terrazzo", anyTurn: true, tags: ["terrazzo", "chips", "speckle"],
    draw: (p, rnd) => {
      const [bg, a, b, c, ink] = p, spot = spotter(rnd);
      let s = `<path d="${roundish(rnd, ...spot(360, 400, 120), 330, 0.22, 10)}" fill="${a}"/><path d="${roundish(rnd, ...spot(860, 840, 120), 300, 0.22, 10)}" fill="${c}" opacity="0.9"/>`;
      for (let i = 0; i < 90; i++) {
        const r = 9 + rnd() * rnd() * 46, x = rnd() * S, y = rnd() * S;
        s += `<path d="${roundish(rnd, x, y, r, 0.38, 6)}" fill="${[a, b, c, ink, b][floor(rnd() * 5)]}" opacity="${n1(0.75 + rnd() * 0.25)}"/>`;
      }
      return s;
    },
  },
  {
    label: "Boho flowers", tags: ["flowers", "petals", "floral"],
    draw: (p, rnd) => {
      const [bg, a, b, c, ink] = p, spot = spotter(rnd);
      let s = `<path d="${roundish(rnd, ...spot(900, 250, 100), 240, 0.25)}" fill="${b}" opacity="0.6"/><path d="${roundish(rnd, ...spot(250, 950, 100), 260, 0.25)}" fill="${c}" opacity="0.65"/>`;
      const flower = (x, y, R, petal, core, turn) => {
        let f = `<g transform="translate(${n1(x)} ${n1(y)}) rotate(${n1(turn)})">`;
        for (let k = 0; k < 8; k++) f += `<ellipse cx="0" cy="${n1(-R * 0.62)}" rx="${n1(R * 0.24)}" ry="${n1(R * 0.42)}" fill="${petal}" transform="rotate(${k * 45})" opacity="0.93"/>`;
        return f + disc(0, 0, R * 0.26, core) + "</g>";
      };
      const [x1, y1] = spot(400, 470, 90), [x2, y2] = spot(820, 760, 90), [x3, y3] = spot(250, 190, 60);
      s += `<g transform="translate(${n1(x1 + 60)} ${n1(y1 + 330)}) rotate(-6)" opacity="0.95">${sprig(220, ink, a, rnd, 4)}</g>`;
      s += flower(x1, y1, 250, a, ink, rnd() * 45) + flower(x2, y2, 190, c, ink, rnd() * 45) + flower(x3, y3, 100, b, a, rnd() * 45);
      s += disc(...spot(1010, 1040, 50), 40, ink) + dots(...spot(1000, 420, 30), 4, 4, 34, 6, ink) + squiggle(...spot(130, 620, 70), ink, 6, 2);
      return s;
    },
  },
  {
    label: "Boho totems", tags: ["totems", "pillars", "stacks"],
    draw: (p, rnd) => {
      const [bg, a, b, c, ink] = p, spot = spotter(rnd);
      let s = disc(...spot(600, 400, 160), 260, b, 0.55);
      const cols = [a, c, ink, b, a, c], count = 5, w = 150, gap = 34, x0 = (S - (count * w + (count - 1) * gap)) / 2;
      for (let i = 0; i < count; i++) {
        const h = 330 + rnd() * 430, x = x0 + i * (w + gap), yb = 1040 - rnd() * 60, r = w / 2, top = yb - h;
        s += `<path d="M ${n1(x)} ${n1(yb)} L ${n1(x)} ${n1(top + r)} A ${r} ${r} 0 0 1 ${n1(x + w)} ${n1(top + r)} L ${n1(x + w)} ${n1(yb)} Z" fill="${cols[(i + floor(rnd() * 2)) % cols.length]}"/>`;
        s += disc(x + r, top + r + 10, 24, bg, 0.9);
        if (rnd() > 0.4) s += dots(x + 30, yb - 130, 3, 3, 45, 6, bg);
      }
      s += squiggle(...spot(130, 150, 60), ink, 7, 3) + squiggle(...spot(760, 130, 60), ink, 7, 2);
      return s;
    },
  },
];

/** Twenty colour sets: ground, three fills, ink. */
const SETS = [
  ["Sand", ["#f7efe2", "#d08c60", "#e8c4a0", "#8a9a7b", "#3e3b36"]],
  ["Sage", ["#eef1e6", "#7d9473", "#c5d3b5", "#e2a07a", "#2f3a2e"]],
  ["Dusk", ["#f3eef7", "#5d4e8c", "#b5a4d9", "#f0a7a0", "#272040"]],
  ["Rust", ["#fbf1e6", "#b5482b", "#e59a6b", "#5f7a6a", "#2d2a26"]],
  ["Lagoon", ["#eaf5f4", "#1f7a80", "#8fd0cc", "#f2c078", "#16323a"]],
  ["Berry", ["#fdf0f3", "#a8325e", "#eea0b8", "#6b7fb5", "#33182a"]],
  ["Mustard", ["#fbf5de", "#d9a21b", "#f0d37a", "#3f7d6e", "#33301f"]],
  ["Denim", ["#eef2f8", "#2f5d9b", "#9fbbe0", "#f2b48a", "#1a2638"]],
  ["Peach", ["#fff3ec", "#ee8d6a", "#f8c9b0", "#8f7ab8", "#3b2a35"]],
  ["Forest", ["#eff3ea", "#2f6b4a", "#9cc3a2", "#d6a24a", "#1c2a22"]],
  ["Blush", ["#fff1f0", "#e58a8a", "#f7c9c0", "#8aa68f", "#4a2f33"]],
  ["Cocoa", ["#f5ebe1", "#6d4530", "#c79e7b", "#d97b52", "#2a1c15"]],
  ["Mint", ["#ecf8f1", "#4fb38a", "#a9e0c6", "#f0907d", "#1e3a32"]],
  ["Plum", ["#f6eef3", "#7a2f62", "#d49bbd", "#e9b44c", "#2a1526"]],
  ["Sky", ["#eef7fc", "#3a8fd0", "#a6d5f0", "#f3a36b", "#1b2f44"]],
  ["Coral", ["#fff2ee", "#ef5f4e", "#f8b4a0", "#2f8f8a", "#2e2222"]],
  ["Olive oil", ["#f5f4e1", "#8a8a2b", "#d3d38a", "#c9683f", "#2e2e17"]],
  ["Lavender", ["#f4f1fb", "#8f7bd1", "#cfc4f0", "#f5c16a", "#2b2345"]],
  ["Teal clay", ["#f7eee6", "#2b7a78", "#e4a582", "#b8d0b0", "#213a3a"]],
  ["Rosewood", ["#f8eeec", "#a04f55", "#e3aaa5", "#c9b36a", "#3a2224"]],
];

const two = (n) => String(n).padStart(2, "0");
/** Upright pictures (arches, plants, hills) are only mirrored left to right, never turned over. */
const TURNS = ["", "matrix(-1 0 0 1 1200 0)", "matrix(1 0 0 -1 0 1200)", "rotate(180 600 600)"];
const pack = SETS.map(([name, colors], i) => {
  const lay = LAYOUTS[i % LAYOUTS.length];
  return {
    slug: `bg-abstract-${two(FIRST + i)}`, ext: "jpg", category: "Backgrounds: Abstract", name: `${lay.label} ${name}`,
    tags: ["background", "abstract", "organic", "boho", "shapes", ...lay.tags, ...name.toLowerCase().split(" ")],
    render: () => svg(`${ground(colors[0])}<g transform="${(lay.anyTurn ? TURNS : TURNS.slice(0, 2))[floor(i / LAYOUTS.length) % (lay.anyTurn ? TURNS.length : 2)]}">${lay.draw(colors, rng(7700 + i * 37))}</g>`),
  };
});

const file = async (it, size) => {
  const { data, info } = await it.render().resize(size, size, { kernel: "lanczos3" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
  return size === S ? img.jpeg({ quality: 90, mozjpeg: true, chromaSubsampling: "4:4:4" }).toBuffer() : img.png().toBuffer();
};

const sheetAt = process.argv.indexOf("--sheet");
if (sheetAt > 0) {
  const cell = 300, cols = 5;
  const tiles = await Promise.all(pack.map(async (it, k) => ({ input: await file(it, cell), left: (k % cols) * cell, top: floor(k / cols) * cell })));
  await sharp({ create: { width: cols * cell, height: Math.ceil(pack.length / cols) * cell, channels: 3, background: "#fff" } }).composite(tiles).png().toFile(process.argv[sheetAt + 1]);
  console.log("sheet written");
} else {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(MIG, { recursive: true });
  const q = (v) => `'${String(v).replaceAll("'", "''")}'`;
  const rows = [], meta = [];
  let total = 0;
  for (const [i, it] of pack.entries()) {
    const bytes = await file(it, S), name = `${it.slug}.${it.ext}`;
    writeFileSync(path.join(OUT, name), bytes);
    total += bytes.length;
    const tags = [...new Set(it.tags.map((t) => t.toLowerCase().trim().slice(0, 30)).filter(Boolean))].slice(0, 12);
    meta.push({ file: name, name: it.name, tags, category: it.category });
    rows.push(`  (${q("seed-" + it.slug)}, ${q(it.name)}, ARRAY[${tags.map(q).join(", ")}]::TEXT[], ${q(it.category)}, ${q(`artworks/seed-${name}`)}, 'image/jpeg', ${S}, ${S}, ${bytes.length}, CURRENT_TIMESTAMP - INTERVAL '${i} seconds', CURRENT_TIMESTAMP)`);
  }
  writeFileSync(path.join(OUT, "organic.json"), JSON.stringify(meta, null, 2) + "\n");
  writeFileSync(
    path.join(MIG, "migration.sql"),
    `-- 20 more organic shape pictures for box backgrounds, in Backgrounds: Abstract (generated by scripts/artworks/generate-organic.mjs).\n` +
      `-- Files: assets/artworks/<name>, served by apps/web/src/server/storage.ts for keys artworks/seed-<name>.\n` +
      `INSERT INTO "artwork_item" ("id", "name", "tags", "category", "storageKey", "mime", "widthPx", "heightPx", "sizeBytes", "createdAt", "updatedAt") VALUES\n` +
      rows.join(",\n") +
      `\nON CONFLICT ("storageKey") DO NOTHING;\n`,
  );
  console.log(`${pack.length} files, ${(total / 1e6).toFixed(1)} MB`);
}
