import { describe, expect, it } from "vitest";
import { MAX_NAME, MAX_TAGS, MAX_TAG_LENGTH, cleanCategory, cleanName, firstSetsFirst, isBackgroundCategory, numberedNames, parseTags } from "./artwork-meta";

describe("parseTags", () => {
  it("splits on comma, semicolon and new line, lower-cases and drops empties and repeats", () => {
    expect(parseTags("Gift, Logo;gold\n\n  GIFT , ,")).toEqual(["gift", "logo", "gold"]);
  });
  it("strips a leading # and collapses spaces inside a tag", () => {
    expect(parseTags("#sale,  summer   pattern")).toEqual(["sale", "summer pattern"]);
  });
  it("limits count and length", () => {
    const many = Array.from({ length: 30 }, (_, i) => `t${i}`).join(",");
    expect(parseTags(many)).toHaveLength(MAX_TAGS);
    expect(parseTags("x".repeat(100))[0]).toHaveLength(MAX_TAG_LENGTH);
  });
  it("accepts a list", () => {
    expect(parseTags(["A", "a", " b "])).toEqual(["a", "b"]);
  });
});

describe("names", () => {
  it("tidies and cuts", () => {
    expect(cleanName("  Gold   star ")).toBe("Gold star");
    expect(cleanName("n".repeat(500))).toHaveLength(MAX_NAME);
    expect(cleanCategory("  Holiday  ")).toBe("Holiday");
  });
});

describe("numberedNames", () => {
  it("keeps a single name as it is", () => {
    expect(numberedNames("  Gold  star ", 1)).toEqual(["Gold star"]);
  });
  it("adds 1, 2, 3 after the name for several", () => {
    expect(numberedNames("Star", 3)).toEqual(["Star 1", "Star 2", "Star 3"]);
  });
  it("always fits the number in the length limit", () => {
    const names = numberedNames("n".repeat(200), 12);
    expect(names).toHaveLength(12);
    for (const n of names) expect(n.length).toBeLessThanOrEqual(MAX_NAME);
    expect(names[11]!.endsWith(" 12")).toBe(true);
  });
});

describe("isBackgroundCategory", () => {
  it("takes the Background Image category and the seeded Backgrounds sets", () => {
    expect(isBackgroundCategory("Background Image")).toBe(true);
    expect(isBackgroundCategory("Backgrounds: Geometric")).toBe(true);
    expect(isBackgroundCategory("Backgrounds: Paper & Kraft")).toBe(true);
  });
  it("leaves artwork categories out", () => {
    for (const c of ["Patterns", "Icons", "Stamps", "", "Background"]) expect(isBackgroundCategory(c)).toBe(false);
  });
});

describe("firstSetsFirst", () => {
  it("puts metal, wood, materials and patterns in front and keeps the order of the rest", () => {
    const sets = ["Backgrounds: Abstract", "Backgrounds: Materials", "Backgrounds: Metal", "Backgrounds: Minimal", "Backgrounds: Patterns", "Backgrounds: Wood", "Badges"];
    expect(firstSetsFirst(sets, (s) => s)).toEqual(["Backgrounds: Metal", "Backgrounds: Wood", "Backgrounds: Materials", "Backgrounds: Patterns", "Backgrounds: Abstract", "Backgrounds: Minimal", "Badges"]);
  });
  it("keeps the order inside a set, and leaves the list it was given alone", () => {
    const rows = [{ id: 1, category: "Badges" }, { id: 2, category: "Backgrounds: Wood" }, { id: 3, category: "Backgrounds: Wood" }];
    expect(firstSetsFirst(rows, (r) => r.category).map((r) => r.id)).toEqual([2, 3, 1]);
    expect(rows.map((r) => r.id)).toEqual([1, 2, 3]);
  });
});
