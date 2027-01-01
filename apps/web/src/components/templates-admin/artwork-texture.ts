import { backgroundPlacement } from "@packaging/artwork";
import type { DielineGeometry } from "@packaging/dieline-engine";
import { rasterRect, type RasterRect } from "@/components/editor/artwork-raster";
import { paintBackground } from "@/components/editor/background";
import type { ArtworkFit } from "@/lib/product-images";
import { repeatCell, type RepeatCell } from "@/lib/repeat-cell";

/** What the 3D view wraps around the box: a picture of the flat sheet and where it lies on it. */
export interface BoxTexture {
  readonly canvas: HTMLCanvasElement;
  /** The inside of the box, for papers that are folded over the edge of a hard board. Absent = plain. */
  readonly inside?: HTMLCanvasElement;
  readonly rect: RasterRect;
}

/** The artwork on the flat sheet, and what is needed to move it there by hand. */
export interface FlatArtwork extends BoxTexture {
  /** Size of one picture on the sheet, mm: `ArtworkFit.x` and `.y` count in it. */
  readonly picture: { width: number; height: number };
  /** After so many of its own sizes the artwork looks the same again, or null while it lies on the sheet once. */
  readonly repeats: { x: number; y: number } | null;
}

/** A picture of the artwork library, ready to be laid over a box. */
export interface ArtworkPicture {
  /** The picture over the whole flat sheet (bleed included) on the board colour. Scale 1 = it covers the sheet once, smaller = it repeats, larger = less of it is seen. Moved, it repeats too, so no board shows where it was. */
  wrap: (geo: DielineGeometry, boardColor: string, fit: Readonly<ArtworkFit>) => FlatArtwork | null;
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

/** Fill the print area with copies of the picture, the middle one where the single picture lies, or moved from there. `s` = pixels per mm. */
function paintCopies(c: CanvasRenderingContext2D, geo: DielineGeometry, rect: RasterRect, img: HTMLImageElement, cell: RepeatCell, fit: Readonly<ArtworkFit>, s: number): void {
  const p = backgroundPlacement(geo, { fit: "cover", scale: fit.scale, dx: 0, dy: 0 }, img.naturalWidth, img.naturalHeight);
  if (!p) return;
  // One copy in whole pixels, so there is no thin line between two of them.
  const w = Math.max(1, Math.round(p.width * cell.width * s));
  const h = Math.max(1, Math.round(p.height * cell.height * s));
  let source: { from: CanvasImageSource; w: number; h: number } = { from: img, w: img.naturalWidth * cell.width, h: img.naturalHeight * cell.height };
  if (w < source.w) {
    // Made small once, and then only laid down: there can be hundreds of them.
    const [copy, t] = blank(w, h);
    t.imageSmoothingQuality = "high";
    t.drawImage(img, 0, 0, source.w, source.h, 0, 0, w, h);
    source = { from: copy, w, h };
  }
  const left = Math.round((p.cx + (fit.x - 0.5) * p.width - rect.minX) * s);
  const top = Math.round((p.cy + (fit.y - 0.5) * p.height - rect.minY) * s);
  c.save();
  c.imageSmoothingQuality = "high";
  c.beginPath();
  c.rect((p.clip.minX - rect.minX) * s, (p.clip.minY - rect.minY) * s, p.clip.width * s, p.clip.height * s);
  c.clip();
  for (let row = Math.floor(-top / h); top + row * h < c.canvas.height; row++) {
    for (let col = Math.floor(-left / w); left + col * w < c.canvas.width; col++) {
      // A picture that does not repeat by itself is mirrored in every other copy.
      const [turnX, turnY] = [cell.mirrorX && col % 2 !== 0, cell.mirrorY && row % 2 !== 0];
      c.setTransform(turnX ? -1 : 1, 0, 0, turnY ? -1 : 1, left + (turnX ? col + 1 : col) * w, top + (turnY ? row + 1 : row) * h);
      c.drawImage(source.from, 0, 0, source.w, source.h, 0, 0, w, h);
    }
  }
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
  let cell: RepeatCell | null = null; // looked for once, when it first has to repeat
  return {
    wrap: (geo, boardColor, fit) => {
      try {
        const rect = rasterRect(geo);
        const s = Math.min(6, MAX_PX / Math.max(rect.width, rect.height));
        const [canvas, c] = blank(rect.width * s, rect.height * s);
        c.fillStyle = boardColor;
        c.fillRect(0, 0, canvas.width, canvas.height);
        const copies = fit.scale < 1 || fit.x !== 0 || fit.y !== 0;
        if (copies) paintCopies(c, geo, rect, img, (cell ??= cellOf(img)), fit, s);
        else {
          c.setTransform(s, 0, 0, s, -rect.minX * s, -rect.minY * s);
          paintBackground(c, geo, { assetId: artworkId, fit: "cover", scale: fit.scale, dx: 0, dy: 0, opacity: 1 }, img);
        }
        const p = backgroundPlacement(geo, { fit: "cover", scale: fit.scale, dx: 0, dy: 0 }, img.naturalWidth, img.naturalHeight);
        if (!p) return null;
        const repeats = copies && cell ? { x: cell.width * (cell.mirrorX ? 2 : 1), y: cell.height * (cell.mirrorY ? 2 : 1) } : null;
        return { canvas, rect, picture: { width: p.width, height: p.height }, repeats };
      } catch {
        return null;
      }
    },
  };
}
