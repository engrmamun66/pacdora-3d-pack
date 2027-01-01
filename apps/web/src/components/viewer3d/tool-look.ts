/**
 * The look of the tools drawn over a 3D view. Their size comes from the `--tool*` variables in globals.css, which are smaller beside a
 * CartonView that is small itself, so the box is not covered. The tools must come after the CartonView, in the same parent.
 */

/** A 3D view narrower or lower than this (px) is small: CartonView then carries `data-small`. */
const SMALL_VIEW = { width: 340, height: 260 };
export const isSmallView = (width: number, height: number): boolean => width < SMALL_VIEW.width || height < SMALL_VIEW.height;

const colors = (on: boolean) => (on ? "bg-black text-white" : "bg-background/80 text-muted-foreground hover:text-foreground");

/** An icon button. `on` = dark. */
export const toolButton = (on = false) =>
  `grid size-(--tool) place-items-center rounded-(--tool-round) border shadow-xs backdrop-blur transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none has-focus-visible:ring-2 has-focus-visible:ring-ring ${colors(on)}`;
export const toolIcon = "size-(--tool-icon)";

/** A button in the strip a tool opens. */
export const stripButton = (on: boolean) =>
  `grid size-[calc(var(--tool)-0.25rem)] shrink-0 place-items-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${on ? "bg-black text-white" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`;

/** Where the tool `rows` places away from the edge starts: 0 = in the corner, 1 = after one tool, and so on. */
export const toolPlace = (rows: number): string => (rows === 0 ? "var(--tool-gap)" : `calc(var(--tool-gap) + ${rows} * (var(--tool) + var(--tool-gap)))`);
