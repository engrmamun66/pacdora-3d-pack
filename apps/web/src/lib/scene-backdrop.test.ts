import { describe, expect, it } from "vitest";
import { backdropVars, DEFAULT_SCENE_BACKDROPS, parseSceneBackdrops, sceneBackdropCss, sceneBackdropSchema, sceneBackdropsSchema } from "./scene-backdrop";

const light = { style: "gradient", top: "#f0f0f0", bottom: "#bfbfbf" } as const;
const dark = { style: "solid", top: "#101010", bottom: "#202020" } as const;

describe("backgrounds of the 3D views", () => {
  it("reads anything unusable as the defaults", () => {
    for (const raw of [null, undefined, {}, "red", [], { light: null, dark: 3 }, { style: "gradient", top: "#fff", bottom: "#000000" }, { style: "stripes", top: "#ffffff", bottom: "#000000" }]) expect(parseSceneBackdrops(raw)).toEqual(DEFAULT_SCENE_BACKDROPS);
  });

  it("keeps a background saved before there were two themes as the light one", () => {
    expect(parseSceneBackdrops(light)).toEqual({ light, dark: DEFAULT_SCENE_BACKDROPS.dark });
  });

  it("reads both themes, and one broken theme does not lose the other", () => {
    expect(parseSceneBackdrops({ light, dark })).toEqual({ light, dark });
    expect(parseSceneBackdrops({ light: { ...light, top: "x" }, dark })).toEqual({ light: DEFAULT_SCENE_BACKDROPS.light, dark });
    expect(parseSceneBackdrops({ light })).toEqual({ light, dark: DEFAULT_SCENE_BACKDROPS.dark });
  });

  it("gives the colours of both themes to the page, and the same one twice for a single colour", () => {
    expect(backdropVars(parseSceneBackdrops({ light: { ...light, top: "#AABBCC" }, dark }))).toEqual({ "--scene-light-top": "#aabbcc", "--scene-light-bottom": "#bfbfbf", "--scene-dark-top": "#101010", "--scene-dark-bottom": "#101010" });
    expect(sceneBackdropCss("dark")).toContain("var(--scene-dark-top,");
  });

  it("refuses what is not a plain colour code, as it goes into the page's style", () => {
    for (const top of ["red", "#12345", "#1234567", "#ffffff;color:red", "url(x)", ""]) {
      expect(sceneBackdropSchema.safeParse({ style: "solid", top, bottom: "#000000" }).success).toBe(false);
      expect(sceneBackdropsSchema.safeParse({ light, dark: { ...dark, top } }).success).toBe(false);
    }
  });
});
