import { foldTree, pieceRoots, restOf, transformDirection, type FoldPartSpec, type FoldSetup, type FoldTree, type PartFit, type PartSeat, type PartSide, type SeatAlign, type SeatLevel, type Vec3 } from "@packaging/dieline-engine";
import { makeMain, mapFolds, pieceMap, rootAt, rootsOf, shiftSteps, sortedFolds, withFolds, type FoldRow } from "./fold-edit";
import type { QueuedLine } from "./quick-sort";

/**
 * Pure edits of a box that is put together from several parts, used by the admin's 3D setup screen: every split template (boards that fold on
 * their own), and an ordinary template with a piece that has an exact place (its seat; a tray in a sleeve).
 * What happens is one list of steps: a fold line bends, or a part goes to its place. Everything in a step happens at the same time.
 */

/** One thing that happens in a step. `panelId` = the panel that swings, or the base panel of the part that goes to its place. */
export interface AssemblyItem {
  readonly key: string;
  readonly step: number;
  /** 0 = the main part, 1.. = the others, in the order of the setup. */
  readonly part: number;
  readonly panelId: string;
  /** The fold, or null for a move. */
  readonly fold: FoldRow | null;
}

/** The name of a move in the list of steps and in Quick sort, next to the ids of the fold lines. */
export const moveKey = (rootId: string) => `move:${rootId}`;
/** A part without a seat folds where the sheet has it. */
export const seatOf = (setup: FoldSetup, part: FoldPartSpec): PartSeat => part.seat ?? { onId: setup.rootId, level: "stay", step: 1 };
export const isHidden = (part: FoldPartSpec) => part.seat?.level === "hidden";
/** Does it go to a place in the box? */
export const goes = (part: FoldPartSpec) => part.seat !== undefined && part.seat.level !== "stay" && part.seat.level !== "hidden";

/** Everything that happens in the 3D box, step by step. Parts that are not in the box are left out. */
export function assemblyItems(setup: FoldSetup): AssemblyItem[] {
  const parts = setup.parts ?? [];
  const map = pieceMap(setup);
  const folds = sortedFolds(setup).flatMap((f): AssemblyItem[] => {
    const part = map.get(f.childId) ?? 0;
    return part > 0 && isHidden(parts[part - 1]!) ? [] : [{ key: f.key, step: f.order, part, panelId: f.childId, fold: f }];
  });
  const moves = parts.flatMap((p, i): AssemblyItem[] => (goes(p) ? [{ key: moveKey(p.rootId), step: p.seat!.step, part: i + 1, panelId: p.rootId, fold: null }] : []));
  return [...folds, ...moves].sort((a, b) => a.step - b.step || a.part - b.part || Number(a.fold === null) - Number(b.fold === null));
}

/** The same items as the steps they are in, first step first. */
export function assemblySteps(setup: FoldSetup): AssemblyItem[][] {
  const steps: AssemblyItem[][] = [];
  for (const item of assemblyItems(setup)) {
    if (steps.at(-1)?.[0]?.step === item.step) steps.at(-1)!.push(item);
    else steps.push([item]);
  }
  return steps;
}

/** Can these two happen at the same time? One line cannot bend twice at once. */
const clash = (a: AssemblyItem, b: AssemblyItem) => a.key !== b.key && a.fold !== null && a.fold.id === b.fold?.id;

/** The steps in this order, numbered 1, 2, 3... */
function withSteps(setup: FoldSetup, steps: readonly (readonly AssemblyItem[])[]): FoldSetup {
  const order = new Map(steps.filter((s) => s.length > 0).flatMap((items, i) => items.map((item) => [item.key, i + 1] as const)));
  const next = mapFolds(setup, (f) => (order.has(f.key) ? { order: order.get(f.key)! } : undefined));
  if (!next.parts) return next;
  return { ...next, parts: next.parts.map((p) => (p.seat ? { ...p, seat: { ...p.seat, step: order.get(moveKey(p.rootId)) ?? 1 } } : p)) };
}

/** A line that bends twice keeps its order: the first time stays before the second. */
const inOrder = (steps: readonly (readonly AssemblyItem[])[]) => {
  const at = new Map<string, number>();
  return steps.every((items) => items.every((i) => {
    if (!i.fold) return true;
    const fine = i.fold.at === (at.get(i.fold.id) ?? -1) + 1;
    at.set(i.fold.id, i.fold.at);
    return fine;
  }));
};

/**
 * Put an item in another place: `to` a whole number = together with that step (1 = the first); a half (0.5, 1.5...) = in a step of its own
 * between the steps next to it. The steps are then numbered again without gaps. Nothing happens when a line would bend twice at once.
 */
export function placeItem(setup: FoldSetup, key: string, to: number): FoldSetup {
  const steps = assemblySteps(setup);
  const item = steps.flat().find((i) => i.key === key);
  if (!item || !Number.isFinite(to)) return setup;
  const rest = steps.map((items) => items.filter((i) => i.key !== key));
  let next: (readonly AssemblyItem[])[];
  if (Number.isInteger(to) && to >= 1 && to <= steps.length) {
    if (rest[to - 1]!.some((i) => clash(i, item))) return setup;
    next = rest.map((items, i) => (i === to - 1 ? [...items, item] : items));
  } else {
    const at = Math.min(steps.length, Math.max(0, Math.ceil(to - 0.5)));
    next = [...rest.slice(0, at), [item], ...rest.slice(at)];
  }
  next = next.filter((s) => s.length > 0);
  return inOrder(next) ? withSteps(setup, next) : setup;
}

/**
 * Drag a fold to another row of the table of its part (0 = the first row). Between two folds of one step it joins them, elsewhere it gets
 * a step of its own there. What the other parts do keeps its order.
 */
export function moveFoldRow(setup: FoldSetup, key: string, toIndex: number): FoldSetup {
  const steps = assemblySteps(setup);
  const item = steps.flat().find((i) => i.key === key && i.fold !== null);
  if (!item) return setup;
  const rows = sortedFolds(setup, item.part);
  const to = Math.min(rows.length - 1, Math.max(0, Math.round(toIndex)));
  if (rows.findIndex((f) => f.key === key) === to) return setup;
  const rest = rows.filter((f) => f.key !== key);
  const [before, after] = [rest[to - 1], rest[to]];
  const stepOf = (f: FoldRow) => steps.findIndex((items) => items.some((i) => i.key === f.key)) + 1;
  if (before && after && before.order === after.order) return placeItem(setup, key, stepOf(before));
  return placeItem(setup, key, before ? stepOf(before) + 0.5 : stepOf(after!) - 0.5);
}

/** The steps as Quick sort shows them: a chip for every fold and for every part that goes to its place. */
export const assemblyQueue = (setup: FoldSetup): QueuedLine[] =>
  assemblySteps(setup).flatMap((items, i) => items.map((item): QueuedLine => {
    const f = item.fold;
    if (!f) return { key: `${item.key}#1`, id: item.key, step: i + 1 };
    return { key: `${f.id}#${f.at + 1}`, id: f.id, step: i + 1, ...(f.of > 1 ? { angleDeg: f.angleDeg } : {}) };
  }));

/**
 * Quick sort: what is in the queue happens in the steps it was given there, numbered 1, 2, 3... Everything else comes after it, in the
 * order it has now. A part that has no place in the box yet and is in the queue goes to the main part. The same setup comes back
 * when nothing changes.
 */
export function applyAssemblySteps(given: FoldSetup, queue: readonly QueuedLine[]): FoldSetup {
  const setup = (given.parts ?? []).filter((p) => !goes(p) && queue.some((q) => q.id === moveKey(p.rootId))).reduce((s, p) => setLevel(s, p.rootId, "floor"), given);
  const items = assemblyItems(setup);
  const idOf = (i: AssemblyItem) => i.fold?.id ?? i.key;
  const known = new Set(items.map(idOf));
  const chips = queue.filter((q, i) => known.has(q.id) && queue.findIndex((x) => x.id === q.id && x.step === q.step) === i);
  if (chips.length === 0) return given;
  const used = [...new Set(chips.map((q) => q.step))].sort((a, b) => a - b);
  const listed = new Map<string, { order: number; angleDeg: number | undefined }[]>();
  for (const q of chips) listed.set(q.id, [...(listed.get(q.id) ?? []), { order: used.indexOf(q.step) + 1, angleDeg: q.angleDeg }]);
  const others = items.filter((i) => !listed.has(idOf(i)));
  const later = [...new Set(others.map((i) => i.step))].sort((a, b) => a - b);
  const order = new Map(others.map((i) => [i.key, used.length + later.indexOf(i.step) + 1]));

  const lines = new Map(setup.hinges.map((h) => [h.id, h]));
  const same = setup === given && items.every((i) => {
    const now = listed.get(idOf(i));
    if (!now) return order.get(i.key) === i.step;
    return i.fold ? now.length === i.fold.of && now.some((f) => f.order === i.step && (f.angleDeg ?? lines.get(i.fold!.id)!.angleDeg) === i.fold!.angleDeg) : now[0]!.order === i.step;
  });
  if (same) return given;
  const rest = mapFolds(setup, (f) => (order.has(f.key) ? { order: order.get(f.key)! } : undefined));
  return {
    ...rest,
    hinges: rest.hinges.map((h) => (listed.has(h.id) ? withFolds(h, listed.get(h.id)!.map((f) => ({ order: f.order, angleDeg: f.angleDeg ?? h.angleDeg }))) : h)),
    parts: (rest.parts ?? []).map((p) => (goes(p) ? { ...p, seat: { ...p.seat!, step: listed.get(moveKey(p.rootId))?.[0]!.order ?? order.get(moveKey(p.rootId))! } } : p)),
  };
}

const changeSeat = (setup: FoldSetup, rootId: string, to: (seat: PartSeat) => PartSeat): FoldSetup => ({ ...setup, parts: (setup.parts ?? []).map((p) => (p.rootId === rootId ? { ...p, seat: to(seatOf(setup, p)) } : p)) });

/** The step a part goes to its place in. */
export const setSeatStep = (setup: FoldSetup, rootId: string, step: number): FoldSetup => changeSeat(setup, rootId, (seat) => ({ ...seat, step: Math.min(100, Math.max(1, Math.round(step))) }));

/**
 * shiftSteps ("Step +" and "Step -") for a part that can have an exact place: the step it goes to its place in moves along, so what the
 * part does keeps its order. The other parts stay in the steps they are in.
 */
export function shiftPart(setup: FoldSetup, piece: number, delta: 1 | -1): FoldSetup {
  const part = piece > 0 ? setup.parts?.[piece - 1] : undefined;
  if (!part || !goes(part)) return shiftSteps(setup, piece, delta);
  const step = part.seat!.step + delta;
  const next = step < 1 || step > 100 ? setup : shiftSteps(setup, piece, delta);
  return next === setup ? setup : setSeatStep(next, part.rootId, step);
}

/** The highest step number anything in the box has, of all the parts: a fold, or a part that goes to its place (not the place of `except`). */
export const lastStep = (setup: FoldSetup, except?: string): number => Math.max(1, ...assemblyItems(setup).filter((i) => except === undefined || i.key !== moveKey(except)).map((i) => i.step));

/** Another panel of a part is the one that stays flat while the others fold. */
export function setBase(setup: FoldSetup, panelId: string): FoldSetup {
  const next = rootAt(setup, panelId);
  if (next.rootId === setup.rootId || !next.parts) return next;
  // What stays where the drawing has it hangs on nothing that moves.
  return { ...next, parts: next.parts.map((p) => (p.seat && !goes(p) ? { ...p, seat: { ...p.seat, onId: next.rootId } } : p)) };
}

/** The parts that lie on this one, on those, and so on: it cannot go on them. */
export function partsOn(setup: FoldSetup, rootId: string): Set<string> {
  const roots = rootsOf(setup);
  const map = pieceMap(setup);
  const under = new Map((setup.parts ?? []).flatMap((p): [string, string][] => (goes(p) ? [[p.rootId, roots[map.get(p.seat!.onId) ?? 0]!]] : !p.seat && p.placement.relativeTo ? [[p.rootId, p.placement.relativeTo]] : [])));
  const out = new Set<string>();
  for (const start of under.keys()) {
    const path: string[] = [];
    for (let at: string | undefined = start; at !== undefined && at !== rootId && !path.includes(at); at = under.get(at)) {
      path.push(at);
      if (under.get(at) === rootId) path.forEach((p) => out.add(p));
    }
  }
  return out;
}

/**
 * How a part goes in the box. A part that comes into the box goes last, and one that leaves it takes no step. What lay on a part that is
 * not in the box any more goes to the main part.
 */
export function setLevel(setup: FoldSetup, rootId: string, level: SeatLevel): FoldSetup {
  const part = setup.parts?.find((p) => p.rootId === rootId);
  if (!part) return setup;
  const [was, will] = [goes(part), level !== "stay" && level !== "hidden"];
  const on = level === "hidden" ? (setup.parts ?? []).filter((p) => goes(p) && rootsOf(setup)[pieceMap(setup).get(p.seat!.onId) ?? 0] === rootId).map((p) => p.rootId) : [];
  let next = changeSeat(setup, rootId, (seat) => ({ ...seat, level }));
  for (const id of on) next = changeSeat(next, id, (seat) => ({ ...seat, onId: setup.rootId }));
  const steps = assemblySteps(next);
  const mine = (i: AssemblyItem) => i.key === moveKey(rootId);
  if (will && !was) return withSteps(next, [...steps.map((items) => items.filter((i) => !mine(i))), steps.flat().filter(mine)]);
  return withSteps(next, steps);
}

/** How a part goes to its panel, as the pictures of the place panel have it: a level, or a lid that stands open on the rim. */
export type How = SeatLevel | "open";
export const howOf = (seat: PartSeat): How => (seat.open !== undefined && seat.level === "rim" ? "open" : seat.level);
/** How far a lid opens at first, in degrees. */
const LID_OPEN = 30;

/** Middle and area of a panel on the sheet (of the box around it). */
const boxOf = (setup: FoldSetup, panelId: string) => {
  const p = setup.panels.find((x) => x.id === panelId)?.polygon ?? [0, 0, 0, 0];
  const [xs, ys] = [p.filter((_, i) => i % 2 === 0), p.filter((_, i) => i % 2 === 1)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, area: (x1 - x0) * (y1 - y0) };
};

/**
 * Seen from this panel: is its piece folded round like a sleeve, open at two ends? Then the open end nearest to where the other piece lies on the
 * sheet: what goes in or comes over it slides there. Undefined for everything that is open at the top, or closed all round.
 */
function sleeveEnd(setup: FoldSetup, panelId: string, otherId: string): "left" | "right" | "up" | "down" | undefined {
  const lines = new Map<string, { to: string; flat: boolean; deg: number }[]>();
  const add = (from: string, to: string, l: readonly number[], deg: number) => lines.set(from, [...(lines.get(from) ?? []), { to, flat: Math.abs(l[2]! - l[0]!) >= Math.abs(l[3]! - l[1]!), deg }]);
  for (const h of setup.hinges) {
    add(h.parentId, h.childId, h.line, h.angleDeg);
    add(h.childId, h.parentId, h.line, h.angleDeg);
  }
  const first = lines.get(panelId) ?? [];
  if (first.length === 0 || first.some((l) => l.flat !== first[0]!.flat)) return undefined;
  // Along the folds that run the same way: is there a panel about as big that lies over this one, and do the walls go all the way round?
  // (A cover of three panels does not: what goes in it comes from above, before it closes.)
  const own = boxOf(setup, panelId);
  const seen = new Set([panelId]);
  let over = false;
  let round = 0;
  for (const start of first) {
    let far = 0;
    const queue = [{ ...start }];
    for (const at of queue) {
      if (seen.has(at.to) || at.flat !== start.flat) continue;
      seen.add(at.to);
      far = Math.max(far, at.deg);
      if (Math.abs(at.deg - 180) <= 30 && boxOf(setup, at.to).area > own.area / 2) over = true;
      for (const l of lines.get(at.to) ?? []) queue.push({ ...l, deg: at.deg + l.deg });
    }
    round += far;
  }
  if (!over || round < 240) return undefined;
  const other = boxOf(setup, otherId);
  return first[0]!.flat ? (other.x < own.x ? "left" : "right") : other.y < own.y ? "up" : "down";
}

/** The side a part comes from by itself: into a sleeve, or as a sleeve over something, through the open end. Undefined = from above. */
const ownWay = (setup: FoldSetup, rootId: string, seat: Pick<PartSeat, "level" | "onId">) =>
  seat.level === "floor" ? sleeveEnd(setup, seat.onId, rootId) : seat.level === "around" ? flipSide(sleeveEnd(setup, rootId, seat.onId)) : undefined;
const flipSide = (side: ReturnType<typeof sleeveEnd>) => side && ({ left: "right", right: "left", up: "down", down: "up" } as const)[side];

/**
 * setLevel, and the part is held and put the way that goes with it: a lid upside down, a tray in a box or a sleeve with its open side up,
 * and what stands next to the panel past its right edge (not in the middle of it). Into a sleeve it slides from the side.
 */
export function setHow(setup: FoldSetup, rootId: string, how: How): FoldSetup {
  const part = setup.parts?.find((p) => p.rootId === rootId);
  const was = part?.seat;
  if (!part || (was && howOf(was) === how)) return setup;
  const level = how === "open" ? "rim" : how;
  const patch: Parameters<typeof setSeat>[2] = { open: how === "open" ? LID_OPEN : undefined };
  const pose = was?.pose ?? "up";
  if ((level === "over" && pose === "up") || how === "open" || (level === "rim" && !goes(part))) patch.pose = "down";
  if (pose === "down" && (level === "floor" || level === "around" || level === "beside")) patch.pose = "up";
  const past = (at?: SeatAlign) => at === "before" || at === "after";
  if (level === "beside" && !past(was?.x) && !past(was?.y)) Object.assign(patch, { x: "after", from: "right" });
  if (was?.level === "beside") Object.assign(patch, past(was.x) ? { x: "middle", from: "above" } : {}, past(was.y) ? { y: "middle", from: "above" } : {});
  const next = setLevel(setup, rootId, level);
  const seat = seatOf(setup, part);
  const way = ownWay(setup, rootId, { level, onId: seat.onId });
  if (way) patch.from = way;
  else if (was?.from && was.from === ownWay(setup, rootId, was)) patch.from ??= "above";
  return setSeat(next, rootId, patch);
}

/** Send a part to another panel. When it came in the way that goes with its place, it still does. */
export function setTarget(setup: FoldSetup, rootId: string, onId: string): FoldSetup {
  const seat = seatOf(setup, setup.parts!.find((p) => p.rootId === rootId)!);
  const usual = !seat.from || seat.from === ownWay(setup, rootId, seat);
  return setSeat(setup, rootId, { onId, ...(usual ? { from: ownWay(setup, rootId, { ...seat, onId }) ?? "above" } : {}) });
}

/** Change a detail of the place of a part: setTarget for another panel, else setSeat. */
export const changePlace = (setup: FoldSetup, rootId: string, { onId, ...patch }: Parameters<typeof setSeat>[2]): FoldSetup => (onId === undefined ? setSeat(setup, rootId, patch) : setTarget(setup, rootId, onId));

/** The side of the panel a part that stands next to it is on. */
const SIDES: Record<PartSide, { x: SeatAlign; y: SeatAlign; from: PartSeat["from"] }> = {
  right: { x: "after", y: "middle", from: "right" },
  left: { x: "before", y: "middle", from: "left" },
  front: { x: "middle", y: "before", from: "up" },
  back: { x: "middle", y: "after", from: "down" },
};
export const sideOf = (seat: PartSeat): PartSide => (seat.x === "before" ? "left" : seat.y === "before" ? "front" : seat.y === "after" ? "back" : "right");
export const setSide = (setup: FoldSetup, rootId: string, side: PartSide): FoldSetup => setSeat(setup, rootId, SIDES[side]);

/** Change the place of a part. Words that say nothing new (the middle, no shift, from above...) are not kept. */
export function setSeat(setup: FoldSetup, rootId: string, patch: { onId?: string; pose?: PartSeat["pose"]; turn?: PartSeat["turn"]; face?: PartSeat["face"]; x?: SeatAlign; y?: SeatAlign; from?: PartSeat["from"]; away?: number | undefined; hop?: number | undefined; hopTo?: PartSeat["hopTo"]; shift?: { x?: number; y?: number; z?: number }; open?: number | undefined; edge?: PartSeat["edge"] }): FoldSetup {
  return changeSeat(setup, rootId, (seat) => {
    const { onId, level, step, shift: old, pose, turn, face, x, y, from, away, hop, hopTo, open, edge } = { ...seat, ...patch, shift: { ...seat.shift, ...patch.shift } };
    const shift = Object.fromEntries(Object.entries(old).filter(([, v]) => v !== undefined && v !== 0));
    // Only a lid that lies on the rim can stand open.
    const lid = open !== undefined && level === "rim" && pose === "down";
    return {
      onId, level, step,
      ...(pose && pose !== "up" ? { pose } : {}),
      ...(turn ? { turn } : {}),
      ...(face && pose === "stand" ? { face } : {}),
      ...(x && x !== "middle" ? { x } : {}),
      ...(y && y !== "middle" ? { y } : {}),
      ...(from && from !== "above" ? { from } : {}),
      ...(away !== undefined ? { away } : {}),
      ...(hop !== undefined ? { hop } : {}),
      ...(hop && hopTo && hopTo !== "above" ? { hopTo } : {}),
      ...(lid ? { open } : {}),
      ...(lid && edge && edge !== "down" ? { edge } : {}),
      ...(Object.keys(shift).length > 0 ? { shift } : {}),
    };
  });
}

/** The panels and fold lines of a setup as the 3D box takes them, at the size of the setup. */
const treeOf = (setup: FoldSetup): Pick<FoldTree, "panels" | "hinges"> => ({
  panels: setup.panels.map(({ polygon, ...p }) => ({ ...p, polygon: polygon.flatMap((x, i) => (i % 2 === 0 ? [{ x, y: polygon[i + 1]! }] : [])) })),
  hinges: setup.hinges.map((h) => ({ id: h.id, parentId: h.parentId, childId: h.childId, a: { x: h.line[0], y: h.line[1] }, b: { x: h.line[2], y: h.line[3] }, foldAngleDeg: h.angleDeg, foldOrder: h.order, ...(h.earlier ? { earlier: h.earlier } : {}) })),
});

/** How far from its place a part starts its way in, in mm: what was chosen, or else what the system takes (but for the thickness of the boards). */
export function awayOf(setup: FoldSetup, rootId: string): number {
  const seat = seatOf(setup, setup.parts!.find((p) => p.rootId === rootId)!);
  if (seat.away !== undefined) return seat.away;
  const tree = treeOf(setup);
  const { x = 0, y = 0, z = 0 } = restOf(tree, pieceRoots(tree), rootId, seat, { thickness: 0, clear: 0 }).from ?? {};
  return Math.max(1, Math.round(Math.hypot(x, y, z)));
}

/** The parts that go to a panel of the part that lies still, the first one first, with the x, y and z of that panel in the closed box as the base of the still part sees them. */
function onStill(setup: FoldSetup): { part: FoldPartSpec; axes: Vec3[] }[] {
  const map = pieceMap(setup);
  const own = (id: string) => map.get(id) === 0;
  const parts = (setup.parts ?? []).filter((p) => goes(p) && own(p.seat!.onId));
  if (parts.length === 0) return [];
  const { panels, hinges } = treeOf(setup);
  const world = foldTree({ rootId: setup.rootId, panels: panels.filter((p) => own(p.id)), hinges: hinges.filter((h) => own(h.childId)).map(({ foldOrder: _o, earlier: _e, ...h }) => (void _o, void _e, h)) });
  const axes = (id: string) => [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }].map((d) => transformDirection(world.get(id)!, d));
  return parts.sort((a, b) => a.seat!.step - b.seat!.step).map((part) => ({ part, axes: axes(part.seat!.onId) }));
}
/** No 12.000000001 after a turn by 90 degrees, and no -0. */
const tidy = (n: number) => Number(n.toFixed(3)) || 0;

/**
 * How far the part that lies still was moved, in mm: x and y as on the sheet, z = up. It has no place of its own, because every other part
 * is measured from it. So moving it is moving what goes to it the other way, and the first of those says how far it is. Null = nothing goes to it.
 */
export function stillShift(setup: FoldSetup): Vec3 | null {
  const first = onStill(setup)[0];
  if (!first) return null;
  const { x = 0, y = 0, z = 0 } = first.part.seat!.shift ?? {};
  const [i, j, k] = first.axes as [Vec3, Vec3, Vec3];
  const along = (a: "x" | "y" | "z") => tidy(-(i[a] * x + j[a] * y + k[a] * z));
  return { x: along("x"), y: along("y"), z: along("z") };
}

/** Move the part that lies still to there. The parts that go to it keep their places to each other, and so does what lies on them. */
export function setStillShift(setup: FoldSetup, to: Partial<Vec3>): FoldSetup {
  const now = stillShift(setup);
  if (!now) return setup;
  const by: Vec3 = { x: (to.x ?? now.x) - now.x, y: (to.y ?? now.y) - now.y, z: (to.z ?? now.z) - now.z };
  return onStill(setup).reduce((s, { part, axes }) => {
    const old = part.seat!.shift ?? {};
    const [x, y, z] = axes.map((a) => a.x * by.x + a.y * by.y + a.z * by.z) as [number, number, number];
    return setSeat(s, part.rootId, { shift: { x: tidy((old.x ?? 0) - x), y: tidy((old.y ?? 0) - y), z: tidy((old.z ?? 0) - z) } });
  }, setup);
}

/**
 * All the pieces in one list of steps. A piece that folds after the one before it, whatever its numbers, gets the numbers that come after:
 * it folds as it did, and other things can be put between its steps.
 */
export function oneList(setup: FoldSetup): FoldSetup {
  if (!setup.parts?.some((p) => p.timing === "after")) return setup;
  const map = pieceMap(setup);
  const groupOf = [0];
  for (const p of setup.parts) groupOf.push(groupOf.at(-1)! + (p.timing === "after" ? 1 : 0));
  const order = new Map<string, number>();
  let done = 0;
  for (let g = 0; g <= groupOf.at(-1)!; g++) {
    const folds = sortedFolds(setup).filter((f) => groupOf[map.get(f.childId) ?? 0] === g);
    const steps = [...new Set(folds.map((f) => f.order))];
    for (const f of folds) order.set(f.key, done + steps.indexOf(f.order) + 1);
    done += steps.length;
  }
  const next = mapFolds(setup, (f) => ({ order: order.get(f.key)! }));
  return { ...next, parts: next.parts!.map(({ timing: _t, ...p }) => (void _t, p)) };
}

/** The exact place that is the same as the simple placement of a piece (on top, open, inside, beside), as the last step. */
export function takePlace(given: FoldSetup, rootId: string, fits: PartFit["auto"] = "closed"): FoldSetup {
  const part = given.parts?.find((p) => p.rootId === rootId);
  if (!part || goes(part)) return given;
  const setup = oneList(given);
  const { mode: kind, relativeTo, openDeg, side = "right", gap, offset, hop } = part.placement;
  const mode = kind === "auto" ? fits : kind;
  const beside = mode === "beside";
  // Next to it, the distance is to the side; otherwise it is up.
  const [across, along] = beside ? ({ right: [1, 0], left: [-1, 0], front: [0, -1], back: [0, 1] } as const)[side] : [0, 0];
  const far = beside ? (gap ?? 10) : 0;
  const next = setHow(changeSeat(setup, rootId, () => ({ onId: relativeTo && rootsOf(setup).includes(relativeTo) && relativeTo !== rootId ? relativeTo : setup.rootId, level: "stay", step: 1 })), rootId, mode === "inside" ? "floor" : mode === "closed" ? "rim" : mode);
  return setSeat(next, rootId, {
    ...(beside ? SIDES[side] : {}),
    ...(mode === "open" ? { open: openDeg ?? LID_OPEN } : {}),
    ...(hop !== undefined ? { hop } : {}),
    shift: { x: (offset?.x ?? 0) + across * far, y: (offset?.y ?? 0) + along * far, z: (offset?.z ?? 0) + (beside ? 0 : (gap ?? 0)) },
  });
}

/** A picture was clicked for a piece of an ordinary template: it gets an exact place like that, without the shifts it had. */
export function choosePlace(given: FoldSetup, rootId: string, how: How): FoldSetup {
  const part = given.parts?.find((p) => p.rootId === rootId);
  if (!part) return given;
  if (goes(part)) return setHow(given, rootId, how);
  const setup = oneList(given);
  const onto = part.placement.relativeTo;
  return setHow(changeSeat(setup, rootId, () => ({ onId: onto && onto !== rootId && rootsOf(setup).includes(onto) ? onto : setup.rootId, level: "stay", step: 1 })), rootId, how);
}

/** Back to the simple placement: the system looks whether the piece fits inside, and puts it on top if not. */
export const autoPlace = (setup: FoldSetup, rootId: string): FoldSetup => ({
  ...setup,
  parts: (setup.parts ?? []).map((p) => {
    if (p.rootId !== rootId) return p;
    const { seat: _s, ...rest } = p;
    void _s;
    return { ...rest, placement: { mode: "auto", ...(p.placement.relativeTo ? { relativeTo: p.placement.relativeTo } : {}) } };
  }),
});

/**
 * Make another piece of an ordinary template the main body. What was the main body takes the place of that piece; when that was an exact
 * place, it goes the other way round: the sleeve over the tray that was in it, and anything else next to it.
 */
export function makeMainPiece(setup: FoldSetup, rootId: string): FoldSetup {
  const was = setup.parts?.find((p) => p.rootId === rootId);
  if (!was) return setup;
  const next = makeMain(setup, rootId);
  if (!goes(was)) return next;
  return choosePlace(next, setup.rootId, was.seat!.level === "floor" ? "around" : was.seat!.level === "around" ? "floor" : "beside");
}

/** The same place along one side, seen from the other part: what lies past its right edge has it past its left edge. */
const SEEN_BACK: Record<SeatAlign, SeatAlign> = {
  before: "after", "on-start": "end-half", start: "start", "in-start": "in-start", "start-half": "on-end", middle: "middle", "end-half": "on-start", "in-end": "in-end", end: "end", "on-end": "start-half", after: "before",
};
const LEVEL_BACK: Partial<Record<SeatLevel, SeatLevel>> = { floor: "around", around: "floor", beside: "beside" };

/**
 * The place of the part that lies still, seen from a part that goes to it: what a tray in a sleeve is to the sleeve. The closed box is the same,
 * and stands the same way, whichever of the two moves. Null when it would stand another way (on a lid that is upside down, on a frame that
 * stands on its edge), or when the place can not be said like that (on a wall of it, on the rim).
 */
function seenBack(setup: FoldSetup, part: FoldPartSpec): PartSeat | null {
  const seat = part.seat;
  const level = seat && LEVEL_BACK[seat.level];
  if (!level || seat.onId !== setup.rootId || seat.pose || seat.turn) return null;
  if (level === "beside" && [seat.x, seat.y].some((at) => at?.startsWith("in-"))) return null;
  const tree = treeOf(setup);
  const roots = pieceRoots(tree);
  /** How high its base is there: what hangs below its base goes on the panel. */
  const height = (rootId: string, at: SeatLevel, onId: string) => restOf(tree, roots, rootId, { onId, level: at, step: 1 }, { thickness: 0, clear: 0 }).at.z ?? 0;
  const shift = { x: tidy(-(seat.shift?.x ?? 0)), y: tidy(-(seat.shift?.y ?? 0)), z: tidy(-(seat.shift?.z ?? 0) - height(part.rootId, seat.level, setup.rootId) - height(setup.rootId, level, part.rootId)) };
  // It comes from the other side. What came from above can not come from below: then it slides under it, from where it lies on the sheet.
  // And what was slid under while it was still flat: then the other one comes in from above again.
  const [own, other] = [boxOf(setup, setup.rootId), boxOf(setup, part.rootId)];
  const near = Math.abs(own.x - other.x) >= Math.abs(own.y - other.y) ? (own.x < other.x ? "left" : "right") : own.y < other.y ? "up" : "down";
  const aside = seat.from && seat.from !== "above" ? seat.from : undefined;
  const way = level === "floor" ? ownWay(setup, setup.rootId, { level, onId: part.rootId }) : near;
  const flat = () => { const map = pieceMap(setup); const own = map.get(part.rootId); return setup.hinges.every((h) => map.get(h.childId) !== own || (h.earlier?.[0]?.order ?? h.order) >= seat.step); };
  const under = level === "floor" && aside === flipSide(near) && seat.away === undefined && flat();
  const from = under ? undefined : (flipSide(aside) ?? way);
  const jump = seat.hopTo && seat.hopTo !== "above" ? flipSide(seat.hopTo) : undefined;
  return {
    onId: part.rootId, level, step: seat.step,
    ...(seat.x ? { x: SEEN_BACK[seat.x] } : {}), ...(seat.y ? { y: SEEN_BACK[seat.y] } : {}),
    ...(from ? { from } : {}),
    ...(aside && seat.away !== undefined ? { away: seat.away } : {}),
    ...(seat.hop !== undefined ? { hop: seat.hop } : {}), ...(jump ? { hopTo: jump } : {}),
    ...(shift.x || shift.y || shift.z ? { shift: { ...(shift.x ? { x: shift.x } : {}), ...(shift.y ? { y: shift.y } : {}), ...(shift.z ? { z: shift.z } : {}) } } : {}),
  };
}

/**
 * Make another part the one that lies still. When it went to the old one, the old one now goes to it, in the same step, and the closed box
 * stays as it is (`seenBack`); if that can not be, the old one goes next to it. Everything else keeps the place it had on its panel.
 */
export function setMainPart(setup: FoldSetup, rootId: string): FoldSetup {
  const part = setup.parts?.find((p) => p.rootId === rootId);
  if (!part || isHidden(part)) return setup;
  const loose = seatOf(setup, part).level === "stay";
  const back = seenBack(setup, part);
  const { mainName, mainAt, groundId: _g, frontId, ...rest } = setup;
  void _g;
  const seat: PartSeat = back ?? (loose ? { onId: rootId, level: "stay", step: 1 } : { onId: rootId, level: "beside", x: "after", from: "right", step: 1 });
  const old: FoldPartSpec = { rootId: setup.rootId, placement: { mode: "inside" }, ...(mainName ? { name: mainName } : {}), seat, ...(mainAt ? { at: mainAt } : {}) };
  const next: FoldSetup = {
    ...rest, rootId,
    ...(part.name ? { mainName: part.name } : {}),
    ...(part.at ? { mainAt: part.at } : {}),
    ...(back && frontId ? { frontId } : {}),
    parts: [old, ...setup.parts!.filter((p) => p !== part).map((p) => (p.seat && !goes(p) ? { ...p, seat: { ...p.seat, onId: rootId } } : p))],
  };
  if (back) return next;
  const steps = assemblySteps(next);
  const mine = (i: AssemblyItem) => i.key === moveKey(old.rootId);
  return withSteps(next, loose ? steps : [...steps.map((items) => items.filter((i) => !mine(i))), steps.flat().filter(mine)]);
}

/** The same box with the part that lies still as one that moves: it goes to the first part that went to it (`to`), which lies still now. Null when that would turn the box over. */
export function letMove(setup: FoldSetup): { setup: FoldSetup; to: string } | null {
  const other = onStill(setup).find(({ part }) => seenBack(setup, part) !== null)?.part;
  return other ? { setup: setMainPart(setup, other.rootId), to: other.rootId } : null;
}

/**
 * The lines of the boards as a setup has them, for the drawing of the 3D setup screen: the fold lines, and every other edge of a panel as
 * a cut. (The boards lie next to each other there, not where the file has them.)
 */
export function boardLines(setup: FoldSetup): { cut: { pts: number[]; closed: boolean }[]; crease: { pts: number[]; closed: boolean }[] } {
  const folds = setup.hinges.map((h) => h.line);
  /** Distance (mm) from a point to a fold line. */
  const off = (x: number, y: number, [x1, y1, x2, y2]: readonly number[]) => {
    const [dx, dy] = [x2! - x1!, y2! - y1!];
    const t = Math.min(1, Math.max(0, ((x - x1!) * dx + (y - y1!) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - x1! - t * dx, y - y1! - t * dy);
  };
  const cut = setup.panels.flatMap(({ polygon: p }) => {
    const out: { pts: number[]; closed: boolean }[] = [];
    for (let i = 0; i < p.length; i += 2) {
      const [x1, y1, x2, y2] = [p[i]!, p[i + 1]!, p[(i + 2) % p.length]!, p[(i + 3) % p.length]!];
      if (folds.some((l) => off(x1, y1, l) < 1 && off(x2, y2, l) < 1)) continue;
      const last = out.at(-1);
      if (last && last.pts.at(-2) === x1 && last.pts.at(-1) === y1) last.pts.push(x2, y2);
      else out.push({ pts: [x1, y1, x2, y2], closed: false });
    }
    return out;
  });
  return { cut, crease: folds.map((l) => ({ pts: [...l], closed: false })) };
}
