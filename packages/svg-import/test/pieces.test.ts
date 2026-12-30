import { describe, expect, it } from "vitest";
import { excludePaths, findPieces, importSvg, looksSplit, pieceDrawings, pieceGroup, pieceKind, sheetPieces, stackPieces, suggestRoles, toFlatDieline, type PieceStack } from "../src";

type Pt = [number, number];
const line = (pts: Pt[], close = true) => `M${pts.map((p) => p.join(" ")).join("L")}${close ? "Z" : ""}`;
const rect = (w: number, h: number, x = 0, y = 0) => line([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
/** One piece: outline and fold lines across (x) and down (y), as the extension writes it. */
const piece = (name: string, at: Pt, cut: string, folds: { x?: number[]; y?: number[]; w: number; h: number }, bleed = "") =>
  `<g data-name="${name}" transform="translate(${at[0]} ${at[1]})"><path d="${cut}" stroke="#ff0000" fill="none"/>` +
  (folds.x ?? []).map((x) => `<path d="M${x} 0V${folds.h}" stroke="#0000ff" stroke-dasharray="2 1" fill="none"/>`).join("") +
  (folds.y ?? []).map((y) => `<path d="M0 ${y}H${folds.w}" stroke="#0000ff" stroke-dasharray="2 1" fill="none"/>`).join("") +
  (bleed ? `<path d="${bleed}" stroke="#00aa00" stroke-dasharray="1 1" fill="none"/>` : "") +
  "</g>";
const file = (...pieces: string[]) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2000 2000">${pieces.join("")}</svg>`;

function read(svg: string) {
  const d = importSvg(svg, { unit: "mm", scale: 1, pxPerInch: 96 });
  const roles = suggestRoles(d.styles);
  const pieces = findPieces(d, roles);
  return { d, roles, pieces };
}
function stacks(svg: string): PieceStack[] {
  const { d, roles, pieces } = read(svg);
  return stackPieces(pieceDrawings(toFlatDieline(d, roles), sheetPieces(d, roles, pieces)!));
}
const names = (s: PieceStack) => s.pieces.map((q) => q.piece.name);
const at = (s: PieceStack, i: number) => [Math.round(s.pieces[i]!.x * 10) / 10, Math.round(s.pieces[i]!.y * 10) / 10];

// A tray of 200 x 120 with walls of 40: board, paper (2 mm wider per wall, turned in 15), paper on the bottom.
const board = (name: string, p: Pt) => piece(name, p, rect(280, 200), { x: [40, 240], y: [40, 160], w: 280, h: 200 });
const wrap = (name: string, p: Pt) => piece(name, p, rect(318, 238), { x: [15, 57, 261, 303], y: [15, 57, 181, 223], w: 318, h: 238 }, rect(324, 244, -3, -3));
const lining = (name: string, p: Pt) => piece(name, p, rect(196, 116), { w: 196, h: 116 });

describe("names of pieces", () => {
  it("tells boards from papers", () => {
    expect(pieceKind("Hard board paper of cover box")).toBe("board");
    expect(pieceKind("Outside - Wrapping paper of interior box")).toBe("outside");
    expect(pieceKind("Inside - Wrapping paper of interior box")).toBe("inside");
    expect(pieceKind("Wrapping paper interior hard board")).toBe("outside");
    expect(pieceKind("Left - Connection paper")).toBe("outside");
    expect(pieceKind("Envelope")).toBe("other");
  });
  it("tells the part of the box", () => {
    expect(pieceGroup("Hard board paper of cover box")).toBe("Cover box");
    expect(pieceGroup("Outside - Wrapping paper of cover box")).toBe("Cover box");
    expect(pieceGroup("Left - Hard board paper on the back panel of the exterior box")).toBe("Left exterior box");
    expect(pieceGroup("Left - Wrapping paper of exterior box")).toBe("Left exterior box");
    expect(pieceGroup("Right - Hard board paper side panel")).toBe("Right side panel");
    expect(pieceGroup("Bottom hard board of exterior box")).toBe("Exterior box");
    expect(pieceGroup("Interior hard board paper")).toBe("Interior hard board");
    expect(pieceGroup("Wrapping paper interior hard board")).toBe("Interior hard board");
    expect(pieceGroup("Left - Connection paper", "Exterior box")).toBe("Exterior box");
    expect(pieceGroup("Envelope")).toBe("Envelope");
  });
});

describe("findPieces", () => {
  const two = file(board("Hard board of box", [0, 0]), wrap("Wrapping paper of box", [320, 10]));
  it("finds any number of named pieces, in the order of the file", () => {
    expect(read(two).pieces.map((p) => [p.name, p.kind, p.group])).toEqual([["Hard board of box", "board", "Box"], ["Wrapping paper of box", "outside", "Box"]]);
    const many = Array.from({ length: 12 }, (_, i) => lining(`Inside - Wrapping paper of part ${i + 1}`, [(i % 4) * 220, Math.floor(i / 4) * 140]));
    expect(read(file(...many)).pieces).toHaveLength(12);
  });
  it("looks inside one outer layer", () => {
    expect(read(two.replace(/<g /, '<g id="Layer_1"><g ').replace("</svg>", "</g></svg>")).pieces).toHaveLength(2);
  });
  it("keeps the pieces when lines are left out", () => {
    const { d, roles, pieces } = read(two);
    const less = excludePaths(d, [d.paths.find((p) => roles[p.style] === "crease")!.id!]);
    expect(findPieces(less, roles)).toEqual(pieces);
  });
  it("finds none in an ordinary drawing", () => {
    expect(read(file(`<path d="${rect(100, 80)}" stroke="#ff0000" fill="none"/>`)).pieces).toEqual([]);
    // Layers by line type lie on top of each other.
    expect(read(file(`<g id="Cut"><path d="${rect(100, 80)}" stroke="#ff0000" fill="none"/></g><g id="Fold"><path d="M50 0V80" stroke="#0000ff" stroke-dasharray="2 1" fill="none"/></g>`)).pieces).toEqual([]);
    // A cut line that belongs to no piece.
    expect(read(two.replace("</svg>", `<path d="${rect(50, 50, 0, 400)}" stroke="#ff0000" fill="none"/></svg>`)).pieces).toEqual([]);
  });
  it("does not call a carton with a lid a box of boards and papers", () => {
    const { pieces } = read(file(board("Base", [0, 0]), board("Lid", [300, 0])));
    expect(pieces).toHaveLength(2);
    expect(looksSplit(pieces)).toBe(false);
    expect(looksSplit(read(two).pieces)).toBe(true);
  });
  it("refuses pieces that do not fit the drawing", () => {
    const { d, roles, pieces } = read(two);
    expect(sheetPieces(d, roles, pieces)).toHaveLength(2);
    expect(sheetPieces(d, roles, pieces.slice(0, 1))).toBeNull();
    expect(sheetPieces(d, roles, [pieces[0]!, { ...pieces[1]!, from: pieces[0]!.from }])).toBeNull();
  });
});

describe("stackPieces", () => {
  it("lays board and inside paper on the outside paper", () => {
    const [s, ...rest] = stacks(file(board("Hard board of box", [0, 0]), wrap("Outside - Wrapping paper of box", [320, 10]), lining("Inside - Wrapping paper of box", [700, 0])));
    expect(rest).toEqual([]);
    expect(s!.name).toBe("Box");
    expect(names(s!)).toEqual(["Outside - Wrapping paper of box", "Hard board of box", "Inside - Wrapping paper of box"]);
    expect(at(s!, 1)).toEqual([19, 19]);
    expect(at(s!, 2)).toEqual([61, 61]);
  });
  it("lays an inside paper by its fold lines when it covers one side of a book cover", () => {
    const cover = piece("Hard board of cover", [0, 0], rect(190, 311), { y: [45, 154, 202], w: 190, h: 311 });
    const paper = piece("Outside - Wrapping paper of cover", [220, 0], rect(250, 371), { x: [30, 220], y: [30, 75, 184, 232, 341], w: 250, h: 371 });
    const inside = piece("Inside - Wrapping paper of cover", [500, 0], rect(174, 176), { y: [37, 146], w: 174, h: 176 });
    const [s] = stacks(file(cover, paper, inside));
    expect(at(s!, 1)).toEqual([30, 30]);
    expect(at(s!, 2)).toEqual([38, 38]);
  });
  it("puts several boards on one paper, side by side and only where there is paper", () => {
    // An L of two panels: 100 x 200 and, beside its lower half, 60 x 98.
    const paper = piece("Wrapping paper of side", [0, 0], line([[0, 0], [130, 0], [130, 112], [215, 112], [215, 230], [0, 230]]), { x: [15, 117, 119, 181], y: [15, 114, 215], w: 215, h: 230 });
    const all = stacks(file(piece("Hard board of side", [300, 0], rect(100, 200), { w: 100, h: 200 }), piece("Hard board of side", [500, 0], rect(60, 98), { w: 60, h: 98 }), paper));
    expect(all).toHaveLength(1);
    expect(at(all[0]!, 1)).toEqual([16, 15]);
    expect(at(all[0]!, 2)).toEqual([120, 115.5]);
  });
  it("finds the paper of a board although the drawing names the wrong part", () => {
    const all = stacks(file(board("Hard board of interior box", [0, 0]), wrap("Wrapping paper of exterior box", [320, 10])));
    expect(all.map((s) => s.pieces.length)).toEqual([2]);
    expect(all[0]!.name).toBe("Interior box");
  });
  it("leaves a strip that goes around the walls on its own", () => {
    const strip = piece("Wrapping paper of box", [0, 300], rect(640, 70), { x: [200, 320, 520], y: [15, 55], w: 640, h: 70 });
    const all = stacks(file(board("Hard board of box", [0, 0]), strip));
    expect(all.map((s) => [s.name, s.pieces.length])).toEqual([["Hard board of box", 1], ["Wrapping paper of box", 1]]);
  });
});
