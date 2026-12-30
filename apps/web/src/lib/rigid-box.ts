import { validateFoldSetup, type DielineGeometry, type FoldPart, type FoldPartSpec, type FoldSetup, type Hinge, type Panel } from "@packaging/dieline-engine";
import { pieceDrawings, type FlatDielineData, type PieceDrawing } from "@packaging/svg-import";
import { boardAt, boardBox, boxOf, layBoards, readBoards, type Board, type BoardLayout, type PieceBoards } from "./rigid-boards";
import { closeCorners } from "./rigid-corners";
import { biggest, planBox, rowOf, type RigidPlan } from "./rigid-plan";
import { pieceRoots, restOf } from "./rigid-seat";
import { splitPlanOf, splitSheet, type ImportedLike } from "./split-sheet";
import { sheetDrawings } from "./split-view";

export { closeBridges } from "./rigid-boards";

/**
 * The 3D box of a split template. A rigid box is made of hard boards that are folded and glued to each other by hand, so its file has no
 * single sheet that folds. Here every hard board is folded on its own (rigid-boards.ts), and the boards are then put together: by what
 * they are (rigid-plan.ts), or as the admin set it up. Both are a fold setup whose parts have a seat (rigid-seat.ts).
 */

/** Usual grey board of rigid boxes, mm. */
export const RIGID_THICKNESS = 2;
/** The paper around the boards in the 3D view, until it has a design. */
export const WRAP_COLOR = "#e4dccd";

export interface RigidBox {
  /** The boards, laid out as in the Merged view, with their folds. Only what the 3D view needs is filled in. */
  geo: DielineGeometry;
  thickness: number;
  /** Fold amount (0..1) at which the box stands open: a lid beside its box, a cover not closed yet. 0 = it has no such moment. */
  openAt: number;
  /** The panel to point at for a piece (by its number in the file, from 0): the biggest one of its board, or of the board a paper lies on. */
  panelOf: ReadonlyMap<number, string>;
  /** Where the papers go: the part of the sheet (mm) each one is, and its place on the boards of `geo`. */
  prints: { side: "outside" | "inside"; x: number; y: number; w: number; h: number; toX: number; toY: number; mirror: "x" | "y" | null; /** The board it lies on. */ board: { x0: number; y0: number; x1: number; y1: number } }[];
  /** Boards and other pieces that are not in the 3D box, by their number in the file (from 0). */
  left: number[];
  /** How the boards fold and where they go, with every board of the drawing in it. */
  setup: FoldSetup;
  /** Who said so: the admin, or the system because it knows this kind of box. "loose" = it does not, so the boards only fold where they lie. */
  by: "admin" | "system" | "loose";
}

/** A box at the size of its file: the slow part of it, and the same for every other size. */
export interface DrawnBox {
  thickness: number;
  read: readonly (PieceBoards | null)[];
  plan: RigidPlan | null;
}
export function drawnBox(pieces: readonly PieceDrawing[], thickness = RIGID_THICKNESS): DrawnBox {
  const read = readBoards(pieces);
  return { thickness, read, plan: planBox(layBoards(pieces, thickness, read), pieces, thickness) };
}

export interface RigidOptions {
  /** What the admin set up. It is not used when it does not belong to these boards (any more). */
  setup?: FoldSetup | null | undefined;
  /** The box at the size of the file, and where the points of its pieces went (x, y, x, y..., from the corner of the piece; no `move` = nowhere). Absent = `pieces` are as the file has them, and the box is worked out here. */
  drawn?: { box: DrawnBox; move?: (piece: number, pts: readonly number[]) => number[] } | undefined;
}

const pair = (a: string, b: string) => (a < b ? `${a} ${b}` : `${b} ${a}`);

/** Is this a setup of the boards of this box? Its panels and fold lines have the same names. */
export const setupFits = (own: FoldSetup, plan: FoldSetup): boolean => {
  const [panels, folds] = [new Set(plan.panels.map((p) => p.id)), new Set(plan.hinges.map((h) => pair(h.parentId, h.childId)))];
  return own.panels.length === panels.size && own.panels.every((p) => panels.has(p.id)) && own.hinges.length === folds.size && own.hinges.every((h) => folds.has(pair(h.parentId, h.childId)));
};

/** The fold steps in use (hinges and moves), and the moment the last board is in its place but the box is still open. */
function openAtOf(hinges: readonly Hinge[], parts: readonly FoldPart[]): number {
  const moves = parts.flatMap((p) => (p.rest?.from && Object.values(p.rest.from).some(Boolean) ? [p.rest.step] : []));
  if (moves.length === 0) return 0;
  const steps = [...new Set([...hinges.flatMap((h) => [...(h.earlier ?? []).map((f) => f.order), h.foldOrder ?? 1]), ...parts.flatMap((p) => p.rest?.step ?? [])])].sort((a, b) => a - b);
  const last = steps.indexOf(Math.max(...moves));
  return (last < steps.length - 1 ? last + 1 : last) / steps.length;
}

/** The 3D box of a split template. Null when the drawing has no hard board that can be read. `pieces` in the order of the file. */
export function rigidBox(pieces: readonly PieceDrawing[], thickness = RIGID_THICKNESS, { setup: own, drawn }: RigidOptions = {}): RigidBox | null {
  const { read, plan } = drawn?.box ?? drawnBox(pieces, thickness);
  if (!plan) return null;
  const move = drawn?.move ?? ((_: number, pts: readonly number[]) => [...pts]);
  const layout = layBoards(pieces, thickness, read.map((r, i) => r && { panels: r.panels.map((p) => ({ ...p, polygon: move(i, p.polygon) })), folds: r.folds.map((f) => ({ ...f, line: move(i, f.line) })) }));
  const boards = plan.boards.map((b) => boardAt(b, layout, pieces, thickness, (paper, p) => { const [x, y] = move(paper, [p.x, p.y]) as [number, number]; return { x, y }; }));
  const onBoard = new Map(boards.flatMap((b) => b.panels.map((p) => [p.id, { board: b, panel: p }] as const)));
  const lines = new Map(boards.flatMap((b) => b.folds.map((f) => [pair(f.a, f.b), f.line] as const)));

  const admin = own && setupFits(own, plan.setup) && validateFoldSetup(own).length === 0 ? own : null;
  const chosen = admin ?? plan.setup;
  const folds = chosen.hinges.map((h) => ({ ...h, line: lines.get(pair(h.parentId, h.childId))! }));
  const hingeOf = (h: (typeof folds)[number]): Hinge => ({ id: h.id, parentId: h.parentId, childId: h.childId, a: { x: h.line[0], y: h.line[1] }, b: { x: h.line[2], y: h.line[3] }, foldAngleDeg: h.angleDeg, foldOrder: h.order, ...(h.earlier ? { earlier: h.earlier } : {}) });
  closeCorners(boards.flatMap((b) => b.panels), folds.map(hingeOf), thickness);
  const setup: FoldSetup = {
    ...chosen,
    panels: chosen.panels.map((p) => ({ ...p, polygon: onBoard.get(p.id)!.panel.poly.flatMap((v) => [v.x, v.y]) })),
    hinges: folds,
  };
  const parts = setup.parts ?? [];
  const roots = pieceRoots(setup as unknown as Parameters<typeof pieceRoots>[0]);
  const hidden = new Set(parts.filter((p) => p.seat?.level === "hidden").map((p) => p.rootId));
  const shown = (panelId: string) => !hidden.has(roots.get(panelId)!);
  const panels: Panel[] = setup.panels.filter((p) => shown(p.id)).map((p) => {
    const { board, panel } = onBoard.get(p.id)!;
    return { id: p.id, role: p.role, label: board.group, polygon: panel.poly, printable: true, ...(panel.holes.length > 0 ? { holes: panel.holes } : {}) };
  });
  const hinges = folds.filter((h) => shown(h.childId)).map(hingeOf);
  const tree = { panels, hinges };
  const seat = (p: FoldPartSpec) => p.seat ?? { onId: setup.rootId, level: "stay" as const, step: 1 };
  const seated: FoldPart[] = parts.filter((p) => !hidden.has(p.rootId)).map((p) => ({ rootId: p.rootId, placement: { mode: "inside" as const }, rest: restOf(tree, roots, p.rootId, seat(p), thickness) }));

  const all = boxOf(panels.flatMap((p) => p.polygon));
  const bounds = { min: { x: all.x0, y: all.y0 }, max: { x: all.x1, y: all.y1 } };
  const geo: DielineGeometry = {
    unit: "mm", templateId: "rigid-box", engineVersion: "rigid", params: {}, unverifiedDefaultsUsed: [],
    foldTree: {
      rootId: setup.rootId, panels, hinges, parts: seated,
      ...(setup.groundId && shown(setup.groundId) ? { groundId: setup.groundId } : {}),
      ...(setup.frontId && shown(setup.frontId) ? { frontId: setup.frontId } : {}),
      ...(setup.turnWhileFolding === false ? { turnWhileFolding: false } : {}),
    },
    cutLoops: panels.map((p) => ({ points: p.polygon })), slitLines: [], creaseLines: [], glueAreas: [], bleedLoop: [], safeAreas: [], annotations: [], checks: [],
    cutBounds: bounds, bleedBounds: bounds,
  };
  const used = boards.map((b) => ({ ...b, panels: b.panels.filter((p) => shown(p.id)) })).filter((b) => b.panels.length > 0);
  const { panelOf, prints } = papersOn(layout, pieces, used);
  return { geo, thickness, openAt: openAtOf(hinges, seated), panelOf, prints, left: pieces.map((_, i) => i).filter((i) => !panelOf.has(i)), setup, by: admin ? "admin" : plan.known ? "system" : "loose" };
}

/** Which panel stands for each piece, and where the papers go on the boards. */
function papersOn({ cells }: BoardLayout, pieces: readonly PieceDrawing[], used: readonly Board[]): Pick<RigidBox, "panelOf" | "prints"> {
  const panelOf = new Map<number, string>();
  for (const b of used) {
    for (const piece of new Set(b.panels.map((p) => p.piece))) if (!panelOf.has(piece)) panelOf.set(piece, biggest({ ...b, panels: b.panels.filter((p) => p.piece === piece) }).id);
  }
  const prints: RigidBox["prints"] = [];
  for (const c of cells) {
    const numbers = c.stack.pieces.map((q) => pieces.indexOf(q.piece));
    const outside = numbers.find((i) => pieces[i]!.kind === "outside");
    const lying = used.map((b) => ({ ...b, panels: b.panels.filter((p) => (b.on ? b.on.paper === outside : numbers.includes(p.piece))) })).filter((b) => b.panels.length > 0);
    if (lying.length === 0) continue;
    const under = lying.reduce((a, b) => (b.panels.length > a.panels.length ? b : a));
    const stands = biggest(under).id;
    numbers.forEach((i) => pieces[i]!.kind !== "board" && panelOf.set(i, stands));
    // The panels of a cover lie in a row, and the papers fit it only that way round: mirror across the row.
    const across = (rowOf(under) ?? []).some((p, i, row) => i > 0 && Math.abs(p.box.cx - row[0]!.box.cx) > 1);
    const { x0, y0, x1, y1 } = boardBox({ group: "", folds: [], panels: lying.flatMap((b) => b.panels) });
    for (const q of c.stack.pieces) {
      const { kind, x, y, w, h } = q.piece;
      if (kind !== "outside" && kind !== "inside") continue;
      prints.push({ side: kind, x, y, w, h, toX: q.x + c.x - c.box.x, toY: q.y + c.y - c.box.y, mirror: kind === "outside" ? null : across ? "y" : "x", board: { x0, y0, x1, y1 } });
    }
  }
  return { panelOf, prints };
}

/** The fold amounts that have a name, for the buttons of the 3D view. */
export const rigidStops = (box: RigidBox) => [{ label: "Flat", at: 0 }, ...(box.openAt > 0 ? [{ label: "Open", at: box.openAt }] : []), { label: "Closed", at: 1 }];

const drawnBoxes = new WeakMap<object, DrawnBox>();
/** The box of a template at the size of its file, made once. */
export function drawnBoxOf(imported: ImportedLike): DrawnBox {
  const pieces = imported.pieces!;
  let box = drawnBoxes.get(pieces);
  if (!box) drawnBoxes.set(pieces, (box = drawnBox(pieceDrawings(imported.flat as FlatDielineData, pieces), splitPlanOf(imported)?.size.thickness)));
  return box;
}

/** The 3D box of a template as the pages load it, for the sheet they generated. Null for an ordinary dieline and for a drawing without hard boards. */
export function rigidBoxOf(imported: ImportedLike | null | undefined, sheet: DielineGeometry | null): RigidBox | null {
  const width = (sheet?.params as { width?: unknown } | undefined)?.width;
  if (!imported?.pieces?.length || typeof width !== "number") return null;
  const { flat, pieces, thickness, moves } = splitSheet(imported, sheet!.params as Record<string, unknown>);
  const drawings = sheetDrawings(flat, pieces, width);
  // The sheet of a box that has one size only can still be scaled as a whole.
  const scale = moves ? 1 : drawings[0]!.w / imported.pieces[0]!.area.w;
  const move = (piece: number, pts: readonly number[]) => (moves ? moves[piece]!(pts) : pts.map((v) => v * scale));
  return rigidBox(drawings, thickness, { setup: imported.assembly, drawn: { box: drawnBoxOf(imported), move } });
}
