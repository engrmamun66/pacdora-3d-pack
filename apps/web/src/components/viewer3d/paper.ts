import * as THREE from "three";
import { ORIGINAL, type PaperPattern, type PaperTexture } from "@/lib/paper-patterns";
import { blankTile, drawnTexture, isDrawn, random, TILE_MM, TILE_PX_PER_MM, wrapped } from "./paper-textures";

/**
 * Puts a paper pattern (`lib/paper-patterns.ts`, docs/paper-patterns.md) on a sheet: `paintPaper` its colour, `paperRelief` what
 * the light feels. The "old-" textures are drawn here and are the look from before there were patterns: leave them as they are.
 */

const GRAIN_PX = 1024;
const grainTiles = new Map<string, HTMLCanvasElement>();

/** What the fibres add to the board colour (see-through tile, 128 mm wide): brown pulp with dark specks, or the faint grey of white card. */
function grainTile(kraft: boolean): HTMLCanvasElement {
  const key = kraft ? "kraft" : "white";
  const known = grainTiles.get(key);
  if (known) return known;
  const [canvas, c] = blankTile(GRAIN_PX);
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

const colourTile = (id: PaperTexture): HTMLCanvasElement => (isDrawn(id) ? drawnTexture(id).colour : grainTile(id === "old-fibres"));

/** Brown fibres stand out much more on a light colour than on kraft: how much of them is left on this board colour, 1 on brown and dark ones down to 0.4 on white. */
function onLight(color: string): number {
  const n = /^#[0-9a-f]{6}$/i.test(color) ? parseInt(color.slice(1), 16) : 0;
  const light = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return 1 - 0.6 * Math.min(1, Math.max(0, (light - 0.72) / 0.23));
}
const BROWN: ReadonlySet<PaperTexture> = new Set<PaperTexture>(["natural", "smooth", "ribbed", "recycled", "kraft-linen"]);

/** One wave of the core from its top to the next top, lit from the left: where it is darker or lighter, and how much. */
const UNDER_LINER = [[0, "255,236,196,0.1"], [0.25, "66,40,14,0.2"], [0.5, "66,40,14,0.1"], [0.75, "255,236,196,0.26"], [1, "255,236,196,0.1"]] as const;
/** The same for waves that lie open: a round rib, and a narrow valley that hardly gets light. */
const OPEN_WAVE = [[0, "255,236,196,0.24"], [0.16, "255,236,196,0.04"], [0.3, "66,40,14,0.22"], [0.44, "52,30,10,0.5"], [0.52, "52,30,10,0.56"], [0.6, "66,40,14,0.3"], [0.72, "255,236,196,0.06"], [0.88, "255,236,196,0.36"], [1, "255,236,196,0.24"]] as const;

/** Paint a pattern over a sheet that is filled with the board colour `color`, at its real size. `thickness` (mm) sets the distance of the core's waves. */
export function paintPaper(c: CanvasRenderingContext2D, w: number, h: number, paper: PaperPattern, pxPerMm: number, color: string, thickness: number): void {
  if (!paper.colour) return;
  const pattern = c.createPattern(colourTile(paper.colour), "repeat");
  if (!pattern) return;
  pattern.setTransform(new DOMMatrix().scale(pxPerMm / TILE_PX_PER_MM));
  c.save();
  c.globalAlpha = Math.min(1, paper.strength) * (BROWN.has(paper.colour) ? onLight(color) : 1);
  c.fillStyle = pattern;
  c.fillRect(0, 0, w, h);
  if (paper.bands) {
    // The waves of the core, lit from the left like the fibres: a dark and a light side each. They lie on the waves of the relief.
    const pitch = flutePitch(thickness) * pxPerMm;
    c.globalAlpha = Math.min(1, paper.bands) * onLight(color);
    const wave = c.createLinearGradient(0, 0, pitch, 0);
    for (const [at, ink] of paper.open ? OPEN_WAVE : UNDER_LINER) wave.addColorStop(at, `rgba(${ink})`);
    c.fillStyle = wave;
    for (let x = 0; x < w; x += pitch) {
      c.setTransform(1, 0, 0, 1, x, 0);
      c.fillRect(0, 0, pitch, h);
    }
  }
  c.restore();
}

/**
 * The paper under a design: give it to `renderArtwork` as `paintBoard`, or the board is a flat colour there. Undefined for the
 * original pattern: a design always lay on a flat colour, and that look stays until an admin picks a pattern.
 */
export const paperUnder = (paper: PaperPattern, color: string, thickness: number) => (paper.id === ORIGINAL || !paper.colour ? undefined : (c: CanvasRenderingContext2D, w: number, h: number, pxPerMm: number) => paintPaper(c, w, h, paper, pxPerMm, color, thickness));

const RELIEF_PX = 512;
/** Waves of the flute in one relief tile. */
const WAVES = 8;
const reliefs = new Map<string, THREE.CanvasTexture>();

/** The old height picture: grey is level. With `flute`, the waves of the corrugated core press through the liner. */
function oldRelief(flute: boolean): HTMLCanvasElement {
  const [canvas, c] = blankTile(RELIEF_PX);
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
  return canvas;
}

function reliefTile(id: PaperPattern["relief"]): THREE.CanvasTexture {
  const known = reliefs.get(id);
  if (known) return known;
  const tex = new THREE.CanvasTexture(isDrawn(id) ? drawnTexture(id).relief : oldRelief(id === "waves"));
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  reliefs.set(id, tex);
  return tex;
}

/** Distance (mm) between two waves of the core for a board this thick: about 6.4 for B-flute, 3.4 for E, 2.5 for F. */
export const flutePitch = (thickness: number): number => Math.max(1.6, thickness * 2.3);

/** What makes a relief another one: the pattern's texture and, for waves, the thickness that sets their distance. */
export const reliefKey = (paper: PaperPattern, thickness: number): string => (paper.relief === "waves" ? `waves ${thickness}` : paper.relief);

/** The relief at its real size over a sheet of `width` x `height` mm. The caller disposes it. */
export function paperRelief(width: number, height: number, paper: PaperPattern, thickness: number, anisotropy: number): THREE.Texture {
  const own = isDrawn(paper.relief);
  const tile = own ? TILE_MM : paper.relief === "waves" ? flutePitch(thickness) * WAVES : 48;
  const tex = reliefTile(paper.relief).clone(); // the picture is shared, only its scale is this sheet's own
  tex.repeat.set(width / tile, height / tile);
  if (own) tex.offset.y = 1 - ((height / tile) % 1); // starts at the top of the sheet, as the colour does, so the two lie on each other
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
