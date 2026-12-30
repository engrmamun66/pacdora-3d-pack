import { describe, expect, it } from "vitest";
import { generateDieline, type DielineGeometry } from "@packaging/dieline-engine";
import { MATERIAL_TYPES } from "@/components/dielines/units";
import { boardColors, boardLookOf, boardOf, wrapOf } from "./board-look";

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

  it("the material saved with the project goes before the thickness", () => {
    expect(boardOf(thick(0.5), "kraft-paperboard")).toMatchObject({ thickness: 0.5, color: "#c6a47c", look: boardLookOf("kraft-paperboard") });
    for (const unknown of [null, undefined, "no-such-board"]) expect(boardOf(thick(0.5), unknown)).toMatchObject({ color: "#f6f5f2", look: boardLookOf("white-paperboard") });
  });

  it("shows a picked colour, else the colours of the board", () => {
    const white = boardOf(thick(0.5));
    expect(boardColors({}, white)).toEqual({ outside: "#f6f5f2", inside: "#eceae6" });
    expect(boardColors({ insideColor: "#ff0000" }, white)).toEqual({ outside: "#f6f5f2", inside: "#ff0000" });
  });

  it("a dieline without a thickness is paper-thin white card", () => {
    for (const t of [undefined, 0, "x"]) expect(boardOf(thick(t))).toMatchObject({ thickness: 0, look: boardLookOf("white-paperboard") });
  });

  it("the paper around hard boards is seen inside and on the edges too", () => {
    expect(wrapOf("kraft-paperboard")).toMatchObject({ family: "kraft-paperboard", color: "#c6a47c", look: { inside: "#c6a47c", edge: "#c6a47c", flute: false } });
    for (const none of [null, undefined, "corrugated"]) expect(boardColors({}, wrapOf(none))).toEqual({ outside: "#fcfcfc", inside: "#fcfcfc" });
  });
});
