import type { FlatDielineData } from "./output";
import type { ImportedDieline, ImportedPath, Role } from "./types";

/**
 * Split templates: a rigid (luxury) box is made of several pieces that are cut on their own and joined by hand, hard boards and the
 * papers glued on them. The drawing holds every piece as a named group, next to each other. There can be any number of them.
 * Here: which groups are pieces, and what a piece's name says about it. How they lie on each other is in stacks.ts.
 */

/** board = hard board; outside = paper glued on its back (it wraps around the edges); inside = paper on the side one sees in the open box. */
export const PIECE_KINDS = ["board", "outside", "inside", "other"] as const;
export type PieceKind = (typeof PIECE_KINDS)[number];

/** One piece of a split template, as stored with it. It owns the paths with ids from `from` up to, not including, `to`. */
export interface DielinePiece {
  name: string;
  kind: PieceKind;
  /** The part of the box it belongs to, e.g. "Cover box": pieces of one group are laid on each other. */
  group: string;
  from: number;
  to: number;
}

/** Only a safety limit, far above any real box. */
export const MAX_PIECES = 60;

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A piece for the browser: instead of path ids, the area of the sheet it was drawn in. */
export interface SheetPiece {
  name: string;
  kind: PieceKind;
  group: string;
  area: Area;
}

/** What a piece is, from its name: "Hard board paper of cover box", "Inside - Wrapping paper of interior box". */
export function pieceKind(name: string): PieceKind {
  if (/wrap|connection|face ?paper|lining/i.test(name)) return /inside|lining/i.test(name) ? "inside" : "outside";
  if (/board|shell/i.test(name)) return "board";
  return "other";
}

const sentence = (s: string) => {
  const t = s.replace(/[\s_-]+/g, " ").trim().toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/**
 * The part of the box a piece belongs to, from its name: "Outside - Wrapping paper of cover box" -> "Cover box",
 * "Left - Hard board paper side panel" -> "Left side panel". A name that says nothing about it belongs to the part before it.
 */
export function pieceGroup(name: string, before = "Box"): string {
  const side = /^\s*(left|right|front|back|top|bottom)\s*-\s*/i.exec(name);
  const rest = name.slice(side?.[0].length ?? 0).replace(/^\s*(outside|inside)\s*-\s*/i, "");
  const what = /^.*\bof\s+(?:the\s+)?(.+)$/i.exec(rest)?.[1] ?? rest.replace(/^(?:hard ?board|wrapping|connection)(?:\s+paper)?\b/i, "").replace(/\s+paper\s*$/i, "");
  if (!what.trim()) return before;
  return sentence(side && !/^(back|top|bottom)$/i.test(side[1]!) ? `${side[1]} ${what}` : what).slice(0, 60);
}

const areaOf = (paths: readonly { pts: readonly number[] }[]): Area | null => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of paths) {
    for (let i = 0; i + 1 < p.pts.length; i += 2) {
      x0 = Math.min(x0, p.pts[i]!);
      x1 = Math.max(x1, p.pts[i]!);
      y0 = Math.min(y0, p.pts[i + 1]!);
      y1 = Math.max(y1, p.pts[i + 1]!);
    }
  }
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
};

const apart = (a: Area, b: Area) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

const used = (d: ImportedDieline, roles: Record<string, Role>) => d.paths.filter((p) => p.id !== undefined && (roles[p.style] ?? "ignore") !== "ignore");

const inRange = (paths: readonly ImportedPath[], r: { from: number; to: number }) => paths.filter((p) => p.id! >= r.from && p.id! < r.to);

/**
 * The area of every piece, or null when these ranges are not the pieces of this drawing: every piece needs a closed cut outline of its own,
 * the pieces lie next to each other, and no cut line is left over.
 */
function areasOf(d: ImportedDieline, roles: Record<string, Role>, ranges: readonly { from: number; to: number }[]): Area[] | null {
  if (ranges.length < 2 || ranges.length > MAX_PIECES) return null;
  const paths = used(d, roles);
  const areas: Area[] = [];
  let cuts = 0;
  for (const r of ranges) {
    const own = inRange(paths, r);
    const area = areaOf(own);
    if (!area || !own.some((p) => p.closed && roles[p.style] === "cut") || areas.some((a) => !apart(a, area))) return null;
    cuts += own.filter((p) => roles[p.style] === "cut").length;
    areas.push(area);
  }
  return cuts === paths.filter((p) => roles[p.style] === "cut").length ? areas : null;
}

/** The pieces of a drawing whose named groups are pieces, in the order of the file; an empty list for an ordinary drawing. */
export function findPieces(d: ImportedDieline, roles: Record<string, Role>): DielinePiece[] {
  const paths = used(d, roles);
  const groups = (d.groups ?? []).filter((g) => inRange(paths, g).length > 0);
  // The pieces may sit together in one outer group (a layer), so go down until there is more than one.
  for (let depth = 0; depth <= Math.max(0, ...groups.map((g) => g.depth)); depth++) {
    const level = groups.filter((g) => g.depth === depth);
    if (level.length < 2) continue;
    if (!areasOf(d, roles, level)) return [];
    let before: string | undefined;
    return level.map((g) => {
      const name = g.label.replace(/^knife-/, "").trim().slice(0, 120) || "Piece";
      before = pieceGroup(name, before);
      return { name, kind: pieceKind(name), group: before, from: g.from, to: g.to };
    });
  }
  return [];
}

/** Do the names say that this is a box of boards and papers? Two groups called "Lid" and "Base" are an ordinary carton in two parts. */
export const looksSplit = (pieces: readonly DielinePiece[]): boolean => pieces.some((p) => p.kind !== "other");

/** The stored pieces of a split template for the browser, or null when they do not fit the drawing. */
export function sheetPieces(d: ImportedDieline, roles: Record<string, Role>, pieces: readonly DielinePiece[]): SheetPiece[] | null {
  const areas = areasOf(d, roles, pieces);
  return areas && pieces.map((p, i) => ({ name: p.name, kind: p.kind, group: p.group, area: areas[i]! }));
}

/** The lines of one piece, in millimetres from the top left corner of its cut outline. */
export interface PieceDrawing extends SheetPiece {
  /** Size of the cut outline. */
  w: number;
  h: number;
  /** Where that corner is on the sheet. */
  x: number;
  y: number;
  cut: { pts: number[]; closed: boolean }[];
  crease: { pts: number[]; closed: boolean }[];
  bleed: { pts: number[]; closed: boolean }[];
}

type Line = { readonly pts: readonly number[]; readonly closed: boolean };

/** Sort the lines of the sheet back into its pieces. */
export function pieceDrawings(flat: { [K in keyof Pick<FlatDielineData, "cut" | "crease" | "bleed">]: readonly Line[] }, pieces: readonly SheetPiece[]): PieceDrawing[] {
  return pieces.map((p) => {
    const { x, y, w, h } = p.area;
    const mine = (lines: readonly Line[]) => lines.filter((l) => l.pts[0]! >= x - 0.01 && l.pts[0]! <= x + w + 0.01 && l.pts[1]! >= y - 0.01 && l.pts[1]! <= y + h + 0.01);
    const cut = mine(flat.cut);
    const box = areaOf(cut) ?? p.area;
    const local = (lines: readonly Line[]) => lines.map((l) => ({ closed: l.closed, pts: l.pts.map((v, i) => v - (i % 2 ? box.y : box.x)) }));
    return { ...p, x: box.x, y: box.y, w: box.w, h: box.h, cut: local(cut), crease: local(mine(flat.crease)), bleed: local(mine(flat.bleed)) };
  });
}
