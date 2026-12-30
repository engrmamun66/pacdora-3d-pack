import { describe, expect, it } from "vitest";
import { detectFoldSetup, type FlatDieline, type FoldSetup } from "@packaging/dieline-engine";
import { findPieces, importSvg, suggestRoles, toFlatDieline } from "@packaging/svg-import";
import { viewAfterTurnChange } from "./front-view";
import { drawnBoxOf } from "./rigid-box";
import { splitSource } from "./split-sheet";
import type { StoredGeometry } from "./template-geometry";
import { STANDARD_VIEW } from "./view-settings";

/** An open tray: a 100 x 60 floor with a 30 mm wall on each side. */
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><path fill="none" stroke="#ff0000" d="M30 0H130V30H160V90H130V120H30V90H0V30H30Z"/><path fill="none" stroke="#0000ff" stroke-dasharray="2 2" d="M30 30H130M130 30V90M130 90H30M30 90V30"/></svg>`;
const options = { unit: "mm", scale: 1, pxPerInch: 96 } as const;
const dieline = importSvg(svg, options);
const roles = suggestRoles(dieline.styles);
const setup = detectFoldSetup(toFlatDieline(dieline, roles) as FlatDieline).setup;
const mid = (p: FoldSetup["panels"][number], k: 0 | 1) => { const v = p.polygon.filter((_, i) => i % 2 === k); return (Math.min(...v) + Math.max(...v)) / 2; };
const panelAt = (x: number, y: number) => setup.panels.find((p) => Math.abs(mid(p, 0) - x) < 1 && Math.abs(mid(p, 1) - y) < 1)!.id;
const floor = panelAt(80, 60);
const stored = (fold: Partial<FoldSetup>): StoredGeometry => ({ v: 1, dieline, roles, options, fold: { ...setup, rootId: floor, groundId: floor, ...fold }, referenceStyles: [] });
const view = { ...STANDARD_VIEW, azimuthDeg: -152 };

describe("viewAfterTurnChange", () => {
  it("turns the saved camera with the box", () => {
    // Without a front the top wall of the sheet faces the viewer; the bottom wall is the other way round.
    expect(viewAfterTurnChange(view, stored({}), stored({ frontId: panelAt(80, 105) }))?.azimuthDeg).toBeCloseTo(28, 1);
    const right = viewAfterTurnChange(view, stored({}), stored({ frontId: panelAt(145, 60) }))!.azimuthDeg;
    const left = viewAfterTurnChange(view, stored({}), stored({ frontId: panelAt(15, 60) }))!.azimuthDeg;
    expect(Math.abs(right - left)).toBeCloseTo(180, 1);
    // ... and back when the front is cleared.
    expect(viewAfterTurnChange({ ...view, azimuthDeg: 28 }, stored({ frontId: panelAt(80, 105) }), stored({}))?.azimuthDeg).toBeCloseTo(-152, 1);
  });
  it("leaves the view alone when the front did not change, turned nothing, or there is no view", () => {
    const front = stored({ frontId: panelAt(80, 105) });
    expect(viewAfterTurnChange(view, front, front)).toBeNull();
    expect(viewAfterTurnChange(view, stored({}), stored({ frontId: panelAt(80, 15) }))).toBeNull();
    expect(viewAfterTurnChange(null, stored({}), front)).toBeNull();
  });
  it("leaves the view alone when the bottom changed too", () => {
    expect(viewAfterTurnChange(view, stored({}), stored({ frontId: panelAt(145, 60), groundId: panelAt(80, 15) }))).toBeNull();
  });
  it("turns a saved open or half open view when Turn while folding is switched, not a closed one", () => {
    const flap = { groundId: panelAt(145, 60) }; // the right wall is the bottom
    const off = { ...flap, turnWhileFolding: false };
    expect(viewAfterTurnChange({ ...view, progress: 1 }, stored(flap), stored(off))).toBeNull();
    const open = viewAfterTurnChange({ ...view, progress: 0 }, stored(flap), stored(off))!;
    expect(Math.abs(open.azimuthDeg - view.azimuthDeg)).toBeCloseTo(90, 1);
    expect(viewAfterTurnChange(open, stored(off), stored(flap))?.azimuthDeg).toBeCloseTo(-152, 1);
    expect(viewAfterTurnChange(view, stored(flap), stored({ ...flap, turnWhileFolding: true }))).toBeNull();
  });
});

describe("viewAfterTurnChange of a split template", () => {
  const [, open, paths] = svg.match(/^(<svg[^>]*>)(.*)<\/svg>$/)!;
  const drawing = importSvg(`${open!.replace("160 120", "360 120")}<g data-name="Hard board paper of bottom box">${paths}</g><g data-name="Outside - Wrapping paper of bottom box"><path fill="none" stroke="#ff0000" d="M200 0H350V110H200Z"/></g></svg>`, options);
  const lines = suggestRoles(drawing.styles);
  const pieces = findPieces(drawing, lines);
  const plan = drawnBoxOf(splitSource(drawing, drawing, lines, pieces)).plan!.setup;
  const auto: FoldSetup = { ...plan, groundId: plan.rootId }; // it lies on its floor
  const split = (assembly?: FoldSetup): StoredGeometry => ({ v: 1, dieline: drawing, roles: lines, options, fold: null, referenceStyles: [], pieces, ...(assembly ? { assembly } : {}) });
  const walls = auto.panels.filter((p) => p.id !== auto.rootId);

  it("turns the camera with the front the admin chose", () => {
    const turns = walls.map((p) => viewAfterTurnChange(view, split(auto), split({ ...auto, frontId: p.id }))?.azimuthDeg ?? view.azimuthDeg);
    expect(walls).toHaveLength(4);
    expect(new Set(turns.map((a) => Math.round((((a % 360) + 360) % 360) / 90))).size).toBe(4); // four walls, a quarter turn apart
  });

  it("leaves the view alone when the front is the same", () => {
    expect(viewAfterTurnChange(view, split(auto), split(auto))).toBeNull();
    expect(viewAfterTurnChange(view, split(), split(plan))).toBeNull(); // the automatic 3D, kept as the admin's own
    expect(viewAfterTurnChange(view, split(), stored({}))).toBeNull(); // no longer the same kind of template
  });
});
