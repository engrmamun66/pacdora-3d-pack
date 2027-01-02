import { hasPieceMoves, pieceBoxes, pieceRoots, restOf, validateFoldSetup, type DielineGeometry, type FoldPart, type FoldPartSpec, type FoldSetup, type Hinge, type Panel, type PieceMove, type Vec2 } from "@packaging/dieline-engine";
import { pieceDrawings, type FlatDielineData, type PieceDrawing } from "@packaging/svg-import";
import { spreadPieces } from "./piece-drag";
import { boardAt, boardBox, boxOf, foldsOf, layBoards, panelIn, points, readBoards, type Board, type BoardLayout, type PieceBoards } from "./rigid-boards";
import { closeCorners, foldDepth } from "./rigid-corners";
import { biggest, PAPERS, planBox, rowOf, type RigidPlan } from "./rigid-plan";
import { splitPlanOf, splitSheet, type ImportedLike } from "./split-sheet";
import { sheetDrawings } from "./split-view";

export { closeBridges } from "./rigid-boards";

/**
 * The 3D box of a split template. A rigid box is made of hard boards that are folded and glued to each other by hand, so its file has no
 * single sheet that folds. Here every hard board is folded on its own (rigid-boards.ts), and the boards are then put together: by what
 * they are (rigid-plan.ts), or as the admin set it up. Both are a fold setup whose parts have a seat (seat.ts of the engine).
 */

/** Usual grey board of rigid boxes, mm. */
export const RIGID_THICKNESS = 2;

export interface RigidBox {
  /** The boards, laid out as in the Merged view or where the admin moved them, with their folds. Only what the 3D view needs is filled in. */
  geo: DielineGeometry;
  thickness: number;
  /** Fold amount (0..1) at which the box stands open: a lid beside its box, a cover not closed yet. 0 = it has no such moment. */
  openAt: number;
  /** The panel to point at for a piece (by its number in the file, from 0): the biggest one of its board, or of the board a paper lies on. */
  panelOf: ReadonlyMap<number, string>;
  /** Where the papers go: the part of the sheet (mm) each one is, and its place on the boards of `geo`. */
  prints: { side: "outside" | "inside"; x: number; y: number; w: number; h: number; toX: number; toY: number; mirror: "x" | "y" | null; /** The board it lies on. */ board: { x0: number; y0: number; x1: number; y1: number }; /** The board was moved and can lie close to another one: nothing of the paper is painted beside it. */ alone?: true; /** Half of a paper that joins two boxes from outside (`joinsOn`), as it is drawn or upside down; `board` is the wall it covers. */ joins?: "upright" | "turned" }[];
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
  const foldOf = new Map(boards.flatMap((b) => b.folds.map((f) => [pair(f.a, f.b), f] as const)));

  const admin = own && setupFits(own, plan.setup) && validateFoldSetup(own).length === 0 ? own : null;
  const chosen = admin ?? plan.setup;
  let folds = chosen.hinges.map((h) => ({ ...h, line: foldOf.get(pair(h.parentId, h.childId))!.line }));
  const hingeOf = (h: (typeof folds)[number]): Hinge => {
    const own: Hinge = { id: h.id, parentId: h.parentId, childId: h.childId, a: { x: h.line[0], y: h.line[1] }, b: { x: h.line[2], y: h.line[3] }, foldAngleDeg: h.angleDeg, foldOrder: h.order, ...(h.earlier ? { earlier: h.earlier } : {}) };
    const depth = foldOf.get(pair(h.parentId, h.childId))!.inside ? 0 : foldDepth(own, thickness);
    return depth ? { ...own, depth } : own;
  };
  const over = closeCorners(boards.flatMap((b) => b.panels), folds.map(hingeOf), thickness);
  const moved = movedParts(chosen, new Map([...onBoard].map(([id, { panel }]) => [id, panel.poly])));
  if (moved) {
    const by = (id: string, p: Vec2): Vec2 => { const d = moved(id); return { x: p.x + d.x, y: p.y + d.y }; };
    for (const { panels: own } of boards) for (const p of own) [p.poly, p.holes] = [p.poly.map((v) => by(p.id, v)), p.holes.map((h) => h.map((v) => by(p.id, v)))];
    folds = folds.map((h) => { const d = moved(h.childId); return { ...h, line: [h.line[0] + d.x, h.line[1] + d.y, h.line[2] + d.x, h.line[3] + d.y] as const }; });
  }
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
    return { id: p.id, role: p.role, label: board.group, polygon: panel.poly, printable: true, ...(panel.holes.length > 0 ? { holes: panel.holes } : {}), ...(panel.inset ? { inset: panel.inset } : {}) };
  });
  const hinges = folds.filter((h) => shown(h.childId)).map(hingeOf);
  const cut = (p: Panel, axis: "x" | "y") => { const end = Math.max(...p.polygon.map((v) => v[axis])); return p.polygon.map((v) => (end - v[axis] < 0.05 ? { ...v, [axis]: v[axis] - thickness } : v)); };
  const tree = { panels: panels.map((p) => { const axis = over.get(p.id); return axis ? { ...p, polygon: cut(p, axis) } : p; }), hinges };
  const seat = (p: FoldPartSpec) => p.seat ?? { onId: setup.rootId, level: "stay" as const, step: 1 };
  const seated: FoldPart[] = parts.filter((p) => !hidden.has(p.rootId)).map((p) => ({ rootId: p.rootId, placement: { mode: "inside" as const }, rest: restOf(tree, roots, p.rootId, seat(p), { thickness, clear: PAPERS, onEdges: true }) }));

  const all = boxOf(panels.flatMap((p) => p.polygon));
  const bounds = { min: { x: all.x0, y: all.y0 }, max: { x: all.x1, y: all.y1 } };
  const geo: DielineGeometry = {
    unit: "mm", templateId: "rigid-box", engineVersion: "rigid", params: {}, unverifiedDefaultsUsed: [],
    foldTree: {
      rootId: setup.rootId, panels, hinges, parts: seated,
      ...(setup.groundId && shown(setup.groundId) ? { groundId: setup.groundId } : {}),
      ...(setup.frontId && shown(setup.frontId) ? { frontId: setup.frontId } : {}),
      ...(setup.turnWhileFolding === false ? { turnWhileFolding: false } : {}),
      ...(setup.lift ? { lift: setup.lift } : {}),
    },
    cutLoops: panels.map((p) => ({ points: p.polygon })), slitLines: [], creaseLines: [], glueAreas: [], bleedLoop: [], safeAreas: [], annotations: [], checks: [],
    cutBounds: bounds, bleedBounds: bounds,
  };
  const used = boards.map((b) => ({ ...b, panels: b.panels.filter((p) => shown(p.id)) })).filter((b) => b.panels.length > 0);
  const { panelOf, prints } = papersOn(layout, pieces, used, moved);
  return { geo, thickness, openAt: openAtOf(hinges, seated), panelOf, prints, left: pieces.map((_, i) => i).filter((i) => !panelOf.has(i)), setup, by: admin ? "admin" : plan.known ? "system" : "loose" };
}

/** How far a panel is from where the layout has it, or null when the admin moved no part. `polys` = the panels as laid out now, at the size that was asked for. */
function movedParts(setup: FoldSetup, polys: ReadonlyMap<string, readonly Vec2[]>): ((panelId: string) => PieceMove) | null {
  if (!hasPieceMoves(setup)) return null;
  const roots = pieceRoots(setup as unknown as Parameters<typeof pieceRoots>[0]);
  const parts = [setup.rootId, ...(setup.parts ?? []).map((p) => p.rootId)];
  const now = parts.map((root) => boxOf(setup.panels.filter((p) => roots.get(p.id) === root).flatMap((p) => polys.get(p.id)!)));
  // The panels of the setup lie where the admin put them, at the size of the file.
  const to = spreadPieces(pieceBoxes(setup), now);
  const by = new Map(parts.map((root, i) => [root, { x: to[i]!.x - now[i]!.x0, y: to[i]!.y - now[i]!.y0 }]));
  return (id) => by.get(roots.get(id)!)!;
}

/** Which panel stands for each piece, and where the papers go on the boards. `moved` = how far a panel is from where the layout has it. */
function papersOn({ cells }: BoardLayout, pieces: readonly PieceDrawing[], used: readonly Board[], moved: ((panelId: string) => PieceMove) | null): Pick<RigidBox, "panelOf" | "prints"> {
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
    // Parts on one paper that were moved each take their own piece of it along.
    const spots = new Map<string, { by: PieceMove; panels: Board["panels"] }>();
    for (const p of lying.flatMap((b) => b.panels)) {
      const by = moved?.(p.id) ?? { x: 0, y: 0 };
      const key = `${by.x.toFixed(3)} ${by.y.toFixed(3)}`;
      spots.set(key, { by, panels: [...(spots.get(key)?.panels ?? []), p] });
    }
    for (const { by, panels } of spots.values()) {
      const { x0, y0, x1, y1 } = boardBox({ group: "", folds: [], panels });
      for (const q of c.stack.pieces) {
        const { kind, x, y, w, h } = q.piece;
        if (kind !== "outside" && kind !== "inside") continue;
        prints.push({ side: kind, x, y, w, h, toX: q.x + c.x - c.box.x + by.x, toY: q.y + c.y - c.box.y + by.y, mirror: kind === "outside" ? null : across ? "y" : "x", board: { x0, y0, x1, y1 }, ...(moved ? { alone: true as const } : {}) });
      }
    }
  }
  for (const { piece, halves } of joinsOn(pieces, used, prints)) {
    panelOf.set(piece, halves[0].wall);
    prints.push(...halves.map(({ print }) => ({ ...print, ...(moved ? { alone: true as const } : {}) })));
  }
  return { panelOf, prints };
}

/** What covers a board is painted this far (mm) past its edges: the cut edges take their colour from there. */
export const OVER_EDGE = 1;

/** A paper that joins two walls is as big as they are, to this many mm. */
const JOIN_FITS = 3;

/**
 * Papers on no board that join a box and its lid from outside: folded once, where the two meet, with one half over a wall of each. The
 * papers around the boards end short on those two walls. The upper half goes on the lid.
 */
function joinsOn(pieces: readonly PieceDrawing[], used: readonly Board[], prints: RigidBox["prints"]): { piece: number; halves: [Half, Half] }[] {
  const papers = prints.filter((p) => p.side === "outside");
  const walls = used.flatMap((b) => b.panels.flatMap((p) => {
    const [fold, ...more] = foldsOf(b, p.id);
    if (!fold || more.length > 0 || Math.abs(fold.line[1] - fold.line[3]) > 0.05) return [];
    const box = boxOf(p.poly);
    const short = !papers.some((q) => box.cx > q.toX && box.cx < q.toX + q.w && box.y0 > q.toY - 1 && box.y1 < q.toY + q.h + 1);
    const floor = boxOf(panelIn(b, fold.a === p.id ? fold.b : fold.a).poly); // the fold lines do not move along with the panels
    return short ? [{ id: p.id, lid: /top|lid/i.test(b.group), box, rimBelow: box.cy > floor.cy }] : [];
  }));
  return pieces.flatMap((piece, i) => {
    if (piece.kind !== "outside" || papers.some((p) => p.x === piece.x && p.y === piece.y)) return [];
    const folds = piece.crease.flatMap((l) => points(l.pts));
    const at = folds[0]?.y;
    if (at === undefined || folds.some((p) => Math.abs(p.y - at) > 0.05)) return [];
    const half = (upper: boolean): Half | null => {
      const wall = walls.find((w) => w.lid === upper && Math.abs(w.box.w - piece.w) < JOIN_FITS && Math.abs(w.box.h - (upper ? at : piece.h - at)) < JOIN_FITS);
      if (!wall) return null;
      const { x0, y0, x1, y1 } = wall.box;
      // As much of the sheet as the wall is big (the paper ends a hair before its edges), and over the edges that are cut.
      const [w, h] = [wall.box.w + 2 * OVER_EDGE, wall.box.h + OVER_EDGE];
      return {
        wall: wall.id,
        print: {
          side: "outside", x: piece.x + (piece.w - w) / 2, y: piece.y + (upper ? at + OVER_EDGE - h : at - OVER_EDGE), w, h,
          toX: x0 - OVER_EDGE, toY: wall.rimBelow ? y0 : y0 - OVER_EDGE, mirror: null, board: { x0, y0, x1, y1 }, joins: upper === wall.rimBelow ? "upright" : "turned",
        },
      };
    };
    const [lid, box] = [half(true), half(false)];
    return lid && box ? [{ piece: i, halves: [lid, box] as [Half, Half] }] : [];
  });
}
interface Half {
  /** The panel it covers. */
  wall: string;
  print: RigidBox["prints"][number];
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
