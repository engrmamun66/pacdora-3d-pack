import { describe, expect, it } from "vitest";
import { generateDieline, type DielineGeometry } from "@packaging/dieline-engine";
import { MATERIAL_TYPES } from "@/components/dielines/units";
import { boardLookOf, boardOf } from "./board-look";

const geo = generateDieline("tuck-end-carton", { width: 100, depth: 50, height: 150 });
const thick = (thickness: unknown): DielineGeometry => ({ ...geo, params: { thickness } });

describe("board look", () => {
  it("every board family has its own look", () => {
    const unknown = boardLookOf("no-such-board");
    for (const m of MATERIAL_TYPES) expect(boardLookOf(m.id), m.id).not.toBe(unknown);
  });

  it("reads the board from the thickness of the dieline", () => {
    expect(boardOf(thick(0.42))).toMatchObject({ thickness: 0.42, look: boardLookOf("white-paperboard") });
    expect(boardOf(thick(0.46))).toMatchObject({ thickness: 0.46, look: boardLookOf("kraft-paperboard") });
    expect(boardOf(thick(2.8))).toMatchObject({ thickness: 2.8, look: boardLookOf("corrugated") });
  });

  it("a dieline without a thickness is paper-thin white card", () => {
    for (const t of [undefined, 0, "x"]) expect(boardOf(thick(t))).toMatchObject({ thickness: 0, look: boardLookOf("white-paperboard") });
  });
});
