import { describe, expect, it } from "vitest";
import { backdropVars, DEFAULT_SCENE_BACKDROP, parseSceneBackdrop, sceneBackdropSchema } from "./scene-backdrop";

describe("backdrop of the 3D views", () => {
  it("is the studio grey when nothing usable is stored", () => {
    for (const raw of [null, undefined, {}, "red", { style: "gradient", top: "#fff", bottom: "#000000" }, { style: "stripes", top: "#ffffff", bottom: "#000000" }]) expect(parseSceneBackdrop(raw)).toEqual(DEFAULT_SCENE_BACKDROP);
  });

  it("gives both colours of a gradient, and one colour twice", () => {
    const two = parseSceneBackdrop({ style: "gradient", top: "#AABBCC", bottom: "#112233" });
    expect(backdropVars(two)).toEqual({ "--scene-top": "#aabbcc", "--scene-bottom": "#112233" });
    expect(backdropVars({ ...two, style: "solid" })).toEqual({ "--scene-top": "#aabbcc", "--scene-bottom": "#aabbcc" });
  });

  it("takes nothing but plain hex colours, because they end up in a style attribute", () => {
    for (const top of ["red", "#12345", "#1234567", "#ffffff;color:red", "url(x)", ""]) expect(sceneBackdropSchema.safeParse({ style: "solid", top, bottom: "#000000" }).success).toBe(false);
  });
});
