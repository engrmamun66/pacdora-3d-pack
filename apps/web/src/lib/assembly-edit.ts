import type { FoldPartSpec, FoldSetup, PartSeat, SeatAlign, SeatLevel } from "@packaging/dieline-engine";
import { mapFolds, pieceMap, rootsOf, sortedFolds, type FoldRow } from "./fold-edit";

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

const moveKey = (rootId: string) => `move:${rootId}`;
/** A part without a seat folds where the sheet has it. */
export const seatOf = (setup: FoldSetup, part: FoldPartSpec): PartSeat => part.seat ?? { onId: setup.rootId, level: "stay", step: 1 };
export const isHidden = (part: FoldPartSpec) => part.seat?.level === "hidden";
const goes = (part: FoldPartSpec) => part.seat !== undefined && part.seat.level !== "stay" && part.seat.level !== "hidden";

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

/** One place earlier (-1) or later (1): out of a step it shares into one of its own, and from there together with the next one. */
export function nudgeItem(setup: FoldSetup, key: string, way: 1 | -1): FoldSetup {
  const steps = assemblySteps(setup);
  const at = steps.findIndex((items) => items.some((i) => i.key === key));
  if (at < 0) return setup;
  if (steps[at]!.length > 1) return placeItem(setup, key, at + 1 + way / 2);
  return at + way < 0 || at + way >= steps.length ? setup : placeItem(setup, key, at + 1 + way);
}

/** A whole step (1 = the first) changes places with the one before (-1) or after it (1). */
export function nudgeStep(setup: FoldSetup, step: number, way: 1 | -1): FoldSetup {
  const steps = assemblySteps(setup);
  const [a, b] = [step - 1, step - 1 + way];
  if (!steps[a] || !steps[b]) return setup;
  const next = steps.map((items, i) => (i === a ? steps[b]! : i === b ? steps[a]! : items));
  return inOrder(next) ? withSteps(setup, next) : setup;
}

const changeSeat = (setup: FoldSetup, rootId: string, to: (seat: PartSeat) => PartSeat): FoldSetup => ({ ...setup, parts: (setup.parts ?? []).map((p) => (p.rootId === rootId ? { ...p, seat: to(seatOf(setup, p)) } : p)) });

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
