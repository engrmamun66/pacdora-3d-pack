import { describe, expect, it } from "vitest";
import { PROJECT_DOC_VERSION, ProjectDocError, newProjectDoc, parseProjectDoc } from "../src";

const make = () =>
  newProjectDoc({
    name: "My carton",
    presetId: "straight-tuck-end-box",
    generatorId: "tuck-end-carton",
    generatorSchemaVersion: 1,
    engineVersion: "0.2.0",
    params: { width: 70, depth: 40, height: 120, variant: "straight" },
  });

describe("ProjectDoc", () => {
  it("creates a valid current-version document", () => {
    const d = make();
    expect(d.schemaVersion).toBe(PROJECT_DOC_VERSION);
    expect(d.meta.unit).toBe("mm");
    expect(d.artwork.objects).toEqual([]);
  });

  it("round-trips through JSON", () => {
    const d = make();
    expect(parseProjectDoc(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it("rejects files without a version", () => {
    expect(() => parseProjectDoc({ meta: {} })).toThrow(ProjectDocError);
  });

  it("rejects files from a newer app version", () => {
    expect(() => parseProjectDoc({ ...make(), schemaVersion: 99 })).toThrow(/newer/);
  });

  it("rejects malformed content with readable issues", () => {
    try {
      parseProjectDoc({ ...make(), threeD: { foldProgress: 2, outsideColor: "red", insideColor: "#000000" } });
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(ProjectDocError);
      expect((e as ProjectDocError).issues.join(" ")).toMatch(/foldProgress/);
    }
  });

  it("keeps a 3D colour only when it was picked", () => {
    const colours = (threeD: object) => parseProjectDoc({ ...make(), threeD: { foldProgress: 1, ...threeD } }).threeD;
    expect(make().threeD).toEqual({ foldProgress: 1 });
    // The pair every project used to be saved with, whatever its material.
    expect(colours({ outsideColor: "#ffffff", insideColor: "#c8a97e" })).toEqual({ foldProgress: 1 });
    expect(colours({ outsideColor: "#ff0000", insideColor: "#c8a97e" })).toEqual({ foldProgress: 1, outsideColor: "#ff0000", insideColor: "#c8a97e" });
    expect(colours({ outsideColor: "#ffffff" })).toEqual({ foldProgress: 1, outsideColor: "#ffffff" });
  });

  it("keeps that customers see only how the pieces go together, with and without picked colours", () => {
    const threeD = (own: object) => parseProjectDoc({ ...make(), threeD: { foldProgress: 1, ...own } }).threeD;
    expect(threeD({ placementOnly: true })).toEqual({ foldProgress: 1, placementOnly: true });
    expect(threeD({ placementOnly: true, outsideColor: "#ffffff", insideColor: "#c8a97e" })).toEqual({ foldProgress: 1, placementOnly: true });
    expect(threeD({ placementOnly: true, outsideColor: "#ff0000" })).toEqual({ foldProgress: 1, placementOnly: true, outsideColor: "#ff0000" });
  });

  it("keeps the layouts taken off the shared page; none in a new or older file", () => {
    const d = make();
    expect(d.hiddenLayouts).toBeUndefined();
    expect(parseProjectDoc({ ...d, hiddenLayouts: ["a", "b"] }).hiddenLayouts).toEqual(["a", "b"]);
    expect(d.firstLayout).toBeUndefined();
    expect(parseProjectDoc({ ...d, firstLayout: "b" }).firstLayout).toBe("b");
  });

  it("keeps the board that was picked", () => {
    const d = make();
    const material = { typeId: "kraft-paperboard", gradeId: "custom" };
    expect(d.template.material).toBeUndefined();
    expect(parseProjectDoc({ ...d, template: { ...d.template, material } }).template.material).toEqual(material);
    const patterned = { ...material, pattern: "ribbed" };
    expect(parseProjectDoc({ ...d, template: { ...d.template, material: patterned } }).template.material).toEqual(patterned);
  });

  it("rejects an empty name", () => {
    expect(() => parseProjectDoc({ ...make(), meta: { ...make().meta, name: "  " } })).toThrow(ProjectDocError);
  });
});
