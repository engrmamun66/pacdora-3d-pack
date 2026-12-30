import { backgroundPlacement, backgroundTiles } from "@packaging/artwork";
import type { DielineGeometry } from "@packaging/dieline-engine";
import { type BoxBackground, backgroundRepeat } from "@packaging/schema";
import { assetUrl } from "./fabric-map";

const cache = new Map<string, Promise<HTMLImageElement>>();

/** Load (and cache) an uploaded image for drawing on a canvas. */
export function loadBackgroundImage(assetId: string): Promise<HTMLImageElement> {
  let p = cache.get(assetId);
  if (!p) {
    p = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => {
        cache.delete(assetId); // allow a retry
        reject(new Error("The background image could not be loaded."));
      };
      img.src = assetUrl(assetId);
    });
    cache.set(assetId, p);
  }
  return p;
}

/** The print area and every copy of the picture that touches it (one, unless the background repeats). */
function pictures(geo: DielineGeometry, bg: BoxBackground, img: HTMLImageElement) {
  const p = backgroundPlacement(geo, bg, img.naturalWidth, img.naturalHeight);
  // With repeat on, the picture is drawn once for every copy that touches the print area (a single one if there are too many).
  return p && { clip: p.clip, tiles: backgroundTiles(p, backgroundRepeat(bg)) ?? [p] };
}

/**
 * Lay a see-through colour over the parts of the print area that background pictures cover, so the lines on top stay clear.
 * For the dieline of the editor only: 3D views and exports show the pictures as they are.
 */
export function veilBackgrounds(ctx: CanvasRenderingContext2D, geo: DielineGeometry, list: { bg: BoxBackground; img: HTMLImageElement }[], color: string, strength: number) {
  const area = new Path2D();
  for (const { bg, img } of list) {
    const p = pictures(geo, bg, img);
    if (!p) continue;
    for (const t of p.tiles) {
      const x0 = Math.max(p.clip.minX, t.cx - t.width / 2);
      const y0 = Math.max(p.clip.minY, t.cy - t.height / 2);
      const x1 = Math.min(p.clip.minX + p.clip.width, t.cx + t.width / 2);
      const y1 = Math.min(p.clip.minY + p.clip.height, t.cy + t.height / 2);
      if (x1 > x0 && y1 > y0) area.rect(x0, y0, x1 - x0, y1 - y0);
    }
  }
  ctx.save();
  ctx.globalAlpha *= strength;
  ctx.fillStyle = color;
  ctx.fill(area, "nonzero");
  ctx.restore();
}

/**
 * Draw the box background. `ctx` must already map sheet millimetres to pixels.
 * Clipped to the print area (bleed bounds), exactly as the exports do. Repeats as the background says (`repeat`).
 */
export function paintBackground(ctx: CanvasRenderingContext2D, geo: DielineGeometry, bg: BoxBackground, img: HTMLImageElement) {
  const p = pictures(geo, bg, img);
  if (!p) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(p.clip.minX, p.clip.minY, p.clip.width, p.clip.height);
  ctx.clip();
  ctx.globalAlpha *= bg.opacity;
  for (const t of p.tiles) ctx.drawImage(img, t.cx - t.width / 2, t.cy - t.height / 2, t.width, t.height);
  ctx.restore();
}
