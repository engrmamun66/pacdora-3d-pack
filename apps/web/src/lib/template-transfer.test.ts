import { describe, expect, it } from "vitest";
import { excludePaths, findPieces, importSvg, suggestRoles } from "@packaging/svg-import";
import { buildStoredGeometry } from "./template-geometry";
import { endLine, headerLine, readLines, readTransfer, transferState } from "./template-transfer";
import { readTransferItem, transferItem } from "./template-transfer-item";

const head = (id: string) => JSON.stringify({ id, name: `Box ${id}`, status: "draft", updatedAt: "2026-12-28T10:00:00.000Z", more: "é".repeat(50) });
const file = (...lines: string[]) => new Blob([lines.join("\n")]);
const start = headerLine(new Date("2026-12-28T11:00:00Z"));

async function ids(blob: Blob) {
  const out: string[] = [];
  for await (const t of readTransfer(blob)) out.push(t.head.id);
  return out;
}

describe("readTransfer", () => {
  it("reads every template line as it was written", async () => {
    const lines: string[] = [];
    for await (const t of readTransfer(file(start, head("a"), head("b"), endLine(2), ""))) lines.push(t.line);
    expect(lines).toEqual([head("a"), head("b")]);
  });

  it("joins lines and letters that are split over chunks", async () => {
    const bytes = new TextEncoder().encode(`${head("a")}\r\n\n${head("b")}`);
    const stream = () => new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(new Uint8Array([b])); c.close(); } });
    const out: string[] = [];
    for await (const l of readLines({ stream } as unknown as Blob)) out.push(l);
    expect(out).toEqual([head("a"), head("b")]);
  });

  it("refuses a file that was cut off, changed or is something else", async () => {
    await expect(ids(file(start, head("a")))).rejects.toThrow("incomplete");
    await expect(ids(file(start, head("a").slice(0, 40)))).rejects.toThrow("damaged or incomplete");
    await expect(ids(file(start, head("a"), endLine(2)))).rejects.toThrow("damaged");
    await expect(ids(file(start, head("a"), head("a"), endLine(2)))).rejects.toThrow("damaged");
    await expect(ids(file("sr,url", "1,x"))).rejects.toThrow("not a template export file");
    await expect(ids(file(""))).rejects.toThrow("not a template export file");
    await expect(ids(file(start.replace('"v":1', '"v":2'), endLine(0)))).rejects.toThrow("another version");
  });
});

describe("transferState", () => {
  it("compares the last updated times", () => {
    const [early, late] = ["2026-12-28T10:00:00.000Z", "2026-12-28T10:00:00.001Z"];
    expect(transferState(early, undefined)).toBe("new");
    expect(transferState(early, early)).toBe("same");
    expect(transferState(late, early)).toBe("newer");
    expect(transferState(early, late)).toBe("changed-here");
  });
});

describe("template item", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><path d="M0 0H100V80H0Z" stroke="#ff0000" fill="none"/><path d="M50 0V80" stroke="#0000ff" stroke-dasharray="2 2" fill="none"/><path d="M150 0V90" stroke="#00ff00" fill="none"/></svg>`;
  const full = importSvg(svg, { unit: "mm", scale: 1, pxPerInch: 96 });
  const note = full.paths.at(-1)!.id!;
  const built = buildStoredGeometry(full, { options: { unit: "mm", scale: 1, pxPerInch: 96 }, excluded: [note], roles: suggestRoles(excludePaths(full, [note]).styles), fold: null, referenceStyles: [] });
  if (!built.ok) throw new Error(built.message);
  const row = {
    id: "small-box", name: "Small box", description: "", sourceUrl: "https://example.com/a", status: "published", sortOrder: 10, updatedAt: new Date("2026-12-28T10:00:00.123Z"),
    geometry: built.geometry, viewSettings: null, windows: null, productArtworkId: "seed-bgimg-01", productArtworkScale: 0.4, productArtworkX: -0.25, productArtworkY: 0.5, categories: [{ kind: "use", slug: "food", name: "Food" }],
  };
  const travel = (over: object = {}) => JSON.parse(JSON.stringify({ ...transferItem(row, { background: null, productImage: { data: "iVBORw0=" }, moreImages: [{ data: "iVBORw0=" }] }), ...over })) as Record<string, unknown>;

  it("arrives with the same content", () => {
    const r = readTransferItem(travel());
    if (!r.ok) throw new Error(r.message);
    expect(r.item.geometry).toEqual(built.geometry);
    expect(r.item.thumbnail).toBe(built.thumbnail);
    expect(r.item).toMatchObject({ id: "small-box", name: "Small box", status: "published", sourceUrl: "https://example.com/a", updatedAt: "2026-12-28T10:00:00.123Z", categories: row.categories, windows: [], background: null, productImage: { data: "iVBORw0=" }, moreImages: [{ data: "iVBORw0=" }], productArtworkId: "seed-bgimg-01", productArtworkScale: 0.4, productArtworkX: -0.25, productArtworkY: 0.5 });
  });

  it("takes a file with a status that no longer exists, but not a made-up one", () => {
    const old = readTransferItem(travel({ status: "step-1" }));
    expect(old.ok && old.item.status).toBe("published");
    expect(readTransferItem(travel({ status: "step-9" })).ok).toBe(false);
  });

  it("carries the pieces of a split template", () => {
    const part = (name: string, x: number) => `<g data-name="${name}"><path d="M${x} 0H${x + 80}V60H${x}Z" stroke="#ff0000" fill="none"/></g>`;
    const d = importSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">${part("Hard board of box", 0)}${part("Wrapping paper of box", 100)}</svg>`, { unit: "mm", scale: 1, pxPerInch: 96 });
    const roles = suggestRoles(d.styles);
    const split = buildStoredGeometry(d, { options: { unit: "mm", scale: 1, pxPerInch: 96 }, excluded: [], roles, referenceStyles: [], pieces: findPieces(d, roles) });
    if (!split.ok) throw new Error(split.message);
    const r = readTransferItem(JSON.parse(JSON.stringify(transferItem({ ...row, geometry: split.geometry }, { background: null, productImage: null, moreImages: [] }))));
    expect(r.ok && r.item.geometry).toEqual(split.geometry);
    expect(split.geometry.pieces).toHaveLength(2);
  });

  it("keeps the difference between no picture and a lost picture", () => {
    const item = JSON.parse(JSON.stringify(transferItem(row, { background: undefined, productImage: null, moreImages: undefined })));
    const r = readTransferItem(item);
    expect(r.ok && [r.item.background, r.item.productImage, r.item.moreImages]).toEqual([undefined, null, undefined]);
  });

  it("reads a file made before there were several product images", () => {
    const old = travel();
    delete old.moreImages;
    delete old.productArtworkId;
    const r = readTransferItem(old);
    expect(r.ok && [r.item.moreImages, r.item.productArtworkId]).toEqual([undefined, undefined]);
  });

  it("refuses more product images than a template can have", () => {
    expect(readTransferItem(travel({ moreImages: Array.from({ length: 8 }, () => ({ data: "iVBORw0=" })) })).ok).toBe(false);
  });

  it("refuses unsafe or broken content", () => {
    expect(readTransferItem(travel({ id: "../x" })).ok).toBe(false);
    expect(readTransferItem(travel({ sourceUrl: "javascript:alert(1)" })).ok).toBe(false);
    expect(readTransferItem(travel({ status: "live" })).ok).toBe(false);
    const g = travel().geometry as { base: { styles: { stroke: string }[] }; roles: Record<string, string> };
    expect(readTransferItem(travel({ geometry: { ...g, fold: { rootId: "a" } } })).ok).toBe(false);
    expect(readTransferItem(travel({ geometry: { ...g, roles: Object.fromEntries(Object.keys(g.roles).map((k) => [k, "guide"])) } }))).toEqual({ ok: false, message: "Choose at least one line style as Cut." });
    g.base.styles[0]!.stroke = '"><script>';
    expect(readTransferItem(travel({ geometry: g })).ok).toBe(false);
  });
});
