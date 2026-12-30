/**
 * A chip of the Quick sort bar: a fold line in one step. A line can be in several steps, so it can have several chips: the
 * panel then goes to the angle of each chip in turn (bent one way, and later the other).
 */
export interface QueuedLine {
  /** The chip itself. */
  key: string;
  /** The fold line. */
  id: string;
  step: number;
  /** Where the panel is after this step (0 = flat). Absent = the angle the line has in the fold setup. */
  angleDeg?: number;
}

const byStep = (a: QueuedLine, b: QueuedLine) => a.step - b.step;

/** Make room for a new empty step right after step `n`: the lines of the later steps move on by one. */
export function openStepAfter(queue: readonly QueuedLine[], n: number): QueuedLine[] {
  return queue.map((x) => (x.step > n ? { ...x, step: x.step + 1 } : x));
}

/** Two steps change places, each with all its lines. The list stays in step order. */
export function swapSteps(queue: readonly QueuedLine[], a: number, b: number): QueuedLine[] {
  return queue.map((x) => (x.step === a ? { ...x, step: b } : x.step === b ? { ...x, step: a } : x)).sort(byStep);
}

/**
 * Add a line to a step it is not in. A line that is already in another step stays there and folds again here, with the angle and
 * direction it has in the step before (or, when there is none, in the step after); the admin turns it round when that is wanted.
 * A flat step has no direction, so it is passed over. `lineAngle` = the angle of the line in the fold setup.
 */
export function addToStep(queue: readonly QueuedLine[], id: string, step: number, lineAngle: number): QueuedLine[] {
  const mine = queue.filter((x) => x.id === id).sort(byStep);
  if (mine.some((x) => x.step === step)) return [...queue];
  const key = `${id}#${Math.max(0, ...mine.map((x) => Number(x.key.slice(x.key.lastIndexOf("#") + 1)))) + 1}`;
  if (!mine.length) return [...queue, { key, id, step }];
  const bent = mine.map((x) => ({ step: x.step, angleDeg: x.angleDeg ?? lineAngle })).filter((x) => x.angleDeg !== 0);
  const near = bent.filter((x) => x.step < step).pop() ?? bent[0];
  // From here on every chip of the line has its own angle.
  const angles = queue.map((x) => (x.id === id && x.angleDeg === undefined ? { ...x, angleDeg: lineAngle } : x));
  return [...angles, { key, id, step, angleDeg: near?.angleDeg ?? lineAngle }];
}

/** Take a chip out. The line stays in its other steps; the last one left can not be flat, so it takes the line's own angle again. */
export function removeChip(queue: readonly QueuedLine[], key: string): QueuedLine[] {
  const gone = queue.find((x) => x.key === key);
  return withoutLoneFlat(queue.filter((x) => x.key !== key), gone?.id);
}

/** Drop a step with its chips; the later steps move up one. */
export function dropStep(queue: readonly QueuedLine[], n: number): QueuedLine[] {
  const left = queue.filter((x) => x.step !== n).map((x) => (x.step > n ? { ...x, step: x.step - 1 } : x));
  return queue.filter((x) => x.step === n).reduce<QueuedLine[]>((q, x) => withoutLoneFlat(q, x.id), left);
}

function withoutLoneFlat(queue: readonly QueuedLine[], id: string | undefined): QueuedLine[] {
  if (queue.filter((x) => x.id === id).length !== 1) return [...queue];
  return queue.map((x) => (x.id === id && x.angleDeg === 0 ? { key: x.key, id: x.id, step: x.step } : x));
}

/**
 * Put a chip in a step: before the chip `beforeKey`, or last in the step. The list stays in step order (the place within a step only
 * changes how it is listed). Null when its line is already in that step with another chip: a line folds once in a step.
 */
export function moveChip(queue: readonly QueuedLine[], key: string, step: number, beforeKey: string | null = null): QueuedLine[] | null {
  const item = queue.find((x) => x.key === key);
  if (!item || key === beforeKey) return [...queue];
  const to = Math.max(1, step);
  if (queue.some((x) => x.key !== key && x.id === item.id && x.step === to)) return null;
  const rest = queue.filter((x) => x.key !== key);
  const at = beforeKey === null ? -1 : rest.findIndex((x) => x.key === beforeKey);
  rest.splice(at < 0 ? rest.length : at, 0, { ...item, step: to });
  return rest.sort(byStep);
}

/** "90° in", "45° out" or "flat": which way a fold goes, for a line that folds more than once. */
export const foldNote = (angleDeg: number): string => (angleDeg === 0 ? "flat" : `${Math.abs(angleDeg)}° ${angleDeg < 0 ? "out" : "in"}`);
