import { StaticCanvas } from "fabric";
import { STYLE, outlinePathD } from "@packaging/render-svg";
import { anchorIndex } from "@packaging/artwork";
import type { DielineGeometry, WatermarkSpec } from "@packaging/dieline-engine";
import { type Artwork, backgroundsOf, facesOf } from "@packaging/schema";
import { paintFaces } from "@/lib/panel-fill";
import { loadBackgroundImage, paintBackground } from "./background";
import { ensureFont } from "./editor-controller";
import { toFabric } from "./fabric-map";
import { drawWatermark } from "@/lib/watermark-canvas";

export interface RasterRect {
  readonly minX: number;
  readonly minY: number;
  readonly width: number;
  readonly height: number;
}

/** Sheet region covered by artwork rasters: the bleed bounds (artwork may run into the bleed). */
export function rasterRect(geo: DielineGeometry): RasterRect {
  const b = geo.bleedBounds;
  return { minX: b.min.x, minY: b.min.y, width: b.max.x - b.min.x, height: b.max.y - b.min.y };
}

/**
 * Render the artwork in flat-sheet space onto a new canvas, using exactly the
 * editor's object mapping. `background` fills the whole raster (board colour);
 * `paintBoard` draws on it before anything of the design (the paper of a 3D view: `paperUnder`).
 * Hidden objects are skipped; images that fail to load are left out.
 */
export async function renderArtwork(
  geo: DielineGeometry,
  artwork: Artwork,
  opts: { pxPerMm: number; background: string; paintBoard?: ((c: CanvasRenderingContext2D, w: number, h: number, pxPerMm: number) => void) | undefined; maxPx?: number; maxArea?: number },
): Promise<{ canvas: HTMLCanvasElement; rect: RasterRect; pxPerMm: number }> {
  const rect = rasterRect(geo);
  const maxPx = opts.maxPx ?? 4096;
  // Browsers cap canvas size (Safari: about 16.7 million pixels); stay below it.
  const maxArea = opts.maxArea ?? 16_000_000;
  const s = Math.min(opts.pxPerMm, maxPx / Math.max(rect.width, rect.height), Math.sqrt(maxArea / (rect.width * rect.height)));
  const w = Math.max(1, Math.round(rect.width * s));
  const h = Math.max(1, Math.round(rect.height * s));
  const idx = anchorIndex(geo);

  const visible = artwork.objects.filter((o) => o.visible);
  await Promise.all(visible.map((o) => (o.type === "text" ? ensureFont(o.fontFamily, o.fontWeight, o.fontStyle, o.text) : null)));
  const objects = (await Promise.allSettled(visible.map((o) => toFabric(o, idx)))).flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));

  // Objects render on a transparent canvas, so the board colour and the box background can sit under them.
  const el = document.createElement("canvas");
  const sc = new StaticCanvas(el, { width: w, height: h, enableRetinaScaling: false, renderOnAddRemove: false });
  sc.setViewportTransform([s, 0, 0, s, -rect.minX * s, -rect.minY * s]);
  if (objects.length) sc.add(...objects);
  sc.renderAll();

  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const octx = out.getContext("2d")!;
  octx.fillStyle = opts.background;
  octx.fillRect(0, 0, w, h);
  opts.paintBoard?.(octx, w, h, s);
  // Face colours: single panels poured with a colour, on the board colour and under every picture.
  const faces = facesOf(artwork);
  if (Object.keys(faces).length > 0) {
    octx.save();
    octx.setTransform(s, 0, 0, s, -rect.minX * s, -rect.minY * s);
    paintFaces(octx, geo, faces);
    octx.restore();
  }
  for (const bg of backgroundsOf(artwork)) {
    // A background that cannot be loaded is left out, like an image object that fails.
    const img = await loadBackgroundImage(bg.assetId).catch(() => null);
    if (img) {
      octx.save();
      octx.setTransform(s, 0, 0, s, -rect.minX * s, -rect.minY * s);
      paintBackground(octx, geo, bg, img);
      octx.restore();
    }
  }
  octx.drawImage(sc.lowerCanvasEl, 0, 0);
  await sc.dispose();
  return { canvas: out, rect, pxPerMm: s };
}

/**
 * PNG of the flat artwork at a given resolution, optionally with the die lines
 * drawn on top. Returns the effective DPI (lower than asked if the browser
 * canvas limit was reached).
 */
export async function renderPng(
  geo: DielineGeometry,
  artwork: Artwork,
  opts: { dpi: number; background: string; dieline: boolean; watermark?: WatermarkSpec | null },
): Promise<{ blob: Blob; dpi: number; width: number; height: number }> {
  const r = await renderArtwork(geo, artwork, { pxPerMm: opts.dpi / 25.4, background: opts.background, maxPx: 16384 });
  if (opts.dieline) {
    const ctx = r.canvas.getContext("2d")!;
    const s = r.pxPerMm;
    ctx.save();
    ctx.setTransform(s, 0, 0, s, -r.rect.minX * s, -r.rect.minY * s);
    ctx.lineWidth = Math.max(1 / s, 0.25);
    ctx.strokeStyle = STYLE.crease.stroke;
    ctx.setLineDash([3, 1.5]);
    ctx.beginPath();
    for (const c of geo.creaseLines) {
      ctx.moveTo(c.a.x, c.a.y);
      ctx.lineTo(c.b.x, c.b.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = STYLE.cut.stroke;
    for (const loop of geo.cutLoops) ctx.stroke(new Path2D(outlinePathD(loop)));
    ctx.beginPath();
    for (const sl of geo.slitLines) {
      ctx.moveTo(sl.a.x, sl.a.y);
      ctx.lineTo(sl.b.x, sl.b.y);
    }
    ctx.stroke();
    ctx.restore();
  }
  if (opts.watermark) drawWatermark(r.canvas.getContext("2d")!, geo, opts.watermark, r.rect, r.pxPerMm);
  const blob = await new Promise<Blob>((res, rej) => r.canvas.toBlob((b) => (b ? res(b) : rej(new Error("PNG encoding failed."))), "image/png"));
  return { blob, dpi: Math.round(r.pxPerMm * 25.4), width: r.canvas.width, height: r.canvas.height };
}
