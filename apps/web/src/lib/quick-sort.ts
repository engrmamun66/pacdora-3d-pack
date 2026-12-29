/** A fold line in the Quick sort bar and the step it was given. */
export interface QueuedLine {
  id: string;
  step: number;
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
