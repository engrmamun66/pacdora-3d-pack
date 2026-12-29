import type { DielineGeometry } from "@packaging/dieline-engine";
import { rasterRect, type RasterRect } from "@/components/editor/artwork-raster";
import { paintBackground } from "@/components/editor/background";

/** What the 3D view wraps around the box: a picture of the flat sheet and where it lies on it. */
export interface BoxTexture {
  readonly canvas: HTMLCanvasElement;
  readonly rect: RasterRect;
}

/** Longest side of the flat picture: library pictures are about 1200 px, more would only cost memory. */
const MAX_PX = 2400;

/**
 * A picture of the artwork library laid over the whole flat sheet (bleed included) on the board colour, the way the online design page
 * lays a box background. Browser only. Import it on demand: the drawing code of the editor is large.
 */
export async function artworkTexture(geo: DielineGeometry, artworkId: string, boardColor: string): Promise<BoxTexture> {
  const img = new Image();
  img.src = `/api/artworks/${encodeURIComponent(artworkId)}/image`;
  await img.decode();
  const rect = rasterRect(geo);
  const s = Math.min(6, MAX_PX / Math.max(rect.width, rect.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(rect.width * s));
  canvas.height = Math.max(1, Math.round(rect.height * s));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas.");
  ctx.fillStyle = boardColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(s, 0, 0, s, -rect.minX * s, -rect.minY * s);
  paintBackground(ctx, geo, { assetId: artworkId, fit: "cover", scale: 1, dx: 0, dy: 0, opacity: 1 }, img);
  return { canvas, rect };
}
