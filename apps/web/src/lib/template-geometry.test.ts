import { describe, expect, it } from "vitest";
import { detectFoldSetup, type FlatDieline } from "@packaging/dieline-engine";
import { importSvg, suggestRoles, toFlatDieline } from "@packaging/svg-import";
import { applyFoldSteps } from "./fold-edit";
import { buildStoredGeometry } from "./template-geometry";

describe("the fold setup of a saved template", () => {
  // Three panels in a row, two fold lines.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><path d="M0 0H150V80H0Z" stroke="#ff0000" fill="none"/><path d="M50 0V80" stroke="#0000ff" stroke-dasharray="2 2" fill="none"/><path d="M100 0V80" stroke="#0000ff" stroke-dasharray="2 2" fill="none"/></svg>`;
  const options = { unit: "mm", scale: 1, pxPerInch: 96 } as const;
  const imported = importSvg(svg, options);
  const roles = suggestRoles(imported.styles);
  const { setup } = detectFoldSetup(toFlatDieline(imported, roles) as FlatDieline);
  const line = setup.hinges[0]!.id;
  const save = (fold: unknown) => buildStoredGeometry(imported, { options, excluded: [], roles, fold, referenceStyles: [] });

  it("keeps the folds of a line that folds in several steps", () => {
    const fold = applyFoldSteps(setup, [{ id: line, step: 1, angleDeg: 90 }, { id: line, step: 2, angleDeg: 0 }, { id: line, step: 3, angleDeg: -90 }]);
    const r = save(fold);
    if (!r.ok) throw new Error(r.message);
    expect(r.geometry.fold).toEqual(fold);
    expect(r.geometry.fold!.hinges[0]!.earlier).toEqual([{ order: 1, angleDeg: 90 }, { order: 2, angleDeg: 0 }]);
  });

  it("refuses folds of a line that are not one after the other", () => {
    const wrong = { ...setup, hinges: setup.hinges.map((h) => (h.id === line ? { ...h, order: 1, earlier: [{ order: 2, angleDeg: 90 }] } : h)) };
    expect(save(wrong)).toMatchObject({ ok: false });
  });
});
