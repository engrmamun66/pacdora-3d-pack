import type { DielineGeometry } from "@packaging/dieline-engine";
import { stackPieces, type PieceDrawing } from "@packaging/svg-import";
import { splitSheet, type ImportedLike } from "./split-sheet";
import { linesPath, sheetDrawings, surfacePath } from "./split-view";

/**
 * What the online design page shows of a split template (a rigid box in separate pieces). The design goes on the papers only, so the hard
 * boards are not shown beside them but laid on them, as in the Merged view. The papers stay where they are on the sheet: a design keeps its
 * place in what is saved, in 3D and in every export.
 */
export interface DesignSheet {
  papers: DesignPaper[];
  /** The hard boards, each on its paper: the corner on the sheet and the cut lines from there. */
  boards: { x: number; y: number; cut: string }[];
  /** Around all papers with their bleed, mm. */
  bounds: { min: Point; max: Point };
  /** The top left corner of the papers: the rulers count from here. */
  zero: Point;
}

export interface DesignPaper {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** SVG paths from the corner of the paper. `surface`: fill it "evenodd". */
  surface: string;
  cut: string;
  crease: string;
  bleed: string;
  /** Where its long fold lines are on the sheet, with both ends: together they make the panels. */
  xs: number[];
  ys: number[];
}

export interface Point {
  x: number;
  y: number;
}
export interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** The long straight fold lines across an axis (0 = the upright ones), from the corner of the piece, with both ends. */
function foldsAt(p: PieceDrawing, axis: 0 | 1): number[] {
  const [length, across] = axis === 0 ? [p.w, p.h] : [p.h, p.w];
  const at = [0, length];
  for (const { pts, closed } of p.crease) {
    const n = pts.length / 2;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const j = (i + 1) % n;
      const a = pts[2 * i + axis]!;
      if (Math.abs(a - pts[2 * j + axis]!) < 0.05 && Math.abs(pts[2 * i + 1 - axis]! - pts[2 * j + 1 - axis]!) >= across * 0.1) at.push(a);
    }
  }
  return at.sort((a, b) => a - b).filter((v, i, all) => i === 0 || v - all[i - 1]! > 0.3);
}

/** Null for an ordinary dieline, and for a box without papers. */
export function designSheetOf(imported: ImportedLike | null | undefined, geo: DielineGeometry | null): DesignSheet | null {
  const width = (geo?.params as { width?: unknown } | undefined)?.width;
  if (!imported?.pieces?.length || typeof width !== "number") return null;
  const { flat, pieces, thickness } = splitSheet(imported, geo!.params as Record<string, unknown>);
  const drawings = sheetDrawings(flat, pieces, width);
  const shown = drawings.filter((p) => p.kind !== "board");
  if (shown.length === 0) return null;
  const papers = shown.map((p): DesignPaper => ({
    name: p.kind === "inside" ? `${p.group}, inside` : p.group,
    x: p.x, y: p.y, w: p.w, h: p.h,
    surface: surfacePath(p), cut: linesPath(p.cut), crease: linesPath(p.crease), bleed: linesPath(p.bleed),
    xs: foldsAt(p, 0).map((v) => v + p.x),
    ys: foldsAt(p, 1).map((v) => v + p.y),
  }));
  const boards = stackPieces(drawings, thickness).flatMap(({ pieces: laid }) => {
    const paper = laid.find((q) => q.piece.kind === "outside");
    return paper ? laid.filter((q) => q.piece.kind === "board").map((q) => ({ x: paper.piece.x + q.x - paper.x, y: paper.piece.y + q.y - paper.y, cut: linesPath(q.piece.cut) })) : [];
  });
  const xs = shown.flatMap((p) => [p.x, p.x + p.w, ...p.bleed.flatMap((l) => l.pts.filter((_, i) => i % 2 === 0).map((v) => v + p.x))]);
  const ys = shown.flatMap((p) => [p.y, p.y + p.h, ...p.bleed.flatMap((l) => l.pts.filter((_, i) => i % 2 === 1).map((v) => v + p.y))]);
  const [min, max] = [(v: number[]) => v.reduce((a, b) => Math.min(a, b)), (v: number[]) => v.reduce((a, b) => Math.max(a, b))];
  return { papers, boards, zero: { x: min(shown.map((p) => p.x)), y: min(shown.map((p) => p.y)) }, bounds: { min: { x: min(xs), y: min(ys) }, max: { x: max(xs), y: max(ys) } } };
}

const boxOf = (p: DesignPaper): Box => ({ minX: p.x, maxX: p.x + p.w, minY: p.y, maxY: p.y + p.h });

/** The paper under a point of the sheet, and its panel there (between the fold lines around the point). */
export function paperAt(sheet: DesignSheet, at: Point): { paper: Box; panel: Box } | null {
  const p = sheet.papers.find((q) => at.x >= q.x && at.x <= q.x + q.w && at.y >= q.y && at.y <= q.y + q.h);
  if (!p) return null;
  const between = (lines: readonly number[], v: number) => {
    const i = Math.max(1, lines.findIndex((l) => l >= v));
    return [lines[i - 1]!, lines[i]!] as const;
  };
  const [minX, maxX] = between(p.xs, at.x);
  const [minY, maxY] = between(p.ys, at.y);
  return { paper: boxOf(p), panel: { minX, maxX, minY, maxY } };
}

/** Where a new text, picture or shape goes: the biggest panel of the outside paper of the lid or cover, else of the biggest paper. */
export function startPanel(sheet: DesignSheet): Box {
  const area = (p: DesignPaper) => p.w * p.h;
  const outer = sheet.papers.filter((p) => !p.name.endsWith(", inside"));
  const all = outer.length > 0 ? outer : sheet.papers;
  const tops = all.filter((p) => /\b(top|lid|cover)\b/i.test(p.name));
  const p = (tops.length > 0 ? tops : all).reduce((a, b) => (area(b) > area(a) ? b : a));
  const widest = (lines: readonly number[]) => {
    let k = 1;
    for (let i = 2; i < lines.length; i++) if (lines[i]! - lines[i - 1]! > lines[k]! - lines[k - 1]! + 0.3) k = i;
    return [lines[k - 1]!, lines[k]!] as const;
  };
  const [minX, maxX] = widest(p.xs);
  const [minY, maxY] = widest(p.ys);
  return { minX, maxX, minY, maxY };
}
