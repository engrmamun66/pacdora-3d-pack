import { describe, expect, it } from "vitest";
import { MATERIAL_TYPES } from "@/components/dielines/units";
import { DEFAULT_PAPER_CHOICE, ORIGINAL, PAPER_FAMILIES, PAPER_PATTERNS, hasPattern, paperChoiceSchema, paperPatternOf, parsePaperChoice, patternsOf } from "./paper-patterns";

describe("paper patterns", () => {
  it("every board family has patterns", () => {
    expect([...PAPER_FAMILIES]).toEqual(MATERIAL_TYPES.map((m) => m.id));
  });

  it("keeps the ids that are saved in databases (add new ones, never rename one)", () => {
    expect(Object.fromEntries(PAPER_FAMILIES.map((f) => [f, PAPER_PATTERNS[f].map((p) => p.id)]))).toEqual({
      "white-paperboard": ["original", "smooth", "eggshell", "linen", "laid", "hammered"],
      "kraft-paperboard": ["original", "natural", "smooth", "ribbed", "recycled", "linen"],
      "art-paper": ["original", "silk", "linen", "leather", "brushed", "diamond"],
      corrugated: ["original", "natural", "smooth", "washboard", "recycled", "open-flute"],
    });
    for (const f of PAPER_FAMILIES) expect(PAPER_PATTERNS[f], f).toHaveLength(6); // two full rows of three in the picker of the dieline page
    for (const f of PAPER_FAMILIES) expect(new Set(PAPER_PATTERNS[f].map((p) => p.name)).size).toBe(PAPER_PATTERNS[f].length);
  });

  it("starts with the original of every family, which looks as it always did", () => {
    const first = PAPER_FAMILIES.map((f) => paperPatternOf(f, DEFAULT_PAPER_CHOICE));
    expect(first.map((p) => p.id)).toEqual(PAPER_FAMILIES.map(() => ORIGINAL));
    expect(first.map(({ colour, strength, relief, surface }) => ({ colour, strength, relief, surface }))).toEqual([
      { colour: "old-card", strength: 0.2, relief: "old-relief", surface: { roughness: 0.58, insideRoughness: 0.85, gloss: 0, relief: 0.5 } },
      { colour: "old-fibres", strength: 1, relief: "old-relief", surface: { roughness: 0.88, insideRoughness: 0.94, gloss: 0, relief: 1.6 } },
      { colour: null, strength: 0, relief: "old-relief", surface: { roughness: 0.42, insideRoughness: 0.6, gloss: 0.45, relief: 0.12 } },
      { colour: "old-fibres", strength: 1, relief: "waves", surface: { roughness: 0.92, insideRoughness: 0.95, gloss: 0, relief: 1.8 } },
    ]);
  });

  it("only corrugated board has the waves of a core, and only waves have bands", () => {
    for (const f of PAPER_FAMILIES) {
      for (const p of PAPER_PATTERNS[f]) {
        if (p.relief === "waves") expect(f).toBe("corrugated");
        if (p.bands) expect(p.relief).toBe("waves");
        if (p.open) expect(p.bands, `${f} ${p.id}`).toBeGreaterThan(0);
        if (p.id !== ORIGINAL && p.relief !== "waves") expect(p.relief, `${f} ${p.id}`).toBe(p.colour); // the light must feel what the eye sees
      }
    }
  });

  it("reads a stored choice, with the original for anything it does not know", () => {
    expect(parsePaperChoice({ "kraft-paperboard": "ribbed", corrugated: "gone", "art-paper": 3, other: "x" })).toEqual({ ...DEFAULT_PAPER_CHOICE, "kraft-paperboard": "ribbed" });
    for (const raw of [null, undefined, "natural", [], {}]) expect(parsePaperChoice(raw)).toEqual(DEFAULT_PAPER_CHOICE);
  });

  it("saves only a pattern that the family has, for every family", () => {
    const good = { ...DEFAULT_PAPER_CHOICE, corrugated: "washboard" };
    expect(paperChoiceSchema.safeParse(good).success).toBe(true);
    for (const bad of [{ ...good, "white-paperboard": "washboard" }, { ...good, extra: "original" }, { corrugated: "washboard" }, null]) expect(paperChoiceSchema.safeParse(bad).success).toBe(false);
  });

  it("gives the chosen pattern, the same object every time", () => {
    const choice = { ...DEFAULT_PAPER_CHOICE, "kraft-paperboard": "natural" };
    expect(paperPatternOf("kraft-paperboard", choice).name).toBe("Natural");
    expect(paperPatternOf("kraft-paperboard", { ...choice })).toBe(paperPatternOf("kraft-paperboard", choice));
    expect(paperPatternOf("no-such-board", choice).id).toBe("unknown");
  });

  it("shows the pattern picked for a project before the one of the site, when the board has it", () => {
    const choice = { ...DEFAULT_PAPER_CHOICE, "kraft-paperboard": "natural" };
    expect(paperPatternOf("kraft-paperboard", choice, "ribbed").name).toBe("Ribbed");
    for (const none of [null, undefined, "", "leather", "gone"]) expect(paperPatternOf("kraft-paperboard", choice, none).name).toBe("Natural");
    expect(paperPatternOf("no-such-board", choice, "ribbed").id).toBe("unknown");
    expect(hasPattern("art-paper", "leather")).toBe(true);
    expect(hasPattern("kraft-paperboard", "leather")).toBe(false);
    expect(hasPattern(undefined, "original")).toBe(false);
    expect(patternsOf("corrugated").map((p) => p.id)).toContain("washboard");
    expect(patternsOf("no-such-board")).toEqual([]);
  });
});
