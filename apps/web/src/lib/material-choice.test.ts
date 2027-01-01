import { describe, expect, it } from "vitest";
import { getGenerator, templateCatalog } from "@packaging/dieline-engine";
import { boardParam, materialsOf, sameSheet, tryDieline, withBoard } from "./material-choice";

const preset = templateCatalog[0]!;
const gen = getGenerator(preset.generatorId)!;

describe("the material of a project", () => {
  it("offers only boards the generator takes, and papers for a box of hard boards", () => {
    const { min, max } = boardParam(gen)!;
    const boards = materialsOf(gen, false).flatMap((t) => t.grades);
    expect(boards.length).toBeGreaterThan(0);
    for (const g of boards) expect(g.thickness >= min && g.thickness <= max).toBe(true);
    const papers = materialsOf(gen, true).flatMap((t) => t.grades);
    expect(papers.every((g) => g.id.startsWith("wrap-"))).toBe(true);
  });

  it("changes only the board, and nothing when the material has none", () => {
    expect(withBoard({ length: 70, thickness: 0.5 }, { thickness: 0.46 })).toEqual({ length: 70, thickness: 0.46 });
    const params = { length: 70 };
    expect(withBoard(params, { thickness: null })).toBe(params);
  });

  it("says why a box cannot be made instead of throwing", () => {
    expect("geo" in tryDieline(gen, preset.defaults, [])).toBe(true);
    const r = tryDieline(gen, withBoard(preset.defaults, { thickness: 9999 }), []);
    expect("problem" in r && r.problem).toMatch(/^The box cannot be made with this board/);
  });

  it("knows when the flat sheet stays the same", () => {
    const make = (mm: number) => {
      const r = tryDieline(gen, withBoard(preset.defaults, { thickness: mm }), []);
      if ("problem" in r) throw new Error(r.problem);
      return r.geo;
    };
    expect(sameSheet(make(0.5), make(0.5))).toBe(true);
    expect(sameSheet(make(0.5), make(1.5))).toBe(false);
  });
});
