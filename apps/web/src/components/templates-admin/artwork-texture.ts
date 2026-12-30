import { backgroundPlacement } from "@packaging/artwork";
import type { DielineGeometry } from "@packaging/dieline-engine";
import { rasterRect, type RasterRect } from "@/components/editor/artwork-raster";
import { paintBackground } from "@/components/editor/background";
import { repeatCell, type RepeatCell } from "@/lib/repeat-cell";

/** What the 3D view wraps around the box: a picture of the flat sheet and where it lies on it. */
export interface BoxTexture {
  readonly canvas: HTMLCanvasElement;
  /** The inside of the box, for papers that are folded over the edge of a hard board. Absent = plain. */
  readonly inside?: HTMLCanvasElement;
  readonly rect: RasterRect;
}

/** A picture of the artwork library, ready to be laid over a box. */
export interface ArtworkPicture {
  /** The picture over the whole flat sheet (bleed included) on the board colour. `scale` 1 = it covers the sheet once, smaller = it repeats, larger = less of it is seen. */
  wrap: (geo: DielineGeometry, boardColor: string, scale: number) => BoxTexture | null;
}

/** Longest side of the flat picture: library pictures are about 1200 px, more would only cost memory. */
const MAX_PX = 2400;
/** Longest side of the copy that is searched for its repeat: finer would only take longer. */
const SEARCH_PX = 1200;

function blank(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const c = canvas.getContext("2d");
  if (!c) throw new Error("No canvas.");
  return [canvas, c];
}

/** The part of the picture that repeats without a seam, in shares of its size. */
function cellOf(img: HTMLImageElement): RepeatCell {
  const k = Math.min(1, SEARCH_PX / Math.max(img.naturalWidth, img.naturalHeight));
  const [canvas, c] = blank(img.naturalWidth * k, img.naturalHeight * k);
  const { width, height } = canvas;
  c.fillStyle = "#fff";
  c.fillRect(0, 0, width, height);
  c.drawImage(img, 0, 0, width, height);
  const cell = repeatCell(c.getImageData(0, 0, width, height).data, width, height);
  return { ...cell, width: cell.width / width, height: cell.height / height };
}

/** Fill the print area with copies of the picture, the middle one where the single picture lies. `s` = pixels per mm. */
function paintCopies(c: CanvasRenderingContext2D, geo: DielineGeometry, rect: RasterRect, img: HTMLImageElement, cell: RepeatCell, scale: number, s: number): void {
  const p = backgroundPlacement(geo, { fit: "cover", scale, dx: 0, dy: 0 }, img.naturalWidth, img.naturalHeight);
  if (!p) return;
  // One copy in whole pixels, so there is no thin line between two of them; with a mirror the tile holds the copy and the turned one.
  const w = Math.max(1, Math.round(p.width * cell.width * s));
  const h = Math.max(1, Math.round(p.height * cell.height * s));
  const [tile, t] = blank(cell.mirrorX ? w * 2 : w, cell.mirrorY ? h * 2 : h);
  t.imageSmoothingQuality = "high";
  for (const turnX of cell.mirrorX ? [1, -1] : [1]) {
    for (const turnY of cell.mirrorY ? [1, -1] : [1]) {
      t.setTransform(turnX, 0, 0, turnY, turnX < 0 ? w * 2 : 0, turnY < 0 ? h * 2 : 0);
      t.drawImage(img, 0, 0, img.naturalWidth * cell.width, img.naturalHeight * cell.height, 0, 0, w, h);
    }
  }
  const pattern = c.createPattern(tile, "repeat");
  if (!pattern) return;
  const left = Math.round((p.cx - p.width / 2 - rect.minX) * s);
  const top = Math.round((p.cy - p.height / 2 - rect.minY) * s);
  c.save();
  c.beginPath();
  c.rect((p.clip.minX - rect.minX) * s, (p.clip.minY - rect.minY) * s, p.clip.width * s, p.clip.height * s);
  c.clip();
  c.translate(left, top);
  c.fillStyle = pattern;
  c.fillRect(-left, -top, c.canvas.width, c.canvas.height);
  c.restore();
}

/**
 * Load a picture of the artwork library to dress a box in, the way the online design page lays a box background. Browser only.
 * Import it on demand: the drawing code of the editor is large.
 */
export async function loadArtwork(artworkId: string): Promise<ArtworkPicture> {
  const img = new Image();
  img.src = `/api/artworks/${encodeURIComponent(artworkId)}/image`;
  await img.decode();
  let cell: RepeatCell | null = null; // looked for once, when a smaller size is first asked for
  return {
    wrap: (geo, boardColor, scale) => {
      try {
        const rect = rasterRect(geo);
        const s = Math.min(6, MAX_PX / Math.max(rect.width, rect.height));
        const [canvas, c] = blank(rect.width * s, rect.height * s);
        c.fillStyle = boardColor;
        c.fillRect(0, 0, canvas.width, canvas.height);
        if (scale < 1) paintCopies(c, geo, rect, img, (cell ??= cellOf(img)), scale, s);
        else {
          c.setTransform(s, 0, 0, s, -rect.minX * s, -rect.minY * s);
          paintBackground(c, geo, { assetId: artworkId, fit: "cover", scale, dx: 0, dy: 0, opacity: 1 }, img);
        }
        return { canvas, rect };
      } catch {
        return null;
      }
    },
  };
}
