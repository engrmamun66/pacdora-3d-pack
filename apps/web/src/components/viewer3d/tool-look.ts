/**
 * The look of the tools drawn over a 3D view. Their size comes from the `--tool*` variables in globals.css, which shrink together
 * beside a CartonView that is small itself, so the box is not covered. The tools must come after the CartonView, in the same parent.
 */

/** From this size (px) on a 3D view has tools of the full size. */
const FULL_VIEW = { width: 460, height: 360 };

/**
 * The size of the tools for a 3D view, in percent of the full size: as much smaller as the view is, in steps that keep the buttons on
 * whole pixels (32, 28, 24, 20). CartonView carries it as `data-tools`, which globals.css reads: a new step needs a line there.
 */
export function toolPercent(width: number, height: number): 62.5 | 75 | 87.5 | 100 {
  const ratio = Math.min(width / FULL_VIEW.width, height / FULL_VIEW.height);
  return ratio >= 0.9375 ? 100 : ratio >= 0.8125 ? 87.5 : ratio >= 0.6875 ? 75 : 62.5;
}

const colors = (on: boolean) => (on ? "bg-black text-white" : "bg-background/80 text-muted-foreground hover:text-foreground");

/** An icon button. `on` = dark. */
export const toolButton = (on = false) =>
  `grid size-(--tool) place-items-center rounded-(--tool-round) border shadow-xs backdrop-blur transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none has-focus-visible:ring-2 has-focus-visible:ring-ring ${colors(on)}`;
export const toolIcon = "size-(--tool-icon)";

/** A button in the strip a tool opens. */
export const stripButton = (on: boolean) =>
  `grid size-[calc(var(--tool)*0.875)] shrink-0 place-items-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${on ? "bg-black text-white" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`;

/** Where the tool `rows` places away from the edge starts: 0 = in the corner, 1 = after one tool, and so on. */
export const toolPlace = (rows: number): string => (rows === 0 ? "var(--tool-gap)" : `calc(var(--tool-gap) + ${rows} * (var(--tool) + var(--tool-gap)))`);
