import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { toolPercent } from "./tool-look";

describe("toolPercent", () => {
  it("shrinks the tools with the view, by the side that is smallest for it", () => {
    expect(toolPercent(700, 520)).toBe(100);
    expect(toolPercent(400, 520)).toBe(87.5);
    expect(toolPercent(700, 270)).toBe(75);
    expect(toolPercent(288, 224)).toBe(62.5); // the card on the dieline page
    expect(toolPercent(1, 1)).toBe(62.5);
  });

  it("has a size in globals.css for every step below the full one", () => {
    const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
    for (const percent of [87.5, 75, 62.5]) expect(css).toContain(`[data-tools="${percent}"] ~ * { --tool-scale: ${percent / 100}; }`);
  });
});
