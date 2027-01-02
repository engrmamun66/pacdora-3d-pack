import { MAX_LIFT_MM, type Construction, type FoldHingeSpec, type FoldPanelSpec, type FoldSetup, type FoldStop, type PartPlacement } from "@packaging/dieline-engine";

/** Pure edits of a fold setup, used by the admin fold screen. Every function returns a new setup. */

export function updatePanel(setup: FoldSetup, id: string, patch: Partial<Pick<FoldPanelSpec, "label" | "role" | "printable">>): FoldSetup {
  return { ...setup, panels: setup.panels.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
}

/**
 * One fold of a fold line. Most lines fold once, so they have one; a line that is bent one way and later the other has one per
 * time (`earlier` in the setup, then the line's own step and angle, which is the last).
 */
export interface FoldRow {
  /** The line's id for its last fold, so for a line that folds once; the earlier folds have their own. */
  readonly key: string;
  /** The fold line. */
  readonly id: string;
  readonly parentId: string;
  readonly childId: string;
  readonly order: number;
  /** Where the panel is after this fold; 0 = flat (only for a line that folds more than once). */
  readonly angleDeg: number;
  /** Which fold of the line this is (0 = the first), and how many it has. */
  readonly at: number;
  readonly of: number;
}

const foldsOf = (h: FoldHingeSpec): FoldRow[] => {
  const earlier = h.earlier ?? [];
  const of = earlier.length + 1;
  const row = (key: string, f: FoldStop, at: number): FoldRow => ({ key, id: h.id, parentId: h.parentId, childId: h.childId, order: f.order, angleDeg: f.angleDeg, at, of });
  return [...earlier.map((f, i) => row(`${h.id}@${i}`, f, i)), row(h.id, h, of - 1)];
};

/** The line with these folds, put in step order. Two folds in one step: the later one in the list stays. */
export function withFolds(h: FoldHingeSpec, folds: readonly FoldStop[]): FoldHingeSpec {
  const byStep = [...new Map(folds.map((f) => [f.order, { order: f.order, angleDeg: f.angleDeg }])).values()].sort((a, b) => a.order - b.order);
  const last = byStep.pop();
  if (!last) return h;
  const { earlier: _old, ...rest } = h;
  void _old;
  // A line that folds once must fold: flat (0) is only an angle on the way.
  const angleDeg = byStep.length === 0 && last.angleDeg === 0 ? h.angleDeg || 90 : last.angleDeg;
  return { ...rest, order: last.order, angleDeg, ...(byStep.length ? { earlier: byStep } : {}) };
}

/** Change some folds: `patch` gives the new step or angle of a fold, or nothing to leave it. */
export function mapFolds(setup: FoldSetup, patch: (f: FoldRow) => { order?: number; angleDeg?: number } | undefined): FoldSetup {
  return {
    ...setup,
    hinges: setup.hinges.map((h) => {
      let changed = false;
      const folds = foldsOf(h).map((f) => {
        const p = patch(f);
        if (p) changed = true;
        return { order: p?.order ?? f.order, angleDeg: p?.angleDeg ?? f.angleDeg };
      });
      return changed ? withFolds(h, folds) : h;
    }),
  };
}

/**
 * Change the angle or the step of one fold (`key`, see FoldRow; the id of a line = its last or only fold). A line folds once in
 * a step: a fold moved to a step the line already folds in changes places with that one.
 */
export function updateHinge(setup: FoldSetup, key: string, patch: { angleDeg?: number; order?: number }): FoldSetup {
  const row = setup.hinges.flatMap(foldsOf).find((f) => f.key === key);
  if (!row) return setup;
  return mapFolds(setup, (f) => {
    if (f.key === key) return patch;
    return f.id === row.id && patch.order !== undefined && f.order === patch.order ? { order: row.order } : undefined;
  });
}

/** Base panels: the main one first, then one per extra part. */
export const rootsOf = (setup: FoldSetup): string[] => [setup.rootId, ...(setup.parts ?? []).map((p) => p.rootId)];

/** Which piece a panel belongs to: 0 for the main body, 1.. for extra parts (-1 if none). */
export function pieceOf(setup: FoldSetup, panelId: string): number {
  const roots = rootsOf(setup);
  const adj = new Map<string, string[]>();
  for (const h of setup.hinges) {
    (adj.get(h.parentId) ?? adj.set(h.parentId, []).get(h.parentId)!).push(h.childId);
    (adj.get(h.childId) ?? adj.set(h.childId, []).get(h.childId)!).push(h.parentId);
  }
  const seen = new Set([panelId]);
  const queue = [panelId];
  for (let i = 0; i < queue.length; i++) {
    const at = roots.indexOf(queue[i]!);
    if (at >= 0) return at;
    for (const o of adj.get(queue[i]!) ?? []) {
      if (!seen.has(o)) {
        seen.add(o);
        queue.push(o);
      }
    }
  }
  return -1;
}

/**
 * Make another panel the one that stays flat (in its own piece: the main body or an extra
 * part). Hinges are turned around where needed so the parent is always the side nearer to
 * the new base. The folded result is the same shape (only its position in space changes).
 */
export function rootAt(setup: FoldSetup, newRootId: string): FoldSetup {
  if (!setup.panels.some((p) => p.id === newRootId)) return setup;
  const roots = rootsOf(setup);
  if (roots.includes(newRootId)) return setup;
  const piece = pieceOf(setup, newRootId);
  if (piece < 0) return setup;
  const adj = new Map<string, FoldHingeSpec[]>();
  for (const h of setup.hinges) {
    (adj.get(h.parentId) ?? adj.set(h.parentId, []).get(h.parentId)!).push(h);
    (adj.get(h.childId) ?? adj.set(h.childId, []).get(h.childId)!).push(h);
  }
  const seen = new Set([newRootId]);
  const queue = [newRootId];
  const next = new Map<string, FoldHingeSpec>();
  while (queue.length) {
    const cur = queue.shift()!;
    for (const h of adj.get(cur) ?? []) {
      const other = h.parentId === cur ? h.childId : h.parentId;
      if (seen.has(other)) continue;
      seen.add(other);
      next.set(h.id, { ...h, parentId: cur, childId: other });
      queue.push(other);
    }
  }
  const hinges = setup.hinges.map((h) => next.get(h.id) ?? h);
  if (piece === 0) return { ...setup, rootId: newRootId, hinges };
  return { ...setup, hinges, parts: (setup.parts ?? []).map((p, i) => (i === piece - 1 ? { ...p, rootId: newRootId } : p)) };
}

/**
 * Make a panel the base of its piece AND, for the main body, the panel that lies on the ground in 3D, so
 * the box stands on the base with that whole side touching the floor. An extra part keeps the ground as it was.
 */
export function makeBase(setup: FoldSetup, newRootId: string): FoldSetup {
  const next = rootAt(setup, newRootId);
  return next.rootId === newRootId ? setGround(next, newRootId) : next;
}

/** Change how an extra part is placed in 3D. */
export function updatePart(setup: FoldSetup, rootId: string, placement: PartPlacement): FoldSetup {
  return { ...setup, parts: (setup.parts ?? []).map((p) => (p.rootId === rootId ? { ...p, placement } : p)) };
}

/** Rename a piece (empty = back to the default name) or change when it folds. */
export function updatePartMeta(setup: FoldSetup, rootId: string, patch: { name?: string; timing?: "together" | "after" }): FoldSetup {
  return {
    ...setup,
    parts: (setup.parts ?? []).map((p) => {
      if (p.rootId !== rootId) return p;
      const { name: _n, timing: _t, ...rest } = p;
      void _n;
      void _t;
      const name = patch.name !== undefined ? patch.name.trim().slice(0, 40) : p.name;
      const timing = patch.timing !== undefined ? patch.timing : p.timing;
      return { ...rest, ...(name ? { name } : {}), ...(timing === "after" ? { timing } : {}) };
    }),
  };
}

/** Rename the main body (empty = back to "Main body"). */
export function setMainName(setup: FoldSetup, name: string): FoldSetup {
  const { mainName: _old, ...rest } = setup;
  void _old;
  const n = name.trim().slice(0, 40);
  return n ? { ...rest, mainName: n } : rest;
}

/** The name of the piece whose base panel is `rootId`: the one the admin gave it, else "Main body" or "Part 2", "Part 3"... */
export function pieceNameOf(setup: FoldSetup, rootId: string): string {
  if (rootId === setup.rootId) return setup.mainName || "Main body";
  const i = (setup.parts ?? []).findIndex((p) => p.rootId === rootId);
  return (i >= 0 ? setup.parts![i]!.name : undefined) || `Part ${i + 2}`;
}

/**
 * Swap the main body with an extra part: the part's piece becomes the main one, the old main takes its place.
 * Names go with the pieces. Parts that were placed against the part (or the old main) follow it.
 */
export function makeMain(setup: FoldSetup, partRootId: string): FoldSetup {
  const parts = setup.parts ?? [];
  const chosen = parts.find((p) => p.rootId === partRootId);
  if (!chosen) return setup;
  const oldRoot = setup.rootId;
  const swap = (id: string | undefined) => (id === partRootId ? oldRoot : id === oldRoot ? partRootId : id);
  const { mainName: _old, mainAt, ...rest } = setup;
  void _old;
  return {
    ...rest,
    rootId: partRootId,
    ...(chosen.name ? { mainName: chosen.name } : {}),
    ...(chosen.at ? { mainAt: chosen.at } : {}),
    parts: parts.map((p) => {
      const placement = p.placement.relativeTo !== undefined ? { ...p.placement, relativeTo: swap(p.placement.relativeTo) } : p.placement;
      if (p.rootId !== partRootId) return { ...p, placement };
      // the old main body becomes this part: it keeps the main body's name and is placed against the new main body
      const { relativeTo: _r, ...free } = placement;
      void _r;
      const { name: _n, link: _l, seat: _s, at: _a, ...noName } = p;
      void _n;
      void _l;
      void _s;
      void _a;
      return { ...noName, rootId: oldRoot, placement: free, ...(setup.mainName ? { name: setup.mainName } : {}), ...(mainAt ? { at: mainAt } : {}) };
    }),
  };
}

/** Index of the piece (0 = main body, 1.. = extra parts, in order) each panel belongs to. */
export function pieceMap(setup: FoldSetup): Map<string, number> {
  const roots = rootsOf(setup);
  const children = new Map<string, string[]>();
  for (const h of setup.hinges) (children.get(h.parentId) ?? children.set(h.parentId, []).get(h.parentId)!).push(h.childId);
  const out = new Map<string, number>();
  roots.forEach((r, i) => {
    out.set(r, i);
    const queue = [r];
    for (let k = 0; k < queue.length; k++) {
      for (const c of children.get(queue[k]!) ?? []) {
        if (!out.has(c)) {
          out.set(c, i);
          queue.push(c);
        }
      }
    }
  });
  return out;
}

/** The fold lines of one piece (0 = main body). Without a piece: all of them. */
function inPiece(setup: FoldSetup, piece: number | undefined): FoldHingeSpec[] {
  if (piece === undefined) return [...setup.hinges];
  const map = pieceMap(setup);
  return setup.hinges.filter((h) => (map.get(h.childId) ?? 0) === piece);
}

/** Every fold of the lines of one piece (or of all), in the order they happen. A line that folds twice is in it twice. */
export const sortedFolds = (setup: FoldSetup, piece?: number): FoldRow[] => inPiece(setup, piece).flatMap(foldsOf).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

/** Distinct fold steps in the order they happen (of one piece, or of all). */
export const stepsOf = (setup: FoldSetup, piece?: number): number[] => [...new Set(sortedFolds(setup, piece).map((f) => f.order))].sort((a, b) => a - b);

/** Fold lines, each once, by the step they last fold in (ties keep a stable order); of one piece, or of all. */
export const sortedHinges = (setup: FoldSetup, piece?: number): FoldHingeSpec[] => inPiece(setup, piece).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

/**
 * Set the angle (and optionally the direction) of every fold line in one step of a piece at once.
 * A sheet with many petals has dozens of lines that fold the same way: this saves editing them one by one.
 * `direction` 1 = inward (the print stays outside), -1 = outward; absent = each line keeps its own direction.
 * The angle is a whole number of degrees from 1 to 180.
 */
export function setStepAngle(setup: FoldSetup, piece: number, step: number, angleDeg: number, direction?: 1 | -1): FoldSetup {
  const a = Math.min(180, Math.max(1, Math.round(Number.isFinite(angleDeg) ? angleDeg : 90)));
  const keys = new Set(sortedFolds(setup, piece).filter((f) => f.order === step).map((f) => f.key));
  return mapFolds(setup, (f) => (keys.has(f.key) ? { angleDeg: (direction ?? (f.angleDeg < 0 ? -1 : 1)) * a } : undefined));
}

/**
 * Give every fold line of one step of a piece a new step number, then close the gaps (1, 3, 3, 7 becomes 1, 2, 2, 3).
 * A number another step already has joins that step (the lines fold together); a number between two steps puts the lines between them;
 * a number past the last one makes them the last step. The number is a whole number from 1 to 100.
 */
export function setStepNumber(setup: FoldSetup, piece: number, step: number, toStep: number): FoldSetup {
  const to = Math.min(100, Math.max(1, Math.round(Number.isFinite(toStep) ? toStep : step)));
  const keys = new Set(sortedFolds(setup, piece).filter((f) => f.order === step).map((f) => f.key));
  if (keys.size === 0 || to === step) return setup;
  return compactOrders(mapFolds(setup, (f) => (keys.has(f.key) ? { order: to } : undefined)));
}

/**
 * Move every fold line of one piece one step later (`delta` 1) or earlier (-1): "Step +" and "Step -".
 * The order of the lines stays; only the numbers change. Nothing happens when a line would pass step 1 or step 100.
 */
export function shiftSteps(setup: FoldSetup, piece: number, delta: 1 | -1): FoldSetup {
  const folds = sortedFolds(setup, piece);
  if (folds.length === 0 || folds.some((f) => f.order + delta < 1 || f.order + delta > 100)) return setup;
  const keys = new Set(folds.map((f) => f.key));
  return mapFolds(setup, (f) => (keys.has(f.key) ? { order: f.order + delta } : undefined));
}

/**
 * The steps of the `touched` pieces were renumbered (`before` to `after`). Step numbers count across the pieces, so a piece that
 * starts after the last step of a renumbered one keeps starting after it: it moves along when that piece gets more or fewer steps.
 */
function moveAlong(before: FoldSetup, after: FoldSetup, touched: ReadonlySet<number>): FoldSetup {
  const last = (setup: FoldSetup, piece: number) => Math.max(...stepsOf(setup, piece));
  const by = new Map<string, number>();
  for (let piece = 0; piece <= (before.parts?.length ?? 0); piece++) {
    if (touched.has(piece)) continue;
    const start = stepsOf(before, piece)[0];
    const earlier = [...touched].filter((t) => start !== undefined && last(before, t) < start);
    if (!earlier.length) continue;
    const shift = Math.max(...earlier.map((t) => last(after, t))) - Math.max(...earlier.map((t) => last(before, t)));
    for (const h of inPiece(before, piece)) by.set(h.id, shift);
  }
  return mapFolds(after, (f) => (by.get(f.id) ? { order: f.order + by.get(f.id)! } : undefined));
}

/**
 * Move one fold (`key`, see FoldRow) to another place in its piece's sequence and renumber that piece's steps one by one, from the
 * number it starts at. Folds that shared a step keep sharing it. The moved one gets its own step, unless it is
 * dropped between two folds of the same step: then it joins them (or comes right after them, when its line already folds in that step).
 */
export function moveHinge(setup: FoldSetup, key: string, toIndex: number): FoldSetup {
  const line = setup.hinges.find((h) => foldsOf(h).some((f) => f.key === key));
  if (!line) return setup;
  const piece = pieceMap(setup).get(line.childId) ?? 0;
  const list = sortedFolds(setup, piece);
  const from = list.findIndex((f) => f.key === key);
  if (from < 0) return setup;
  let to = Math.min(list.length - 1, Math.max(0, Math.round(toIndex)));
  if (to === from) return setup;
  const moved = list[from]!;
  const rest = list.filter((f) => f.key !== key);
  const joinsAt = (i: number) => (rest[i - 1] && rest[i] && rest[i - 1]!.order === rest[i]!.order ? rest[i]!.order : null);
  const taken = (step: number | null) => step !== null && rest.some((f) => f.id === moved.id && f.order === step);
  while (taken(joinsAt(to))) to += 1;
  const joins = joinsAt(to);
  const seq = [...rest.slice(0, to), moved, ...rest.slice(to)];
  const group = (f: FoldRow) => (f.key === key ? (joins ?? `own:${key}`) : f.order);
  const order = new Map<string, number>();
  let n = list[0]!.order - 1;
  seq.forEach((f, i) => {
    if (i === 0 || group(f) !== group(seq[i - 1]!)) n += 1;
    order.set(f.key, n);
  });
  return moveAlong(setup, mapFolds(setup, (f) => (order.has(f.key) ? { order: order.get(f.key)! } : undefined)), new Set([piece]));
}

/**
 * Quick sort: fold the listed lines one after another, in the given order (step 1, 2, 3...).
 * Lines that are not listed come after them and keep their current order and any steps they
 * share. Unknown and repeated ids in the list are skipped.
 */
export function applyFoldSequence(setup: FoldSetup, ids: readonly string[]): FoldSetup {
  const seen = new Set<string>();
  return applyFoldSteps(setup, ids.filter((id) => !seen.has(id) && (seen.add(id), true)).map((id, i) => ({ id, step: i + 1 })));
}

/**
 * Quick sort with steps: every listed line gets the step it was given, and lines given the same step fold together.
 * A line listed in several steps folds in each of them, to the angle given there (its own angle when none is given): that is how
 * a panel is bent one way and later the other. What it did before is replaced, so a line listed once folds once.
 * The steps used are numbered one by one in order (so 1, 3, 3 becomes 1, 2, 2), from the number the sorted piece starts at, and
 * they count across pieces: a lid sorted into step 3 folds after the main body's steps 1 and 2. A piece's lines that are not
 * listed come after its listed ones and keep their current order and any steps they share. Unknown lines, and a line listed
 * twice in one step, are skipped.
 */
export function applyFoldSteps(setup: FoldSetup, items: readonly { readonly id: string; readonly step: number; readonly angleDeg?: number }[]): FoldSetup {
  const known = new Set(setup.hinges.map((h) => h.id));
  const seen = new Set<string>();
  const chosen = items.filter((it) => known.has(it.id) && Number.isFinite(it.step) && !seen.has(`${it.step} ${it.id}`) && (seen.add(`${it.step} ${it.id}`), true));
  if (!chosen.length) return setup;
  const map = pieceMap(setup);
  const pieceOfLine = new Map(setup.hinges.map((h) => [h.id, map.get(h.childId) ?? 0]));
  const touched = new Set(chosen.map((it) => pieceOfLine.get(it.id)!));
  const used = [...new Set(chosen.map((it) => it.step))].sort((a, b) => a - b);
  const start = Math.min(...[...touched].map((piece) => stepsOf(setup, piece)[0]!));
  const listed = new Map<string, typeof chosen>();
  for (const it of chosen) listed.set(it.id, [...(listed.get(it.id) ?? []), it]);
  // The folds of the lines that are not listed keep their relative steps: those with the same old step still share one new step.
  const order = new Map<string, number>();
  for (const piece of touched) {
    let n = start + Math.max(...chosen.filter((it) => pieceOfLine.get(it.id) === piece).map((it) => used.indexOf(it.step)));
    let last: number | null = null;
    for (const f of sortedFolds(setup, piece).filter((x) => !listed.has(x.id))) {
      if (f.order !== last) n += 1;
      last = f.order;
      order.set(f.key, n);
    }
  }
  const rest = mapFolds(setup, (f) => (order.has(f.key) ? { order: order.get(f.key)! } : undefined));
  const next = { ...rest, hinges: rest.hinges.map((h) => (listed.has(h.id) ? withFolds(h, listed.get(h.id)!.map((it) => ({ order: start + used.indexOf(it.step), angleDeg: it.angleDeg ?? h.angleDeg }))) : h)) };
  return moveAlong(setup, next, touched);
}

/**
 * Close gaps in the step numbers (1, 3, 3, 7 becomes 1, 2, 2, 3). They count across the pieces, so what folds together still does, and a
 * piece that goes to its place in a step of its own (its seat) keeps its turn.
 */
export function compactOrders(setup: FoldSetup): FoldSetup {
  const moves = (setup.parts ?? []).flatMap((p) => (p.seat ? [p.seat.step] : []));
  const steps = [...new Set([...stepsOf(setup), ...moves])].sort((a, b) => a - b);
  const next = mapFolds(setup, (f) => ({ order: steps.indexOf(f.order) + 1 }));
  return moves.length > 0 ? { ...next, parts: next.parts!.map((p) => (p.seat ? { ...p, seat: { ...p.seat, step: steps.indexOf(p.seat.step) + 1 } } : p)) } : next;
}

/** How many steps the whole fold takes, one after another: pieces that fold in the same time share their step numbers, an "after" piece adds its own. */
export function stepCount(setup: FoldSetup): number {
  const groups: number[][] = [[0]];
  (setup.parts ?? []).forEach((p, i) => (p.timing === "after" ? groups.push([i + 1]) : groups[groups.length - 1]!.push(i + 1)));
  return groups.reduce((sum, pieces) => sum + new Set(pieces.flatMap((piece) => stepsOf(setup, piece))).size, 0);
}

/** Number of hinges between a panel and the base panel. */
export function depthOf(setup: FoldSetup): Map<string, number> {
  const roots = rootsOf(setup);
  const depth = new Map<string, number>(roots.map((r) => [r, 0]));
  const queue = [...roots];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const h of setup.hinges) {
      if (h.parentId === cur && !depth.has(h.childId)) {
        depth.set(h.childId, depth.get(cur)! + 1);
        queue.push(h.childId);
      }
    }
  }
  return depth;
}

/** Short stable text for a set of lines, used to notice that the dieline changed under a fold setup. */
export function linesKey(flat: { cut: readonly { pts: readonly number[]; closed: boolean }[]; crease: readonly { pts: readonly number[]; closed: boolean }[] }): string {
  let h = 2166136261;
  const feed = (n: number) => {
    h ^= Math.round(n * 1000);
    h = Math.imul(h, 16777619);
  };
  for (const group of [flat.cut, flat.crease]) {
    feed(group.length);
    for (const p of group) {
      feed(p.closed ? 1 : 0);
      feed(p.pts.length);
      for (const v of p.pts) feed(v);
    }
  }
  return (h >>> 0).toString(36);
}

/** Choose the panel that lies flat on the ground in 3D (its printed side down); null = automatic. */
export function setGround(fold: FoldSetup, panelId: string | null): FoldSetup {
  const { groundId: _old, ...rest } = fold;
  void _old;
  return panelId && fold.panels.some((p) => p.id === panelId) ? { ...rest, groundId: panelId } : rest;
}

/** Choose the panel that faces the viewer in 3D (the front of the box); null = automatic. */
export function setFront(fold: FoldSetup, panelId: string | null): FoldSetup {
  const { frontId: _old, ...rest } = fold;
  void _old;
  return panelId && fold.panels.some((p) => p.id === panelId) ? { ...rest, frontId: panelId } : rest;
}

/** How far the box stands above the floor in 3D, mm (negative = lower). 0 is the floor and is not stored. */
export function setLift(fold: FoldSetup, mm: number): FoldSetup {
  const { lift: _old, ...rest } = fold;
  void _old;
  return Number.isFinite(mm) && mm !== 0 ? { ...rest, lift: Math.min(MAX_LIFT_MM, Math.max(-MAX_LIFT_MM, mm)) } : rest;
}

/** Whether the box may turn about the vertical while it folds; on is the default and is not stored. */
export function setTurnWhileFolding(fold: FoldSetup, on: boolean): FoldSetup {
  const { turnWhileFolding: _old, ...rest } = fold;
  void _old;
  return on ? rest : { ...rest, turnWhileFolding: false };
}

/**
 * Replace the box settings. Empty fields are dropped, and nothing left removes them (the page then
 * uses its guessed values).
 */
export function setConstruction(fold: FoldSetup, c: Construction | null): FoldSetup {
  const { construction: _old, ...rest } = fold;
  void _old;
  const clean = c ? (Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined && !(typeof v === "object" && v !== null && Object.keys(v).length === 0))) as Construction) : null;
  return clean && Object.keys(clean).length > 0 ? { ...rest, construction: clean } : rest;
}
