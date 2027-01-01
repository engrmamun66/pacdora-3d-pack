import { foldWindows, type FoldTree } from "@packaging/dieline-engine";

/** How fast a 3D view folds when it is played: this long for every step, so a box with many steps does not rush through them, ms. */
export const STEP_MS = 1800;
/** A fold of one or two steps still takes this long. */
export const MIN_PLAY_MS = 4000;
/** Nobody waits longer than this for a box to close. The fold editor has no such limit: there every step has to be seen. */
const MAX_PLAY_MS = 20_000;

/** How many steps the whole fold takes, one after another: pieces that fold in the same time share their step numbers. */
export function playSteps(tree: FoldTree): number {
  const parentOf = new Map(tree.hinges.map((h) => [h.childId, h.parentId]));
  const windows = foldWindows(tree);
  const steps = new Set<string>();
  for (const h of tree.hinges) {
    let root = h.parentId;
    // The count ends a walk that goes in a circle.
    for (let n = 0; n < tree.hinges.length && parentOf.has(root); n++) root = parentOf.get(root)!;
    for (const order of [...(h.earlier ?? []).map((f) => f.order), h.foldOrder]) if (order !== undefined) steps.add(`${windows.get(root)?.from ?? 0}/${order}`);
  }
  for (const p of tree.parts ?? []) if (p.rest) steps.add(`${windows.get(p.rootId)?.from ?? 0}/${p.rest.step}`);
  // Parts with a simple place all go there at the end, in one move.
  return Math.max(1, steps.size) + (tree.parts?.some((p) => !p.rest) ? 1 : 0);
}

/** How long it takes to fold from `from` (0 to 1) to the closed box, ms. */
export const playMs = (tree: FoldTree, from = 0): number => Math.max(MIN_PLAY_MS / 2, Math.min(MAX_PLAY_MS, Math.max(MIN_PLAY_MS, playSteps(tree) * STEP_MS)) * (1 - from));

/** The way through the time of a play (0 to 1) as an even pace with a soft start and end: an ease over the whole time would hurry the steps in the middle. */
export function playPace(t: number): number {
  const ramp = 0.08;
  const speed = 1 / (1 - ramp);
  if (t <= ramp) return (speed * t * t) / (2 * ramp);
  if (t >= 1 - ramp) return 1 - (speed * (1 - t) ** 2) / (2 * ramp);
  return speed * (t - ramp / 2);
}
