import { describe, expect, it } from "vitest";
import { detectFoldSetup, type FlatDieline } from "@packaging/dieline-engine";
import { findPieces, importSvg, suggestRoles, toFlatDieline } from "@packaging/svg-import";
import { placeItem, setSeat } from "./assembly-edit";
import { applyFoldSteps } from "./fold-edit";
import { importedStartParams } from "./imported-start";
import { drawnBoxOf } from "./rigid-box";
import { splitSource } from "./split-sheet";
import { buildStoredGeometry, OTHER_BOARDS } from "./template-geometry";
import { readTransferItem, transferItem } from "./template-transfer-item";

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

describe("the 3D setup of a saved split template", () => {
  const options = { unit: "mm", scale: 1, pxPerInch: 96 } as const;
  /** A board with a floor of w x h and walls of height z, its corners cut out. */
  const tray = (name: string, x: number, w: number, h: number, z: number) => {
    const [X, H] = [x + w + 2 * z, h + 2 * z];
    const cut = `M${x} 0H${X}V${H}H${x}Z` + [z, H - z].map((y) => `M${x} ${y}H${x + z}M${X - z} ${y}H${X}`).join("") + [x + z, X - z].map((v) => `M${v} 0V${z}M${v} ${H - z}V${H}`).join("");
    const folds = [z, H - z].map((y) => `M${x + z} ${y}H${X - z}`).join("") + [x + z, X - z].map((v) => `M${v} ${z}V${H - z}`).join("");
    return `<g data-name="Hard board paper of ${name}"><path d="${cut}" stroke="#ff0000" fill="none"/><path d="${folds}" stroke="#0000ff" stroke-dasharray="2 2" fill="none"/></g>`;
  };
  const d = importSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 250">${tray("bottom box", 0, 184, 104, 42)}${tray("top box", 300, 190, 110, 44)}</svg>`, options);
  const roles = suggestRoles(d.styles);
  const pieces = findPieces(d, roles);
  const save = (assembly: unknown, kinds = pieces) => buildStoredGeometry(d, { options, excluded: [], roles, referenceStyles: [], pieces: kinds, assembly });
  const { setup } = drawnBoxOf(splitSource(d, d, roles, pieces)).plan!;
  const lid = setup.parts![0]!.rootId;
  const own = setSeat(placeItem(setup, setup.hinges[0]!.id, 9), lid, { x: "after", shift: { z: 5 } });

  it("is kept as the admin made it", () => {
    const r = save(own);
    if (!r.ok) throw new Error(r.message);
    expect(r.geometry.assembly).toEqual(own);
    expect(r.geometry.fold).toBeNull();
  });

  it("is not stored when the automatic one is used", () => {
    for (const none of [null, undefined]) {
      const r = save(none);
      expect(r.ok && "assembly" in r.geometry).toBe(false);
    }
  });

  it("keeps the paper and the board it starts with next to the 3D setup", () => {
    const paper = { typeId: "kraft-paperboard", gradeId: "wrap-kp-120" };
    const kept = (boxMaterial: unknown, kinds: typeof pieces | null = pieces) => {
      const r = buildStoredGeometry(d, { options, excluded: [], roles, referenceStyles: [], pieces: kinds, boxMaterial });
      if (!r.ok) throw new Error(r.message);
      return r.geometry;
    };
    expect(kept({ paper, board: 3 })).toMatchObject({ boxMaterial: { paper, board: 3 } });
    expect(kept({ paper, board: 3 }).assembly).toBeUndefined(); // the 3D stays the automatic one
    expect(kept({ board: 1.5 }).boxMaterial).toEqual({ board: 1.5 });
    // The usual ones, a paper that does not exist, a board nobody can choose, and an ordinary template: nothing is stored.
    for (const none of [null, undefined, {}, "x", { paper: { ...paper, gradeId: "gone" } }, { board: 9 }]) expect("boxMaterial" in kept(none)).toBe(false);
    expect("boxMaterial" in kept({ paper }, null)).toBe(false);
    // A template opens with them, and they go along to another server.
    const geometry = kept({ paper, board: 3 });
    const src = splitSource(d, d, roles, pieces);
    expect(importedStartParams(src.flat, null, geometry.boxMaterial)).toMatchObject({ board: 3 });
    expect(importedStartParams(src.flat, null, { paper })).not.toHaveProperty("board");
    const row = { id: "lid-box", name: "Lid box", description: "", sourceUrl: null, status: "draft", sortOrder: 1, updatedAt: new Date("2026-12-30T10:00:00Z"), geometry, viewSettings: null, windows: null, productArtworkId: null, productArtworkScale: 1, productArtworkX: 0, productArtworkY: 0, categories: [] };
    const there = readTransferItem(JSON.parse(JSON.stringify(transferItem(row, { background: null, productImage: null, moreImages: [] }))));
    expect(there.ok && there.item.geometry.boxMaterial).toEqual({ paper, board: 3 });
  });

  it("is refused for other boards and for a place that is not known", () => {
    const { panels, hinges } = own;
    expect(save({ ...own, panels: panels.map((p) => ({ ...p, id: `x${p.id}` })), hinges: hinges.map((h) => ({ ...h, parentId: `x${h.parentId}`, childId: `x${h.childId}` })), rootId: `x${own.rootId}`, parts: [] })).toEqual({ ok: false, message: expect.any(String) });
    expect(save(own, pieces.map((p, i) => (i === 1 ? { ...p, kind: "outside" as const } : p)))).toEqual({ ok: false, message: OTHER_BOARDS });
    expect(save({ ...own, parts: [{ ...own.parts![0]!, seat: { ...own.parts![0]!.seat!, level: "somewhere" } }] }).ok).toBe(false);
    expect(save({ ...own, parts: [{ ...own.parts![0]!, seat: { ...own.parts![0]!.seat!, onId: lid } }] }).ok).toBe(false);
  });

  it("travels to another server", () => {
    const r = save(own);
    if (!r.ok) throw new Error(r.message);
    const row = { id: "lid-box", name: "Lid box", description: "", sourceUrl: null, status: "draft", sortOrder: 1, updatedAt: new Date("2026-12-30T10:00:00Z"), geometry: r.geometry, viewSettings: null, windows: null, productArtworkId: null, productArtworkScale: 0.4, productArtworkX: 0, productArtworkY: 0, categories: [] };
    const there = readTransferItem(JSON.parse(JSON.stringify(transferItem(row, { background: null, productImage: null, moreImages: [] }))));
    if (!there.ok) throw new Error(there.message);
    expect(there.item.geometry.assembly).toEqual(own);
  });
});
