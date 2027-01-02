import type { FlatDieline } from "./imported";
import type { FoldStop, PanelRole, PartPlacement } from "../fold-tree/types";
import { type Construction, validateConstruction } from "./imported-construction";
import { detectFoldSetup as detect } from "./imported-fold-detect";
import { extendFoldLines } from "./imported-heal";
import { HINGE_TOLERANCE, flatSignedArea, segmentOnPolygonEdge } from "./imported-fold-util";
import { boxesOverlap, pieceBoxes, pieceMoveOf } from "./imported-moves";

/**
 * How an imported (flat) dieline folds into 3D. Set up by a super admin (auto-detected
 * first, then corrected by hand). All coordinates are millimetres in the SAME frame as the
 * imported lines (x right, y down), before any width scaling.
 */

export interface FoldPanelSpec {
  readonly id: string;
  /** Shown to the admin, e.g. "Front", "Top lid". */
  readonly label: string;
  readonly role: PanelRole;
  /** True if artwork may be printed on it. */
  readonly printable: boolean;
  /** Outline, x,y,x,y,... (no repeated first point). */
  readonly polygon: readonly number[];
}

export interface FoldHingeSpec {
  readonly id: string;
  /** The panel that stays where it is when this hinge folds. */
  readonly parentId: string;
  /** The panel that swings about the hinge (with everything attached to it). */
  readonly childId: string;
  /** Hinge segment, [x1, y1, x2, y2]. Must lie on an edge of both panels. */
  readonly line: readonly [number, number, number, number];
  /**
   * Fold angle in degrees when the box is closed, -180..180 (not 0).
   * Positive: the child swings toward the inside, printed side stays outside (normal box fold).
   * Negative: the opposite direction.
   */
  readonly angleDeg: number;
  /** 1-based fold step. Steps happen one after another in the animation; equal numbers fold together. */
  readonly order: number;
  /**
   * Folds of the same line in earlier steps, first one first, for a panel that is bent one way and later the other: it goes to
   * each angle in turn (0 = flat again) and to `angleDeg` in step `order`, which is always the last one. Absent = it folds once.
   */
  readonly earlier?: readonly FoldStop[];
}

/** Most folds one line can have in all. */
export const MAX_FOLDS_PER_LINE = 20;

/**
 * A second piece on the same sheet (for example the lid next to the box). Its panels hang
 * off `rootId`; `placement` says where it goes in 3D relative to the main body.
 */
/** How an extra piece's sizes behave on the dieline page. */
export const PART_SIZE_MODES = ["follow", "own", "fixed"] as const;
export type PartSizeMode = (typeof PART_SIZE_MODES)[number];

/**
 * How the sizes of an extra piece relate to the main body:
 *  follow: its base follows the main body's base (keeping the size difference it was drawn with, or a typed fit gap); its height and flaps are its own.
 *  own:    it has its own width, depth, height and flaps, independent of the main body.
 *  fixed:  it only follows the overall scale of the sheet.
 * Absent = follow.
 */
export interface PartSizeLink {
  readonly mode?: PartSizeMode;
  /** follow: pair the base sizes the other way round than guessed (the piece is drawn turned by 90 degrees). */
  readonly swap?: boolean;
}

/** How high a seated part goes, seen from the inside face of the panel it goes to. */
export const SEAT_LEVELS = ["floor", "over", "rim", "around", "beside", "stay", "hidden"] as const;
export type SeatLevel = (typeof SEAT_LEVELS)[number];
/** Along one axis of that panel: which edge (or middle) of the part goes to which edge (or middle) of the panel. in-start, in-end: against a wall there (of the panel, or of a part that goes around it). */
export const SEAT_ALIGNS = ["before", "on-start", "start", "in-start", "start-half", "middle", "end-half", "in-end", "end", "on-end", "after"] as const;
export type SeatAlign = (typeof SEAT_ALIGNS)[number];
export const SEAT_POSES = ["up", "down", "stand"] as const;
export const SEAT_SIDES = ["above", "left", "right", "up", "down"] as const;
export const SEAT_TURNS = [0, 90, 180, 270] as const;
/** The edges of a panel, as it lies on the sheet. */
export const SEAT_EDGES = ["down", "up", "left", "right"] as const;
/** How far a lid can stand open, in degrees. */
export const MAX_LID_OPEN = 120;

/**
 * Where a piece of a box goes that is put together from several pieces (a rigid box, a tray in a sleeve): said in words, so that it holds
 * for every size of the box. It goes there in a fold step of its own.
 */
export interface PartSeat {
  /** The panel of another piece it goes to. */
  readonly onId: string;
  /**
   * floor: it stands on the panel. over: over what stands there, like a lid, as low as it goes. rim: on top of what stands there.
   * around: the panel lies on it (a sleeve pushed over a tray). beside: next to the panel, at the same height.
   * stay: it folds where the sheet has it. hidden: not in the 3D box.
   */
  readonly level: SeatLevel;
  /** Which way it is held once it is folded: as it folds, upside down, or standing on an edge. Absent = as it folds. */
  readonly pose?: (typeof SEAT_POSES)[number];
  /** Turned about its middle, in degrees. Standing: this says which edge is below (0 = the lower one on the sheet). */
  readonly turn?: (typeof SEAT_TURNS)[number];
  /** Standing: turned about the upright, in degrees. */
  readonly face?: (typeof SEAT_TURNS)[number];
  /** From left to right and from top to bottom of the panel, as it lies on the sheet. Absent = middle. */
  readonly x?: SeatAlign;
  readonly y?: SeatAlign;
  /** Moved further, in mm: to the right, to the bottom (of the panel on the sheet), and up. */
  readonly shift?: { readonly x?: number; readonly y?: number; readonly z?: number };
  /** The side it comes from. Absent = above (from the inside of the panel). */
  readonly from?: (typeof SEAT_SIDES)[number];
  /** How far from its place it starts its way in from that side, in mm. Absent = automatic: clear of the piece it goes to. */
  readonly away?: number;
  /** How far it jumps on its way there, in mm. 0 = it slides there without a jump. Absent = automatic. */
  readonly hop?: number;
  /** Which way it jumps: up from the floor (above, the default), or to a side of the sheet. */
  readonly hopTo?: (typeof SEAT_SIDES)[number];
  /** A lid that stands open: on the rim (level "rim"), upside down, and turned up by this about one edge of the panel, in degrees. Absent = closed. */
  readonly open?: number;
  /** The edge of the panel an open lid hangs on. Absent = the lower one on the sheet, which is the back of the box. */
  readonly edge?: (typeof SEAT_EDGES)[number];
  /** The fold step it moves in, counted together with the steps of the fold lines. */
  readonly step: number;
}

/** How far (mm) a whole piece was moved on the sheet, from where the file has it. */
export interface PieceMove {
  readonly x: number;
  readonly y: number;
}

export interface FoldPartSpec {
  /** The panel of this piece that stays flat (like the main `rootId`). */
  readonly rootId: string;
  readonly placement: PartPlacement;
  /** Shown to the admin ("Lid"). Absent = "Part 2", "Part 3"... */
  readonly name?: string;
  /** "after": folds when the piece before it has finished. Absent = by its step numbers, which count across the pieces. */
  readonly timing?: "together" | "after";
  /** How its sizes behave on the dieline page. Absent = follows the main body. */
  readonly link?: PartSizeLink;
  /** Its exact place, in a step of its own. When given, `placement` is not used. */
  readonly seat?: PartSeat;
  /** Where it lies on the sheet, when that is not where the file has it. Its panels and fold lines are at the new place (see imported-moves.ts). */
  readonly at?: PieceMove;
}

export interface FoldSetup {
  /** Base panel of the main body. */
  readonly rootId: string;
  readonly panels: readonly FoldPanelSpec[];
  readonly hinges: readonly FoldHingeSpec[];
  /** Extra pieces (lid, insert...), each with its own base panel. Absent or empty for a single piece. */
  readonly parts?: readonly FoldPartSpec[];
  /** Shown to the admin for the main body ("Box"). Absent = "Main body". */
  readonly mainName?: string;
  /** Like `at` of a part, for the main body. */
  readonly mainAt?: PieceMove;
  /**
   * The panel that lies flat on the ground in 3D, printed side down (the bottom of the box).
   * Absent = automatic.
   */
  readonly groundId?: string;
  /** The panel that faces the viewer in 3D when the box is closed (its front). Absent = automatic. */
  readonly frontId?: string;
  /** How far (mm) the box stands above the floor in 3D (negative = lower). Absent = it rests on the floor. */
  readonly lift?: number;
  /**
   * Whether the box may turn about the vertical while it folds, when its ground panel is not the base. false = the ground
   * panel lies still, the way it lies in the closed box. Absent = true.
   */
  readonly turnWhileFolding?: boolean;
  /** Box settings (thickness, size mode, names of the sizes, flap sizes) the admin set. Absent = guessed. */
  readonly construction?: Construction;
}

/** A carton has a few pieces on one sheet; a rigid box can have a board for every wall. */
export const MAX_FOLD_PARTS = 24;
export const PLACEMENT_MODES = ["closed", "open", "beside", "inside", "auto"] as const;
export const PLACEMENT_SIDES = ["right", "left", "front", "back"] as const;
/** Largest distance or shift (mm) accepted for a part. */
export const MAX_PART_SHIFT_MM = 5000;
/** How far the whole box can be moved up or down from the floor, in mm. */
export const MAX_LIFT_MM = 1000;

/** One fold line of a ring of panels: its two end points (mm, sheet frame) and the two panels it joins. */
export interface FoldRingLine {
  readonly line: readonly [number, number, number, number];
  readonly a: string;
  readonly b: string;
}

/**
 * A ring: panels joined in a circle by fold lines (the petals around a corner, for example). A box cannot fold with every
 * line of a ring in use, so one stays open (a seam). `open` is the line left open now; `lines` are all the lines of the ring
 * (the open one first), and the admin may choose another one to stay open.
 */
export interface FoldRing {
  readonly open: FoldRingLine;
  readonly lines: readonly FoldRingLine[];
}

export interface DetectOptions {
  /** Fold lines (x1, y1, x2, y2 in the sheet frame) that must stay open, as chosen for a ring. */
  readonly openLines?: readonly (readonly number[])[];
  /**
   * Keep every panel: also one that no fold joins to another (it becomes an extra part), and none is taken for a cut-out. For a sheet that
   * holds several boards cut apart from each other.
   */
  readonly everyPanel?: boolean;
}

export interface DetectResult {
  readonly setup: FoldSetup;
  /** The rings found, each with the line that was left open. Absent = none. */
  readonly loops?: readonly FoldRing[];
  /** Plain-language notes for the admin (e.g. "2 fold lines could not be used"). */
  readonly warnings: readonly string[];
}

/** Find panels (regions enclosed by cut and fold lines) and a hinge tree. Never throws on odd input: returns warnings. */
export function detectFoldSetup(flat: FlatDieline, options: DetectOptions = {}): DetectResult {
  // Fold lines that stop short of the outline (or run past it) are made longer or shorter first; the lines are never moved.
  const healed = extendFoldLines(flat);
  const r = detect(healed.flat, options);
  const notes: string[] = [];
  if (healed.extended > 0) notes.push(`${healed.extended} fold line ${healed.extended === 1 ? "end was" : "ends were"} made longer to reach the cut line or another fold (up to ${healed.reach.toFixed(0)} mm). The lines were not moved.`);
  if (healed.trimmed > 0) notes.push(`${healed.trimmed} fold line ${healed.trimmed === 1 ? "end was" : "ends were"} cut back to the cut line, where ${healed.trimmed === 1 ? "it" : "they"} ran past it.`);
  return notes.length > 0 ? { ...r, warnings: [...notes, ...r.warnings] } : r;
}

/** The seat of a part on its own: only words and numbers that are known. */
function seatProblems(seat: PartSeat, who: string): string[] {
  const known = (list: readonly unknown[], v: unknown) => v === undefined || list.includes(v);
  const out: string[] = [];
  if (!(SEAT_LEVELS as readonly string[]).includes(seat.level) || !known(SEAT_POSES, seat.pose) || !known(SEAT_TURNS, seat.turn) || !known(SEAT_TURNS, seat.face) || !known(SEAT_ALIGNS, seat.x) || !known(SEAT_ALIGNS, seat.y) || !known(SEAT_SIDES, seat.from) || !known(SEAT_SIDES, seat.hopTo) || !known(SEAT_EDGES, seat.edge)) {
    out.push(`${who} has a place in the 3D box that is not known.`);
  }
  if (seat.open !== undefined && !(Number.isFinite(seat.open) && seat.open >= 0 && seat.open <= MAX_LID_OPEN)) out.push(`The opening angle of ${who.toLowerCase()} must be between 0 and ${MAX_LID_OPEN} degrees.`);
  if (seat.hop !== undefined && !(Number.isFinite(seat.hop) && seat.hop >= 0 && seat.hop <= MAX_PART_SHIFT_MM)) out.push(`The jump of ${who.toLowerCase()} must be between 0 and ${MAX_PART_SHIFT_MM} mm.`);
  if (seat.away !== undefined && !(Number.isFinite(seat.away) && seat.away > 0 && seat.away <= MAX_PART_SHIFT_MM)) out.push(`The distance ${who.toLowerCase()} comes from must be more than 0 and at most ${MAX_PART_SHIFT_MM} mm.`);
  if (!Number.isInteger(seat.step) || seat.step < 1) out.push(`${who} needs a step that is a whole number of 1 or more.`);
  if ([seat.shift?.x, seat.shift?.y, seat.shift?.z].some((v) => v !== undefined && !(Number.isFinite(v) && Math.abs(v) <= MAX_PART_SHIFT_MM))) out.push(`The shift of ${who.toLowerCase()} must be within ${MAX_PART_SHIFT_MM} mm on each axis.`);
  return out;
}

/** Seated parts go to a panel of another piece, and never round in a circle or to a piece that is not in the box. */
function seatLoops(setup: FoldSetup, byId: ReadonlyMap<string, FoldPanelSpec>, label: (id: string) => string): string[] {
  const seated = (setup.parts ?? []).filter((p) => p.seat && p.seat.level !== "stay" && p.seat.level !== "hidden");
  if (seated.length === 0) return [];
  const up = new Map(setup.hinges.map((h) => [h.childId, h.parentId]));
  const rootOf = (id: string) => {
    let at = id;
    for (let n = 0; up.has(at) && n <= setup.panels.length; n++) at = up.get(at)!;
    return at;
  };
  const out: string[] = [];
  for (const part of seated) {
    const who = `The part with base ${label(part.rootId)}`;
    if (!byId.has(part.seat!.onId)) {
      out.push(`${who} is put on a panel that does not exist.`);
      continue;
    }
    const seen = new Set([part.rootId]);
    for (let at: string | undefined = rootOf(part.seat!.onId); at !== undefined && at !== setup.rootId; ) {
      if (seen.has(at)) {
        out.push(at === part.rootId && seen.size === 1 ? `${who} cannot be put on itself.` : `${who} is put on a part that goes on it again. Put one of them on another part.`);
        break;
      }
      seen.add(at);
      const next = setup.parts!.find((p) => p.rootId === at);
      if (next?.seat?.level === "hidden") {
        out.push(`${who} is put on ${label(at)}, which is not in the 3D box.`);
        break;
      }
      at = !next?.seat ? next?.placement?.relativeTo : next.seat.level !== "stay" ? rootOf(next.seat.onId) : undefined;
    }
  }
  return out;
}

/** Problems that make a setup unusable (empty list = fine). Used on save, server side. */
export function validateFoldSetup(setup: FoldSetup): string[] {
  const problems: string[] = [];
  const panels = setup?.panels ?? [];
  const hinges = setup?.hinges ?? [];
  if (panels.length === 0) return ["The fold setup has no panels."];

  const name = (p: FoldPanelSpec) => (p.label ? `"${p.label}"` : `"${p.id}"`);
  const byId = new Map<string, FoldPanelSpec>();
  const dupPanels = new Set<string>();
  for (const p of panels) {
    if (byId.has(p.id)) dupPanels.add(p.id);
    else byId.set(p.id, p);
  }
  for (const id of dupPanels) problems.push(`Panel id "${id}" is used more than once.`);
  if (!byId.has(setup.rootId)) problems.push(`The root panel "${setup.rootId}" does not exist.`);
  if (setup.groundId !== undefined && !byId.has(setup.groundId)) problems.push(`The ground panel "${setup.groundId}" does not exist.`);
  if (setup.frontId !== undefined && !byId.has(setup.frontId)) problems.push(`The front panel "${setup.frontId}" does not exist.`);
  if (setup.lift !== undefined && !(Number.isFinite(setup.lift) && Math.abs(setup.lift) <= MAX_LIFT_MM)) problems.push(`The height of the box above the floor must be within ${MAX_LIFT_MM} mm.`);

  for (const p of panels) {
    const poly = p.polygon ?? [];
    if (poly.length % 2 !== 0 || poly.length < 6 || !poly.every((v) => Number.isFinite(v))) {
      problems.push(`${name(p)} needs an outline of at least 3 points.`);
    } else if (Math.abs(flatSignedArea(poly)) < 1e-6) {
      problems.push(`${name(p)} has no area.`);
    }
  }

  const hingeIds = new Set<string>();
  const dupHinges = new Set<string>();
  for (const h of hinges) {
    if (hingeIds.has(h.id)) dupHinges.add(h.id);
    hingeIds.add(h.id);
  }
  for (const id of dupHinges) problems.push(`Fold id "${id}" is used more than once.`);

  const label = (id: string) => {
    const p = byId.get(id);
    return p ? name(p) : `"${id}"`;
  };
  const validHinges: FoldHingeSpec[] = [];
  for (const h of hinges) {
    const parent = byId.get(h.parentId);
    const child = byId.get(h.childId);
    if (!parent || !child) {
      problems.push(`Fold "${h.id}" refers to a panel that does not exist (${!parent ? h.parentId : h.childId}).`);
      continue;
    }
    if (parent === child) {
      problems.push(`Fold "${h.id}" joins ${name(parent)} to itself.`);
      continue;
    }
    validHinges.push(h);
    const where = `Fold between ${name(parent)} and ${name(child)}`;
    const earlier = h.earlier ?? [];
    // A line that folds more than once may end flat (0), one that folds once may not: it would never fold.
    if (!Number.isFinite(h.angleDeg) || (h.angleDeg === 0 && earlier.length === 0) || Math.abs(h.angleDeg) > 180) {
      problems.push(`${where} needs an angle between -180 and 180 degrees, not 0.`);
    }
    if (!Number.isInteger(h.order) || h.order < 1) {
      problems.push(`${where} needs a fold step that is a whole number of 1 or more.`);
    }
    if (earlier.length >= MAX_FOLDS_PER_LINE) problems.push(`${where} can fold at most ${MAX_FOLDS_PER_LINE} times.`);
    if (earlier.some((f) => !Number.isFinite(f.angleDeg) || Math.abs(f.angleDeg) > 180)) problems.push(`${where} needs angles between -180 and 180 degrees in all its steps.`);
    if (earlier.some((f, i) => !Number.isInteger(f.order) || f.order < 1 || f.order >= (earlier[i + 1]?.order ?? h.order))) {
      problems.push(`${where} folds more than once, so each time needs a later fold step than the one before.`);
    }
    const line = h.line;
    if (!line || line.length !== 4 || !line.every((v) => Number.isFinite(v))) {
      problems.push(`${where} has no valid fold line.`);
    } else if (Math.hypot(line[2] - line[0], line[3] - line[1]) < 1e-6) {
      problems.push(`${where} has a fold line with no length.`);
    } else if (!segmentOnPolygonEdge(parent.polygon, line, HINGE_TOLERANCE) || !segmentOnPolygonEdge(child.polygon, line, HINGE_TOLERANCE)) {
      problems.push(`${where} does not lie along an edge of both panels.`);
    }
  }

  // The folds must form trees hanging from the base panels: the main one, plus one per extra part.
  const parts = setup.parts ?? [];
  const roots = [setup.rootId, ...parts.map((p) => p.rootId)];
  if (parts.length > MAX_FOLD_PARTS) problems.push(`There can be at most ${MAX_FOLD_PARTS} extra parts.`);
  const partRoots = new Set<string>();
  for (const part of parts) {
    if (!byId.has(part.rootId)) problems.push(`The base panel "${part.rootId}" of an extra part does not exist.`);
    else if (part.rootId === setup.rootId) problems.push(`${label(part.rootId)} is the main base panel, so it cannot also be the base of an extra part.`);
    else if (partRoots.has(part.rootId)) problems.push(`${label(part.rootId)} is the base of more than one extra part.`);
    partRoots.add(part.rootId);
    const pl = part.placement;
    const who = `The part with base ${label(part.rootId)}`;
    if (!pl || !(PLACEMENT_MODES as readonly string[]).includes(pl.mode)) problems.push(`${who} needs a placement: closed, open, beside, inside or auto.`);
    else {
      if (pl.openDeg !== undefined && (!Number.isFinite(pl.openDeg) || pl.openDeg < 0 || pl.openDeg > 120)) problems.push(`The opening angle of ${who.toLowerCase()} must be between 0 and 120 degrees.`);
      if (pl.side !== undefined && !(PLACEMENT_SIDES as readonly string[]).includes(pl.side)) problems.push(`${who} must stand on the right, left, front or back.`);
      const shift = (v: number | undefined) => v === undefined || (Number.isFinite(v) && Math.abs(v) <= MAX_PART_SHIFT_MM);
      if (pl.hop !== undefined && !(Number.isFinite(pl.hop) && pl.hop >= 0 && pl.hop <= MAX_PART_SHIFT_MM)) problems.push(`The lift while moving of ${who.toLowerCase()} must be between 0 and ${MAX_PART_SHIFT_MM} mm.`);
      if (!shift(pl.gap)) problems.push(`The distance of ${who.toLowerCase()} must be within ${MAX_PART_SHIFT_MM} mm.`);
      if (pl.start?.from !== undefined && !(PLACEMENT_SIDES as readonly string[]).includes(pl.start.from)) problems.push(`${who} must start on the right, left, front or back.`);
      if (pl.start && !(shift(pl.start.x) && shift(pl.start.y) && shift(pl.start.z))) problems.push(`The starting position of ${who.toLowerCase()} must be within ${MAX_PART_SHIFT_MM} mm on each axis.`);
      if (pl.offset && !(shift(pl.offset.x) && shift(pl.offset.y) && shift(pl.offset.z))) problems.push(`The position shift of ${who.toLowerCase()} must be within ${MAX_PART_SHIFT_MM} mm on each axis.`);
      if (pl.relativeTo !== undefined) {
        if (pl.relativeTo === part.rootId) problems.push(`${who} cannot be placed against itself.`);
        else if (!roots.includes(pl.relativeTo)) problems.push(`${who} is placed against a piece that does not exist.`);
      }
    }
    if (part.seat) problems.push(...seatProblems(part.seat, who));
    if (part.timing !== undefined && part.timing !== "together" && part.timing !== "after") problems.push(`${who} has an unknown fold timing.`);
    if (part.link?.mode !== undefined && !(PART_SIZE_MODES as readonly string[]).includes(part.link.mode)) problems.push(`${who} has an unknown size link: follow, own or fixed.`);
    if (part.link?.swap !== undefined && typeof part.link.swap !== "boolean") problems.push(`${who} has an unknown size pairing.`);
  }
  problems.push(...seatLoops(setup, byId, label));
  // Placed against each other in a circle is not possible: every chain must end at the main body.
  for (const part of parts) {
    if (part.seat) continue; // its placement is not used
    const seen = new Set([part.rootId]);
    let at = part.placement?.relativeTo;
    while (at && at !== setup.rootId) {
      if (seen.has(at)) {
        problems.push(`The parts ${label(part.rootId)} and ${label(at)} are placed against each other in a circle. Place one of them against the main body.`);
        break;
      }
      seen.add(at);
      const next = parts.find((q) => q.rootId === at);
      at = next?.seat ? undefined : next?.placement?.relativeTo;
    }
  }
  if (byId.has(setup.rootId) && dupPanels.size === 0) {
    const incoming = new Map<string, number>();
    const children = new Map<string, string[]>();
    for (const h of validHinges) {
      incoming.set(h.childId, (incoming.get(h.childId) ?? 0) + 1);
      const l = children.get(h.parentId) ?? [];
      l.push(h.childId);
      children.set(h.parentId, l);
    }
    for (const r of roots) {
      if (incoming.has(r)) problems.push(`The base panel ${label(r)} cannot also fold off another panel.`);
    }
    for (const [id, n] of incoming) {
      if (n > 1 && !roots.includes(id)) problems.push(`${label(id)} is folded by ${n} different folds. A panel can only hang off one.`);
    }
    const reached = new Set<string>();
    const queue: string[] = [];
    for (const r of roots) {
      if (!byId.has(r) || reached.has(r)) continue;
      reached.add(r);
      queue.push(r);
    }
    for (let i = 0; i < queue.length; i++) {
      for (const c of children.get(queue[i]!) ?? []) {
        if (reached.has(c)) continue;
        reached.add(c);
        queue.push(c);
      }
    }
    // Where the pieces lie on the sheet: two that were moved apart or together may not end up on each other.
    const boxes = roots.every((r) => byId.has(r)) && !panels.some((p) => p.polygon.length < 6) ? pieceBoxes(setup) : [];
    for (let i = 0; i < boxes.length; i++) {
      const at = pieceMoveOf(setup, i);
      if (![at.x, at.y].every((v) => Number.isFinite(v) && Math.abs(v) <= MAX_PART_SHIFT_MM)) problems.push(`The piece with base ${label(roots[i]!)} was moved too far on the sheet.`);
      for (let j = i + 1; j < boxes.length; j++) {
        const to = pieceMoveOf(setup, j);
        if ((at.x !== to.x || at.y !== to.y) && boxesOverlap(boxes[i]!, boxes[j]!)) problems.push(`The pieces with base ${label(roots[i]!)} and ${label(roots[j]!)} lie on each other on the sheet. Move one of them away.`);
      }
    }
    const lost = panels.filter((p) => !reached.has(p.id));
    if (lost.length > 0) {
      problems.push(`The folds do not form one connected tree from the root (a loop, or no fold reaches): ${lost.map(name).join(", ")}.`);
    }
  }
  problems.push(...validateConstruction(setup.construction));
  return problems;
}
