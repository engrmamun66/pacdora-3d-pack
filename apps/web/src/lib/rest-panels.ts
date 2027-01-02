/** A panel smaller than this share of the biggest one is a flap: it may hang below the box without lifting it off the floor. */
const FLAP_SHARE = 0.05;

const areaOf = (points: readonly { x: number; y: number }[]): number => {
  let sum = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]!;
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2;
};

/**
 * The ids of the panels a box may rest on in 3D (no ground panel set): every panel except the small flaps, such as the little corner pieces of
 * a lock bottom. Those can swing out below the box, and resting on them would leave the whole box hanging in the air.
 */
export function restingPanels(panels: readonly { id: string; polygon: readonly { x: number; y: number }[] }[]): Set<string> {
  const areas = panels.map((p) => [p.id, areaOf(p.polygon)] as const);
  const biggest = Math.max(0, ...areas.map(([, a]) => a));
  return new Set(areas.filter(([, a]) => a >= biggest * FLAP_SHARE).map(([id]) => id));
}
