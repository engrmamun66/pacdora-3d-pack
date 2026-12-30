import { detectFoldSetup, type DielineGeometry, type FlatDieline, type FoldPart, type Hinge, type Panel, type PartRest, type Vec2 } from "@packaging/dieline-engine";
import { stackPieces, type PieceDrawing } from "@packaging/svg-import";
import { splitSheet, type ImportedLike } from "./split-sheet";
import { layoutStacks, sheetDrawings } from "./split-view";

/**
 * The 3D box of a split template. A rigid box is made of hard boards that are folded and glued to each other by hand, so its file has no
 * single sheet that folds. Here every hard board is folded on its own, and the boards are then put together by what they are: a lid goes
 * on its box, a tray goes on the floor of the cover that closes around it.
 */

/** Usual grey board of rigid boxes, mm. */
export const RIGID_THICKNESS = 2;
/** The paper around the boards in the 3D view, until it has a design. */
export const WRAP_COLOR = "#e4dccd";
/** Space between two boards that lie on each other: the papers between them, and so the surfaces do not flicker. */
const PAPERS = 0.4;
/** Cut lines are drawn with small uncut bridges: ends this close (mm) on one line belong together. */
const BRIDGE = 9;

export interface RigidBox {
  /** The boards, laid out as in the Merged view, with their folds. Only what the 3D view needs is filled in. */
  geo: DielineGeometry;
  thickness: number;
  /** Fold amount (0..1) at which the box stands open: a lid beside its box, a cover not closed yet. */
  openAt: number;
  /** The panel to point at for a piece (by its number in the file, from 0): the biggest one of its board, or of the board a paper lies on. */
  panelOf: ReadonlyMap<number, string>;
  /** Where the papers go: the part of the sheet (mm) each one is, and its place on the boards of `geo`. */
  prints: { side: "outside" | "inside"; x: number; y: number; w: number; h: number; toX: number; toY: number; mirror: "x" | "y" | null; /** The board it lies on. */ board: { x0: number; y0: number; x1: number; y1: number } }[];
  /** Boards and other pieces that are not in the 3D box (yet), by their number in the file (from 0). */
  left: number[];
}

/** One folded board. */
interface Body {
  /** Number of its piece in the file. */
  piece: number;
  group: string;
  panels: { id: string; poly: Vec2[]; holes: Vec2[][] }[];
  folds: { id: string; a: string; b: string; line: readonly [number, number, number, number] }[];
}

type Box = { x0: number; y0: number; x1: number; y1: number; w: number; h: number; cx: number; cy: number };
const boxOf = (pts: readonly Vec2[]): Box => {
  const [xs, ys] = [pts.map((p) => p.x), pts.map((p) => p.y)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
};
const points = (pts: readonly number[], x = 0, y = 0): Vec2[] => Array.from({ length: pts.length / 2 }, (_, i) => ({ x: pts[2 * i]! + x, y: pts[2 * i + 1]! + y }));

type Lines = PieceDrawing["cut"];

/** The open cut lines with their small bridges closed, so that the waste in the corners of a tray comes off its walls. */
export function closeBridges(cut: Lines): Lines {
  const out = cut.filter((l) => l.closed);
  const straight: { axis: 0 | 1; at: number; from: number; to: number }[] = [];
  for (const l of cut) {
    if (l.closed) continue;
    for (let i = 0; i + 3 < l.pts.length; i += 2) {
      const [x1, y1, x2, y2] = l.pts.slice(i, i + 4) as [number, number, number, number];
      if (Math.abs(x1 - x2) < 0.05) straight.push({ axis: 0, at: x1, from: Math.min(y1, y2), to: Math.max(y1, y2) });
      else if (Math.abs(y1 - y2) < 0.05) straight.push({ axis: 1, at: y1, from: Math.min(x1, x2), to: Math.max(x1, x2) });
      else out.push({ closed: false, pts: [x1, y1, x2, y2] });
    }
  }
  const joined: typeof straight = [];
  for (const s of straight.sort((a, b) => a.axis - b.axis || a.at - b.at || a.from - b.from)) {
    const before = joined.find((q) => q.axis === s.axis && Math.abs(q.at - s.at) < 0.1 && s.from - q.to <= BRIDGE);
    if (before) before.to = Math.max(before.to, s.to);
    else joined.push({ ...s });
  }
  for (const s of joined) out.push({ closed: false, pts: s.axis === 0 ? [s.at, s.from, s.at, s.to] : [s.from, s.at, s.to, s.at] });
  return out;
}

/** The boards of one piece, each with its panels. `x`, `y` = where the piece lies on the sheet. A hole counts when the paper over it has it too. */
function boardsOf(piece: PieceDrawing, index: number, x: number, y: number, open: readonly Box[]): Body[] {
  const cut = closeBridges(piece.cut);
  const flat: FlatDieline = { cut, crease: piece.crease, bleed: [], guide: [] };
  const { setup } = detectFoldSetup(flat);
  const id = (panel: string) => `${index + 1}-${panel}`;
  const holes = piece.cut.filter((l) => l.closed).map((l) => points(l.pts, x, y)).filter((h) => open.some((o) => { const b = boxOf(h); return Math.hypot(o.cx - b.cx, o.cy - b.cy) < 4 && Math.abs(o.w - b.w) < 8; }));
  const panels = setup.panels.map((p) => {
    const poly = points(p.polygon, x, y);
    const b = boxOf(poly);
    return { id: id(p.id), poly, holes: holes.filter((h) => { const c = boxOf(h); return c.x0 > b.x0 + 0.5 && c.x1 < b.x1 - 0.5 && c.y0 > b.y0 + 0.5 && c.y1 < b.y1 - 0.5; }) };
  });
  const folds = setup.hinges.map((h) => ({ id: id(h.id), a: id(h.parentId), b: id(h.childId), line: [h.line[0] + x, h.line[1] + y, h.line[2] + x, h.line[3] + y] as const }));
  // A piece can hold several boards: panels that no fold joins.
  const bodies: Body[] = [];
  const seen = new Set<string>();
  for (const first of panels) {
    if (seen.has(first.id)) continue;
    const mine = new Set([first.id]);
    for (let n = 0; n !== mine.size; ) {
      n = mine.size;
      for (const f of folds) if (mine.has(f.a) || mine.has(f.b)) mine.add(f.a).add(f.b);
    }
    mine.forEach((p) => seen.add(p));
    bodies.push({ piece: index, group: piece.group, panels: panels.filter((p) => mine.has(p.id)), folds: folds.filter((f) => mine.has(f.a)) });
  }
  return bodies;
}

const foldsOf = (b: Body, id: string) => b.folds.filter((f) => f.a === id || f.b === id);
const panelOf = (b: Body, id: string) => b.panels.find((p) => p.id === id)!;

interface Tray {
  body: Body;
  /** The bottom, with a wall on every side. */
  floor: string;
  box: Box;
  walls: { id: string; /** Which way it lies from the floor on the sheet. */ side: Vec2; height: number; marked: boolean }[];
  height: number;
}

/** A board with a floor and walls around it. */
function trayOf(body: Body, marks: readonly Vec2[]): Tray | null {
  const hub = body.panels.find((p) => foldsOf(body, p.id).length >= 4);
  if (!hub || body.panels.length !== foldsOf(body, hub.id).length + 1) return null;
  const box = boxOf(hub.poly);
  const walls = body.panels.filter((p) => p !== hub).map((p) => {
    const b = boxOf(p.poly);
    const [dx, dy] = [b.cx - box.cx, b.cy - box.cy];
    const across = Math.abs(dx) / box.w > Math.abs(dy) / box.h;
    const marked = marks.some((m) => m.x > b.x0 && m.x < b.x1 && m.y > b.y0 && m.y < b.y1);
    return { id: p.id, side: across ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) }, height: across ? b.w : b.h, marked };
  });
  return { body, floor: hub.id, box, walls, height: Math.max(...walls.map((w) => w.height)) };
}

/**
 * The walls of most trays are cut as long as the floor, so between two standing boards a corner of one board thickness stays open; the
 * paper around the tray closes it. Here the longer walls are made longer by that much, as other files draw them.
 */
function closeCorners(tray: Tray, t: number) {
  const { box } = tray;
  const along = box.w >= box.h ? "x" : "y";
  for (const w of tray.walls) {
    if ((along === "x") === (w.side.x !== 0)) continue; // a short wall
    const p = panelOf(tray.body, w.id);
    const b = boxOf(p.poly);
    const [from, to, low, high] = along === "x" ? [b.x0, b.x1, box.x0, box.x1] : [b.y0, b.y1, box.y0, box.y1];
    if (Math.abs(from - low) > 0.5 || Math.abs(to - high) > 0.5) return; // drawn longer already
    p.poly = p.poly.map((v) => ({ ...v, [along]: v[along] < from + 0.5 ? v[along] - t : v[along] > to - 0.5 ? v[along] + t : v[along] }));
  }
}

/** A board of panels in a row, joined by parallel folds, in order. */
function rowOf(body: Body): { id: string; box: Box; size: number }[] | null {
  if (body.panels.length < 2 || body.panels.some((p) => foldsOf(body, p.id).length > 2)) return null;
  const upright = body.folds.every((f) => Math.abs(f.line[1] - f.line[3]) < 0.1);
  if (!upright && !body.folds.every((f) => Math.abs(f.line[0] - f.line[2]) < 0.1)) return null;
  return body.panels.map((p) => ({ id: p.id, box: boxOf(p.poly) })).sort((a, b) => (upright ? a.box.cy - b.box.cy : a.box.cx - b.box.cx)).map((p) => ({ ...p, size: upright ? p.box.h : p.box.w }));
}

/** The hinges of a board, turned so that everything hangs off `root`. `step` gives the fold step of a panel from how many folds it is away. */
function hingesFrom(body: Body, root: string, step: (depth: number, id: string) => number): Hinge[] {
  const out: Hinge[] = [];
  const done = new Map([[root, 0]]);
  for (const parentId of done.keys()) {
    for (const f of foldsOf(body, parentId)) {
      const childId = f.a === parentId ? f.b : f.a;
      if (done.has(childId)) continue;
      const depth = done.get(parentId)! + 1;
      done.set(childId, depth);
      out.push({ id: f.id, parentId, childId, a: { x: f.line[0], y: f.line[1] }, b: { x: f.line[2], y: f.line[3] }, foldAngleDeg: 90, foldOrder: step(depth, childId) });
    }
  }
  return out;
}

const turned = (d: Vec2, deg: number): Vec2 => {
  const [c, s] = [Math.round(Math.cos((deg * Math.PI) / 180)), Math.round(Math.sin((deg * Math.PI) / 180))];
  return { x: d.x * c - d.y * s, y: d.x * s + d.y * c };
};
/** How badly a floor of size a fits on b when it is turned. */
const misfit = (a: Box, b: Box, deg: number) => (deg % 180 === 0 ? Math.abs(a.w - b.w) + Math.abs(a.h - b.h) : Math.abs(a.w - b.h) + Math.abs(a.h - b.w));

interface Assembly {
  root: string;
  /** The last fold step before it closes. */
  open: number;
  hinges: Hinge[];
  parts: { root: string; rest: PartRest }[];
  front?: string;
  used: Body[];
}

/** Two trays: the bottom, and the lid that goes over it (or on its rim, when both are as wide). */
function lidOnBox(trays: Tray[], t: number): Assembly | null {
  const lids = trays.filter((q) => /top|lid/i.test(q.body.group));
  const boxes = trays.filter((q) => /bottom|base/i.test(q.body.group));
  const [box, lid] = boxes.length === 1 && lids.length === 1 ? [boxes[0]!, lids[0]!] : [];
  if (!box || !lid) return null;
  const deg = misfit(lid.box, box.box, 90) < misfit(lid.box, box.box, 0) ? 90 : 0;
  const [lw, lh] = deg === 0 ? [lid.box.w, lid.box.h] : [lid.box.h, lid.box.w];
  if (lw < box.box.w - 4 * t || lh < box.box.h - 4 * t) return null;
  const over = lw - box.box.w > t && lh - box.box.h > t;
  const { cx, cy } = box.box;
  return {
    root: box.floor,
    open: 1,
    hinges: [...hingesFrom(box.body, box.floor, () => 1), ...hingesFrom(lid.body, lid.floor, () => 1)],
    parts: [{ root: lid.floor, rest: { onId: box.floor, at: { x: cx, y: cy, z: (over ? Math.max(box.height, lid.height) : box.height + lid.height) + PAPERS }, turn: { x: 180, z: deg }, step: 2, from: { z: lid.height + box.height + 20 } } }],
    used: [box.body, lid.body],
  };
}

/** A tray glued on the back board of a cover that closes around it: spine, top and (often) a flap in front. */
function bookBox(tray: Tray, cover: Body, t: number): Assembly | null {
  const row = rowOf(cover);
  if (!row || row.length < 3 || row.length > 5) return null;
  // The spine stands behind the tray, so it is as high as the tray with its boards; in a cube every panel is, then it is the middle one.
  const middle = (row.length - 1) / 2;
  const off = (i: number) => Math.abs(row[i]!.size - (tray.height + 2.5 * t)) + Math.abs(i - middle) / 10;
  const spine = row.slice(1, -1).map((_, i) => i + 1).reduce((a, b) => (off(b) < off(a) ? b : a));
  if (row[spine]!.size < tray.height || row[spine]!.size > tray.height + 4 * t + 8) return null;
  // The panels next to it are the bottom and the top. The bottom is the one at the end, or the one with the shorter flap.
  const flap = (i: number) => (row[i]?.size ?? 0);
  const bottom = flap(spine + 2) <= flap(spine - 2) ? spine + 1 : spine - 1;
  const floor = row[bottom]!;
  const back = row[spine]!;
  const free: Vec2 = { x: Math.sign(Math.round(floor.box.cx - back.box.cx)), y: Math.sign(Math.round(floor.box.cy - back.box.cy)) };
  // The wall with holes (magnets) looks away from the spine: the flap closes on it.
  const cost = (deg: number) => misfit(tray.box, floor.box, deg) * 10 + (tray.walls.some((w) => w.marked && turned(w.side, deg).x === free.x && turned(w.side, deg).y === free.y) ? 0 : 1) + deg / 1000;
  const deg = [0, 90, 180, 270].reduce((a, b) => (cost(b) < cost(a) ? b : a));
  const [w, h] = deg % 180 === 0 ? [tray.box.w, tray.box.h] : [tray.box.h, tray.box.w];
  if (w > floor.box.w + t || h > floor.box.h + t) return null;
  const front = tray.walls.find((q) => { const s = turned(q.side, deg); return s.x === free.x && s.y === free.y; });
  const spineSide = new Set(row.slice(bottom < spine ? spine : 0, bottom < spine ? undefined : spine + 1).map((p) => p.id));
  return {
    root: floor.id,
    open: 2,
    // The tray stands up, goes on the floor of the open cover, and the cover closes: spine, top, flap. A flap on the bottom itself goes first.
    hinges: [...hingesFrom(tray.body, tray.floor, () => 1), ...hingesFrom(cover, floor.id, (depth, id) => (spineSide.has(id) ? 2 + depth : 3))],
    parts: [{ root: tray.floor, rest: { onId: floor.id, at: { x: floor.box.cx, y: floor.box.cy, z: t + PAPERS }, turn: { z: deg }, step: 2, from: { z: tray.height + 20 } } }],
    ...(front ? { front: front.id } : {}),
    used: [tray.body, cover],
  };
}

/** The 3D box of a split template, or null when its kind of box is not known yet. `pieces` in the order of the file. */
export function rigidBox(pieces: readonly PieceDrawing[], thickness = RIGID_THICKNESS): RigidBox | null {
  const { cells } = layoutStacks(stackPieces(pieces, thickness));
  const bodies: Body[] = [];
  const marks: Vec2[] = [];
  for (const c of cells) {
    const [dx, dy] = [c.x - c.box.x, c.y - c.box.y];
    const papers = c.stack.pieces.filter((q) => q.piece.kind === "outside");
    const open = papers.flatMap((q) => q.piece.cut.filter((l) => l.closed).map((l) => boxOf(points(l.pts, q.x + dx, q.y + dy))).filter((b) => b.w < q.piece.w * 0.8));
    for (const q of c.stack.pieces) {
      if (q.piece.kind !== "board") continue;
      for (const l of q.piece.cut) {
        const b = boxOf(points(l.pts, q.x + dx, q.y + dy));
        if (l.closed && b.w < q.piece.w * 0.3 && b.h < q.piece.h * 0.3) marks.push({ x: b.cx, y: b.cy });
      }
      try {
        bodies.push(...boardsOf(q.piece, pieces.indexOf(q.piece), q.x + dx, q.y + dy, open));
      } catch {
        // A board that cannot be read is left out, like one that has no place.
      }
    }
  }
  const trays = bodies.flatMap((b) => trayOf(b, marks) ?? []);
  const covers = bodies.filter((b) => /cover/i.test(b.group) && !/support|frame/i.test(b.group) && rowOf(b));
  const plan = trays.length === 2 && covers.length === 0 ? lidOnBox(trays, thickness) : trays.length === 1 && covers.length > 0 ? bookBox(trays[0]!, covers.reduce((a, b) => (b.panels.length > a.panels.length ? b : a)), thickness) : null;
  if (!plan) return null;
  for (const q of trays) closeCorners(q, thickness);

  const panels: Panel[] = plan.used.flatMap((b) => b.panels.map((p) => ({ id: p.id, role: "body" as const, label: b.group, polygon: p.poly, printable: true, ...(p.holes.length > 0 ? { holes: p.holes } : {}) })));
  const parts: FoldPart[] = plan.parts.map((p) => ({ rootId: p.root, placement: { mode: "inside" as const }, rest: p.rest }));
  const all = boxOf(panels.flatMap((p) => p.polygon));
  const bounds = { min: { x: all.x0, y: all.y0 }, max: { x: all.x1, y: all.y1 } };
  const geo: DielineGeometry = {
    unit: "mm", templateId: "rigid-box", engineVersion: "rigid", params: {}, unverifiedDefaultsUsed: [],
    foldTree: { rootId: plan.root, panels, hinges: plan.hinges, parts, ...(plan.front ? { frontId: plan.front } : {}) },
    cutLoops: panels.map((p) => ({ points: p.polygon })), slitLines: [], creaseLines: [], glueAreas: [], bleedLoop: [], safeAreas: [], annotations: [], checks: [],
    cutBounds: bounds, bleedBounds: bounds,
  };
  const area = (p: { poly: Vec2[] }) => boxOf(p.poly).w * boxOf(p.poly).h;
  const panelOf = new Map(plan.used.map((b) => [b.piece, b.panels.reduce((x, y) => (area(y) > area(x) ? y : x)).id]));
  // The papers belong to the board they lie on.
  for (const c of cells) {
    const numbers = c.stack.pieces.map((q) => pieces.indexOf(q.piece));
    const board = numbers.find((i) => panelOf.has(i));
    if (board !== undefined) c.stack.pieces.forEach((q, i) => q.piece.kind !== "board" && panelOf.set(numbers[i]!, panelOf.get(board)!));
  }
  const prints: RigidBox["prints"] = cells.flatMap((c) => {
    const board = plan.used.find((b) => c.stack.pieces.some((q) => pieces[b.piece] === q.piece));
    if (!board) return [];
    // The panels of a cover lie in a row, and the papers fit it only that way round: mirror across the row.
    const across = (rowOf(board) ?? []).some((p, i, row) => i > 0 && Math.abs(p.box.cx - row[0]!.box.cx) > 1);
    const { x0, y0, x1, y1 } = boxOf(board.panels.flatMap((p) => p.poly));
    return c.stack.pieces.flatMap((q) => {
      const { kind, x, y, w, h } = q.piece;
      if (kind !== "outside" && kind !== "inside") return [];
      return [{ side: kind, x, y, w, h, toX: q.x + c.x - c.box.x, toY: q.y + c.y - c.box.y, mirror: kind === "outside" ? null : across ? ("y" as const) : ("x" as const), board: { x0, y0, x1, y1 } }];
    });
  });
  const steps = new Set([...plan.hinges.map((h) => h.foldOrder ?? 1), ...plan.parts.map((p) => p.rest.step)]);
  return { geo, thickness, openAt: plan.open / steps.size, panelOf, prints, left: pieces.map((_, i) => i).filter((i) => !panelOf.has(i)) };
}

/** The fold amounts that have a name, for the buttons of the 3D view. */
export const rigidStops = (box: RigidBox) => [{ label: "Flat", at: 0 }, { label: "Open", at: box.openAt }, { label: "Closed", at: 1 }];

/** The 3D box of a template as the pages load it, for the sheet they generated. Null for an ordinary dieline and for boxes that cannot be put together yet. */
export function rigidBoxOf(imported: ImportedLike | null | undefined, sheet: DielineGeometry | null): RigidBox | null {
  const width = (sheet?.params as { width?: unknown } | undefined)?.width;
  if (!imported?.pieces?.length || typeof width !== "number") return null;
  const { flat, pieces, thickness } = splitSheet(imported, sheet!.params as Record<string, unknown>);
  return rigidBox(sheetDrawings(flat, pieces, width), thickness);
}
