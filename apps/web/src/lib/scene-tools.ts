import { z } from "zod";

/**
 * The tools drawn over every 3D view (viewer3d/scene-tools.tsx) as the admin sets them in Settings > 3D view > Shadow & tools, once for
 * each audience: which ones there are, in which corner, which are active when a view opens, and the shadow it opens with.
 */

/** Who looks at a 3D view: a super admin, a signed-in Client, or anyone else (Customers on the shared pages, visitors who are not signed in). */
export const SCENE_AUDIENCES = ["admin", "client", "user"] as const;
export type SceneAudience = (typeof SCENE_AUDIENCES)[number];

/** In this order from the corner outwards, when several share a corner. */
export const SCENE_TOOLS = ["grid", "keep", "rotate", "focus", "camera", "shadow", "sizes", "theme"] as const;
export type SceneTool = (typeof SCENE_TOOLS)[number];

export const SCENE_CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;
export type SceneCorner = (typeof SCENE_CORNERS)[number];

export interface ShadowSettings {
  on: boolean;
  /** Direction the light comes from, in degrees around the box (0 = the front, + = from the right side). */
  azimuthDeg: number;
  /** Height of the light above the floor, in degrees (90 = straight above, low = long shadow). */
  elevationDeg: number;
  /** Darkness of the shadow, 0 to 1. */
  strength: number;
  /** How soft the edge of the shadow is, 0 (crisp) to 1 (very soft). */
  softness: number;
}

export interface ToolSetting {
  show: boolean;
  corner: SceneCorner;
  /**
   * Active when a view opens, also when the tool itself is hidden: the grid is drawn, the view is kept, auto focus is on, the sizes are shown, the
   * background is dark (not light). For the sliders and the strips of camera and shadow: open, and then open until their button is pressed.
   */
  on: boolean;
}

export interface SceneToolSettings {
  tools: Record<SceneTool, ToolSetting>;
  /** The light of a view when it opens, and whether the box throws its shadow. */
  shadow: ShadowSettings;
}
export type SceneToolsByAudience = Record<SceneAudience, SceneToolSettings>;

/** The light from the front left, high, so the two walls seen from the usual corner differ clearly. */
export const DEFAULT_SHADOW: Omit<ShadowSettings, "on"> = { azimuthDeg: -26, elevationDeg: 50, strength: 0.16, softness: 0.5 };

export const DEFAULT_SCENE_TOOLS: SceneToolSettings = {
  tools: {
    grid: { show: true, corner: "top-left", on: true },
    keep: { show: true, corner: "top-left", on: false },
    rotate: { show: true, corner: "top-right", on: false },
    focus: { show: true, corner: "top-right", on: true },
    camera: { show: true, corner: "bottom-left", on: false },
    shadow: { show: true, corner: "bottom-left", on: false },
    sizes: { show: true, corner: "bottom-right", on: false },
    theme: { show: true, corner: "bottom-right", on: true },
  },
  shadow: { on: false, ...DEFAULT_SHADOW },
};

const each = <T>(make: (a: SceneAudience) => T) => Object.fromEntries(SCENE_AUDIENCES.map((a) => [a, make(a)])) as Record<SceneAudience, T>;
export const USUAL_SCENE_TOOLS: SceneToolsByAudience = each(() => DEFAULT_SCENE_TOOLS);

/** Lowest and highest height of the light. */
export const LIGHT_HEIGHT = { min: 5, max: 88 } as const;
const between = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** `now` with the changes of `patch`, each brought inside its range; an angle goes around. */
export function changedShadow(now: ShadowSettings, patch: Partial<ShadowSettings>): ShadowSettings {
  const next = { ...now, ...patch };
  return {
    on: next.on,
    azimuthDeg: ((((next.azimuthDeg + 180) % 360) + 360) % 360) - 180,
    elevationDeg: between(next.elevationDeg, LIGHT_HEIGHT.min, LIGHT_HEIGHT.max),
    strength: between(next.strength, 0, 1),
    softness: between(next.softness, 0, 1),
  };
}

const toolSchema = z.object({ show: z.boolean(), corner: z.enum(SCENE_CORNERS), on: z.boolean() });
const shadowSchema = z.object({
  on: z.boolean(),
  azimuthDeg: z.number().min(-180).max(180),
  elevationDeg: z.number().min(LIGHT_HEIGHT.min).max(LIGHT_HEIGHT.max),
  strength: z.number().min(0).max(1),
  softness: z.number().min(0).max(1),
});

/** For saving: every audience with every tool. */
export const sceneToolsSchema: z.ZodType<SceneToolsByAudience> = z.record(z.enum(SCENE_AUDIENCES), z.object({ tools: z.record(z.enum(SCENE_TOOLS), toolSchema), shadow: shadowSchema }));

const fields = (raw: unknown): Record<string, unknown> => (typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {});

/** Tolerant read of a stored value: what is missing or unusable (a tool made later) is as usual, the rest is kept. */
export function parseSceneTools(raw: unknown): SceneToolsByAudience {
  const all = fields(raw);
  return each((audience) => {
    const got = fields(all[audience]);
    const tools = fields(got.tools);
    return {
      tools: Object.fromEntries(SCENE_TOOLS.map((t) => [t, toolSchema.safeParse(tools[t]).data ?? DEFAULT_SCENE_TOOLS.tools[t]])) as SceneToolSettings["tools"],
      shadow: shadowSchema.safeParse(got.shadow).data ?? DEFAULT_SCENE_TOOLS.shadow,
    };
  });
}

/** The tools of a corner, from the corner outwards. `without`: the ones this view does not have. */
export const toolsIn = (s: SceneToolSettings, corner: SceneCorner, without: readonly SceneTool[] = []): SceneTool[] =>
  SCENE_TOOLS.filter((t) => s.tools[t].show && s.tools[t].corner === corner && !without.includes(t));
