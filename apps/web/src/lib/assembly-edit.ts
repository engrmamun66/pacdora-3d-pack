import type { FoldPartSpec, FoldSetup, PartSeat, SeatAlign, SeatLevel } from "@packaging/dieline-engine";
import { mapFolds, pieceMap, rootAt, rootsOf, sortedFolds, withFolds, type FoldRow } from "./fold-edit";
import type { QueuedLine } from "./quick-sort";

/**
 * Pure edits of the 3D setup of a split template (boards that fold on their own and are put together), used by the admin's 3D setup screen.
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
  const under = new Map((setup.parts ?? []).filter(goes).map((p) => [p.rootId, roots[map.get(p.seat!.onId) ?? 0]!]));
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

/**
 * setLevel, and the part is held and put the way that goes with it: a lid upside down, a tray in a box or a sleeve with its open side up,
 * and what stands next to the panel past its right edge (not in the middle of it).
 */
export function setHow(setup: FoldSetup, rootId: string, level: SeatLevel): FoldSetup {
  const was = setup.parts?.find((p) => p.rootId === rootId)?.seat;
  if (was?.level === level) return setup;
  const patch: Parameters<typeof setSeat>[2] = {};
  const pose = was?.pose ?? "up";
  if (level === "over" && pose === "up") patch.pose = "down";
  if (pose === "down" && (level === "floor" || level === "around" || level === "beside")) patch.pose = "up";
  const past = (at?: SeatAlign) => at === "before" || at === "after";
  if (level === "beside" && !past(was?.x) && !past(was?.y)) Object.assign(patch, { x: "after", from: "right" });
  if (was?.level === "beside") Object.assign(patch, past(was.x) ? { x: "middle", from: "above" } : {}, past(was.y) ? { y: "middle", from: "above" } : {});
  return setSeat(setLevel(setup, rootId, level), rootId, patch);
}

/** Change the place of a part. Words that say nothing new (the middle, no shift, from above...) are not kept. */
export function setSeat(setup: FoldSetup, rootId: string, patch: { onId?: string; pose?: PartSeat["pose"]; turn?: PartSeat["turn"]; face?: PartSeat["face"]; x?: SeatAlign; y?: SeatAlign; from?: PartSeat["from"]; shift?: { x?: number; y?: number; z?: number } }): FoldSetup {
  return changeSeat(setup, rootId, (seat) => {
    const { onId, level, step, shift: old, pose, turn, face, x, y, from } = { ...seat, ...patch, shift: { ...seat.shift, ...patch.shift } };
    const shift = Object.fromEntries(Object.entries(old).filter(([, v]) => v !== undefined && v !== 0));
    return {
      onId, level, step,
      ...(pose && pose !== "up" ? { pose } : {}),
      ...(turn ? { turn } : {}),
      ...(face && pose === "stand" ? { face } : {}),
      ...(x && x !== "middle" ? { x } : {}),
      ...(y && y !== "middle" ? { y } : {}),
      ...(from && from !== "above" ? { from } : {}),
      ...(Object.keys(shift).length > 0 ? { shift } : {}),
    };
  });
}

/** Make another part the one that lies still. The old one goes next to it; everything else keeps the place it had on its panel. */
export function setMainPart(setup: FoldSetup, rootId: string): FoldSetup {
  const part = setup.parts?.find((p) => p.rootId === rootId);
  if (!part || isHidden(part)) return setup;
  const loose = seatOf(setup, part).level === "stay";
  const { mainName, groundId: _g, frontId: _f, ...rest } = setup;
  void _g;
  void _f;
  const old: FoldPartSpec = { rootId: setup.rootId, placement: { mode: "inside" }, ...(mainName ? { name: mainName } : {}), seat: loose ? { onId: rootId, level: "stay", step: 1 } : { onId: rootId, level: "beside", x: "after", from: "right", step: 1 } };
  const next: FoldSetup = { ...rest, rootId, ...(part.name ? { mainName: part.name } : {}), parts: [old, ...setup.parts!.filter((p) => p !== part).map((p) => (p.seat && !goes(p) ? { ...p, seat: { ...p.seat, onId: rootId } } : p))] };
  const steps = assemblySteps(next);
  const mine = (i: AssemblyItem) => i.key === moveKey(old.rootId);
  return withSteps(next, loose ? steps : [...steps.map((items) => items.filter((i) => !mine(i))), steps.flat().filter(mine)]);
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
