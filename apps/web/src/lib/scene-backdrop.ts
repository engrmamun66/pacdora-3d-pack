import { z } from "zod";

/** What is behind the box in every 3D view: one colour, or two that run into each other from top to bottom. */

const hex = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Colours must look like #1a2b3c.")
  .transform((s) => s.toLowerCase());

/** With one colour, `top` is the colour; `bottom` is kept for when the admin goes back to two. */
export const sceneBackdropSchema = z.object({ style: z.enum(["solid", "gradient"]), top: hex, bottom: hex });
export type SceneBackdrop = z.output<typeof sceneBackdropSchema>;

/** The grey of a photo studio. */
export const DEFAULT_SCENE_BACKDROP: SceneBackdrop = { style: "gradient", top: "#c3c3c4", bottom: "#e3e3e3" };

/** Tolerant read of a stored value: anything unusable means the default. */
export function parseSceneBackdrop(raw: unknown): SceneBackdrop {
  const r = sceneBackdropSchema.safeParse(raw);
  return r.success ? r.data : DEFAULT_SCENE_BACKDROP;
}

/** The two colours to draw, top and bottom (the same one twice for a single colour). */
export const backdropColors = (s: SceneBackdrop): [top: string, bottom: string] => [s.top, s.style === "solid" ? s.top : s.bottom];

/**
 * The backdrop as CSS variables. The root layout puts them on <html>, so every 3D view of the site finds them
 * (components/viewer3d/studio.ts) without each page passing them on.
 */
export function backdropVars(s: SceneBackdrop): Record<"--scene-top" | "--scene-bottom", string> {
  const [top, bottom] = backdropColors(s);
  return { "--scene-top": top, "--scene-bottom": bottom };
}

/** The backdrop as a CSS background, for a page that puts a see-through 3D view over it. */
export const SCENE_BACKDROP_CSS = `linear-gradient(var(--scene-top, ${DEFAULT_SCENE_BACKDROP.top}), var(--scene-bottom, ${DEFAULT_SCENE_BACKDROP.bottom}))`;
