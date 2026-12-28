import * as THREE from "three";

/** Repeatable random numbers, so the paper looks the same every time. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Draw at (x, y) and again across the edges it crosses, so the tile repeats without a seam. */
function wrapped(size: number, x: number, y: number, reach: number, draw: (x: number, y: number) => void): void {
  const across = (v: number) => (v < reach ? [v, v + size] : v > size - reach ? [v, v - size] : [v]);
  for (const at of across(x)) for (const down of across(y)) draw(at, down);
}

function blank(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  return [canvas, canvas.getContext("2d")!];
}

const GRAIN_PX = 1024;
const GRAIN_PX_PER_MM = 8;
const grainTiles = new Map<string, HTMLCanvasElement>();

/** What the fibres add to the board colour (see-through tile, 128 mm wide): brown pulp with dark specks, or the faint grey of white card. */
function grainTile(kraft: boolean): HTMLCanvasElement {
  const key = kraft ? "kraft" : "white";
  const known = grainTiles.get(key);
  if (known) return known;
  const [canvas, c] = blank(GRAIN_PX);
  const rnd = random(kraft ? 0x9e3779b9 : 0x51ed270b);
  const dark = kraft ? "74,46,16" : "70,70,72";
  const light = kraft ? "255,236,200" : "255,255,255";
  // Clouds: the pulp is never spread quite evenly.
  for (let i = 0; i < 90; i++) {
    const reach = 50 + rnd() * 130;
    const tone = rnd() < 0.5 ? dark : light;
    wrapped(GRAIN_PX, rnd() * GRAIN_PX, rnd() * GRAIN_PX, reach, (x, y) => {
      const g = c.createRadialGradient(x, y, 0, x, y, reach);
      g.addColorStop(0, `rgba(${tone},0.022)`);
      g.addColorStop(1, `rgba(${tone},0)`);
      c.fillStyle = g;
      c.fillRect(x - reach, y - reach, reach * 2, reach * 2);
    });
  }
  // Fibres, 1 to 5 mm long, mostly along the direction the paper ran through the machine.
  for (let i = 0; i < 9000; i++) {
    const len = 6 + rnd() * 30;
    const turn = (rnd() - 0.5) * 1.5;
    const bend = (rnd() - 0.5) * 8;
    c.strokeStyle = `rgba(${rnd() < 0.55 ? dark : light},${(0.05 + rnd() * 0.12).toFixed(3)})`;
    c.lineWidth = 0.6 + rnd() * 0.9;
    wrapped(GRAIN_PX, rnd() * GRAIN_PX, rnd() * GRAIN_PX, len, (x, y) => {
      const ex = x + Math.cos(turn) * len;
      const ey = y + Math.sin(turn) * len;
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo((x + ex) / 2 + bend, (y + ey) / 2 - bend, ex, ey);
      c.stroke();
    });
  }
  // Specks of bark that survive in unbleached pulp.
  for (let i = 0; i < (kraft ? 420 : 40); i++) {
    c.fillStyle = `rgba(${kraft ? "52,30,10" : "120,118,112"},${(0.15 + rnd() * 0.35).toFixed(3)})`;
    c.beginPath();
    c.ellipse(rnd() * GRAIN_PX, rnd() * GRAIN_PX, 0.6 + rnd() * 2, 0.5 + rnd() * 0.8, rnd() * Math.PI, 0, Math.PI * 2);
    c.fill();
  }
  grainTiles.set(key, canvas);
  return canvas;
}

/** Lay the fibres over a board colour at their real size. `strength` 0 to 1: up to 0.3 it is white card, above that unbleached kraft. */
export function paintGrain(c: CanvasRenderingContext2D, w: number, h: number, strength: number, pxPerMm: number): void {
  const pattern = c.createPattern(grainTile(strength > 0.3), "repeat");
  if (!pattern) return;
  pattern.setTransform(new DOMMatrix().scale(pxPerMm / GRAIN_PX_PER_MM));
  c.save();
  c.globalAlpha = Math.min(1, strength);
  c.fillStyle = pattern;
  c.fillRect(0, 0, w, h);
  c.restore();
}

const RELIEF_PX = 512;
/** Waves of the flute in one relief tile. */
const WAVES = 8;
const reliefs = new Map<string, THREE.CanvasTexture>();

/** Height picture of the paper surface: grey is level. With `flute`, the waves of the corrugated core press through the liner. */
function reliefTile(flute: boolean): THREE.CanvasTexture {
  const key = flute ? "flute" : "fibre";
  const known = reliefs.get(key);
  if (known) return known;
  const [canvas, c] = blank(RELIEF_PX);
  const rnd = random(0x2545f491);
  c.fillStyle = "#808080";
  c.fillRect(0, 0, RELIEF_PX, RELIEF_PX);
  if (flute) {
    for (let x = 0; x < RELIEF_PX; x++) {
      const k = Math.round(128 + 14 * Math.cos((x / RELIEF_PX) * Math.PI * 2 * WAVES));
      c.fillStyle = `rgb(${k},${k},${k})`;
      c.fillRect(x, 0, 1, RELIEF_PX);
    }
  }
  for (let i = 0; i < 260; i++) {
    const reach = 10 + rnd() * 34;
    const tone = rnd() < 0.5 ? 0 : 255;
    wrapped(RELIEF_PX, rnd() * RELIEF_PX, rnd() * RELIEF_PX, reach, (x, y) => {
      const g = c.createRadialGradient(x, y, 0, x, y, reach);
      g.addColorStop(0, `rgba(${tone},${tone},${tone},0.1)`);
      g.addColorStop(1, `rgba(${tone},${tone},${tone},0)`);
      c.fillStyle = g;
      c.fillRect(x - reach, y - reach, reach * 2, reach * 2);
    });
  }
  for (let i = 0; i < 5200; i++) {
    const len = 5 + rnd() * 20;
    const turn = (rnd() - 0.5) * 1.8;
    const tone = rnd() < 0.5 ? 0 : 255;
    c.strokeStyle = `rgba(${tone},${tone},${tone},${(0.06 + rnd() * 0.16).toFixed(3)})`;
    c.lineWidth = 0.8 + rnd() * 1.2;
    wrapped(RELIEF_PX, rnd() * RELIEF_PX, rnd() * RELIEF_PX, len, (x, y) => {
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(turn) * len, y + Math.sin(turn) * len);
      c.stroke();
    });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  reliefs.set(key, tex);
  return tex;
}

/** Distance (mm) between two waves of the core for a board this thick: about 6.4 for B-flute, 3.4 for E, 2.5 for F. */
export const flutePitch = (thickness: number): number => Math.max(1.6, thickness * 2.3);

/** The relief at its real size over a sheet of `width` x `height` mm. The caller disposes it. */
export function paperRelief(width: number, height: number, flute: boolean, thickness: number, anisotropy: number): THREE.Texture {
  const tile = flute ? flutePitch(thickness) * WAVES : 48;
  const tex = reliefTile(flute).clone(); // the picture is shared, only its scale is this sheet's own
  tex.repeat.set(width / tile, height / tile);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** The cut edge of corrugated board: two liners with a wavy core between them and dark gaps (the picture's height is the thickness, its width two waves). */
const fluteEdges = new Map<string, THREE.CanvasTexture>();
export function fluteEdge(color: string): THREE.CanvasTexture {
  const cached = fluteEdges.get(color);
  if (cached) return cached;
  const w = 256;
  const h = 96;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d")!;
  c.fillStyle = color;
  c.fillRect(0, 0, w, h);
  c.fillStyle = "rgba(48,28,8,0.62)";
  c.fillRect(0, 0, w, h);
  c.strokeStyle = color;
  c.lineWidth = 13;
  c.beginPath();
  for (let x = -8; x <= w + 8; x++) {
    const y = h / 2 + Math.sin((x / w) * Math.PI * 4) * (h * 0.33);
    if (x === -8) c.moveTo(x, y);
    else c.lineTo(x, y);
  }
  c.stroke();
  c.fillStyle = color;
  c.fillRect(0, 0, w, 13);
  c.fillRect(0, h - 13, w, 13);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  fluteEdges.set(color, tex);
  return tex;
}
