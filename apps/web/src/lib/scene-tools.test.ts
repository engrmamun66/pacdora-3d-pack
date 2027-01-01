import { describe, expect, it } from "vitest";
import { changedShadow, DEFAULT_SCENE_TOOLS, parseSceneTools, SCENE_CORNERS, SCENE_TOOLS, sceneToolsSchema, toolsIn, USUAL_SCENE_TOOLS, type SceneToolSettings } from "./scene-tools";

const own: SceneToolSettings = {
  tools: { ...DEFAULT_SCENE_TOOLS.tools, grid: { show: false, corner: "bottom-right", on: false }, camera: { show: true, corner: "top-right", on: true } },
  shadow: { on: true, azimuthDeg: 90, elevationDeg: 51, strength: 0.4, softness: 0.2 },
};
const all = { ...USUAL_SCENE_TOOLS, client: own };

describe("tools of the 3D views", () => {
  it("reads anything unusable as the usual settings", () => {
    for (const raw of [null, undefined, {}, "x", [], { admin: 3, client: { tools: 3, shadow: null } }]) expect(parseSceneTools(raw)).toEqual(USUAL_SCENE_TOOLS);
  });

  it("reads back what was saved, for each audience its own", () => {
    expect(parseSceneTools(JSON.parse(JSON.stringify(sceneToolsSchema.parse(all))))).toEqual(all);
  });

  it("keeps the rest when one part is missing or broken", () => {
    const { theme: _later, ...older } = own.tools;
    void _later;
    const r = parseSceneTools({ client: { ...own, tools: { ...older, grid: { show: true, corner: "middle", on: true } } } });
    expect(r.client.tools.theme).toEqual(DEFAULT_SCENE_TOOLS.tools.theme);
    expect(r.client.tools.grid).toEqual(DEFAULT_SCENE_TOOLS.tools.grid);
    expect(r.client.tools.camera).toEqual(own.tools.camera);
    expect(r.client.shadow).toEqual(own.shadow);
    expect(r.user).toEqual(DEFAULT_SCENE_TOOLS);
  });

  it("does not save a missing audience or tool, an unknown corner or a shadow out of range", () => {
    const { theme: _gone, ...tools } = own.tools;
    void _gone;
    const { user: _nobody, ...two } = all;
    void _nobody;
    const bad = [two, { ...all, client: { ...own, tools } }, { ...all, client: { ...own, tools: { ...own.tools, grid: { show: true, corner: "middle", on: true } } } }, { ...all, client: { ...own, shadow: { ...own.shadow, strength: 2 } } }];
    for (const value of bad) expect(sceneToolsSchema.safeParse(value).success).toBe(false);
  });

  it("puts every shown tool in exactly one corner", () => {
    expect(toolsIn(DEFAULT_SCENE_TOOLS, "top-left")).toEqual(["grid", "keep"]);
    expect(toolsIn(DEFAULT_SCENE_TOOLS, "bottom-left")).toEqual(["camera", "shadow"]);
    expect(toolsIn(DEFAULT_SCENE_TOOLS, "bottom-right", ["theme"])).toEqual(["sizes"]);
    expect(SCENE_CORNERS.flatMap((c) => toolsIn(own, c)).sort()).toEqual(SCENE_TOOLS.filter((t) => t !== "grid").sort());
  });

  it("keeps a changed shadow inside its ranges", () => {
    const shadow = changedShadow(own.shadow, { azimuthDeg: 190, elevationDeg: 120, strength: -1 });
    expect(shadow).toEqual({ on: true, azimuthDeg: -170, elevationDeg: 88, strength: 0, softness: 0.2 });
    expect(sceneToolsSchema.safeParse({ ...all, client: { ...own, shadow } }).success).toBe(true);
  });
});
