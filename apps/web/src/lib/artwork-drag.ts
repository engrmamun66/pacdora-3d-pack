import { ARTWORK_MOVE, type ArtworkFit } from "./product-images";

/** One axis: into the range of the sliders, over a whole repeat where there is one, so that a small pattern can be dragged on and on. */
function inRange(v: number, repeat: number | undefined): number {
  const { min, max, step } = ARTWORK_MOVE;
  let at = v;
  if (repeat && repeat > 0 && repeat <= max - min) {
    while (at > max) at -= repeat;
    while (at < min) at += repeat;
  }
  return Math.min(max, Math.max(min, Number((Math.round(at / step) * step).toFixed(4))));
}

/**
 * The artwork dragged over the flat sheet: `by` = how far in mm, `picture` = size of one picture there in mm, `repeats` = after how many of
 * its own sizes it looks the same again (null = it lies there once).
 */
export const dragArtwork = (from: Readonly<ArtworkFit>, by: { x: number; y: number }, picture: { width: number; height: number }, repeats: { x: number; y: number } | null): ArtworkFit => ({
  ...from,
  x: inRange(from.x + by.x / picture.width, repeats?.x),
  y: inRange(from.y + by.y / picture.height, repeats?.y),
});
