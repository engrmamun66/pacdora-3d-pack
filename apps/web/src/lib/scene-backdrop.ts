import { z } from "zod";

/**
 * What is behind the box in every 3D view: one colour, or two that run into each other from top to bottom. There are two of them,
 * a light and a dark one; the visitor switches with the sun / moon button of the view (components/viewer3d/scene-theme.ts).
 */

const hex = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Colours must look like #1a2b3c.")
  .transform((s) => s.toLowerCase());

/** With one colour, `top` is the colour; `bottom` is kept for when the admin goes back to two. */
export const sceneBackdropSchema = z.object({ style: z.enum(["solid", "gradient"]), top: hex, bottom: hex });
export type SceneBackdrop = z.output<typeof sceneBackdropSchema>;

export const SCENE_THEMES = ["light", "dark"] as const;
export type SceneTheme = (typeof SCENE_THEMES)[number];
/** The theme the settings page opens with. What visitors start with is a setting of its own (lib/scene-tools.ts). */
export const DEFAULT_SCENE_THEME: SceneTheme = "dark";

/** The background of each theme: what is stored. */
export const sceneBackdropsSchema = z.object({ light: sceneBackdropSchema, dark: sceneBackdropSchema });
export type SceneBackdrops = z.output<typeof sceneBackdropsSchema>;

/** The grey of a photo studio, and the same studio with the lights of the room down. */
export const DEFAULT_SCENE_BACKDROPS: SceneBackdrops = {
  light: { style: "gradient", top: "#c3c3c4", bottom: "#e3e3e3" },
  dark: { style: "gradient", top: "#1f2023", bottom: "#47484d" },
};

/**
 * Tolerant read of a stored value: anything unusable means the default of that theme. A value saved before there were two
 * themes is a single background; it is the light one.
 */
export function parseSceneBackdrops(raw: unknown): SceneBackdrops {
  const single = sceneBackdropSchema.safeParse(raw);
  if (single.success) return { ...DEFAULT_SCENE_BACKDROPS, light: single.data };
  const both = z.object({ light: z.unknown(), dark: z.unknown() }).partial().safeParse(raw);
  const read = (theme: SceneTheme) => {
    const r = sceneBackdropSchema.safeParse(both.success ? both.data[theme] : null);
    return r.success ? r.data : DEFAULT_SCENE_BACKDROPS[theme];
  };
  return { light: read("light"), dark: read("dark") };
}

/** The two colours to draw, top and bottom (the same one twice for a single colour). */
export const backdropColors = (s: SceneBackdrop): [top: string, bottom: string] => [s.top, s.style === "solid" ? s.top : s.bottom];

type BackdropVar = `--scene-${SceneTheme}-${"top" | "bottom"}`;

/**
 * Both backgrounds as CSS variables. The root layout puts them on <html>, so every 3D view of the site finds them
 * (components/viewer3d/studio.ts) without each page passing them on.
 */
export function backdropVars(s: SceneBackdrops): Record<BackdropVar, string> {
  const [lightTop, lightBottom] = backdropColors(s.light);
  const [darkTop, darkBottom] = backdropColors(s.dark);
  return { "--scene-light-top": lightTop, "--scene-light-bottom": lightBottom, "--scene-dark-top": darkTop, "--scene-dark-bottom": darkBottom };
}

/** The background of a theme as CSS, for a page that puts a see-through 3D view over it. */
export function sceneBackdropCss(theme: SceneTheme): string {
  const [top, bottom] = backdropColors(DEFAULT_SCENE_BACKDROPS[theme]);
  return `linear-gradient(var(--scene-${theme}-top, ${top}), var(--scene-${theme}-bottom, ${bottom}))`;
}
