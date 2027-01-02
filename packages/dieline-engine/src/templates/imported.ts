import type { CreaseLine, CutSegment } from "../fold-tree/extract";
import { pieceRoots, restOf } from "../fold-tree/seat";
import type { FoldPart, Hinge, LinearAnnotation, Panel } from "../fold-tree/types";
import type { CheckResult, DielineGeometry, SafeArea } from "../geometry-types";
import type { Outline } from "../primitives/arc";
import { area, bounds, offsetPolygon } from "../primitives/polygon";
import { type Vec2, vec } from "../primitives/vec2";
import { ENGINE_VERSION, ParamValidationError } from "./carton-common";
import { CONSTRUCTION_DEFAULTS, DIM_KEYS, DIM_LABELS, partKey, DIM_NAMES, FACTOR_RANGE, FLAP_SIZE_KEYS, THICKNESS_RANGE, type DimKey, type SizeMode, importedPlan, predictNames, resolveConstruction, sizeTargets } from "./imported-construction";
import { type FoldSetup, validateFoldSetup } from "./imported-fold";
import { extendFoldLines } from "./imported-heal";
import { placeLines, placePieces } from "./imported-moves";
import { type PartSizes, type ResizePlan, sheetMap, slotEdits, stretchPlanOf } from "./imported-resize";
import type { GeneratorDefinition, ParamDescriptor } from "./registry";

/** Room (mm) between two pieces that lie on each other, so their faces do not flicker. */
const SEAT_CLEAR = 0.4;

/**
 * Dielines that were drawn elsewhere (imported from an SVG) as a generator.
 *
 * The shape is fixed. Without a fold setup these dielines have one flat sheet
 * panel (artwork, exports) and no 3D fold. With a FoldSetup (see imported-fold.ts)
 * the panels and hinges come from it and the dieline folds in 3D. The only
 * dimension is the overall width; the whole sheet is scaled uniformly.
 */

/** One drawn line, coordinates x,y,x,y,... in millimetres (y down). */
export interface FlatPath {
  readonly pts: readonly number[];
  readonly closed: boolean;
}

/** An imported dieline sorted into what each line means. */
export interface FlatDieline {
  readonly cut: readonly FlatPath[];
  /** Fold lines. */
  readonly crease: readonly FlatPath[];
  /** Bleed outlines drawn in the file (only used to suggest a default bleed). */
  readonly bleed: readonly FlatPath[];
  /** Reference lines such as the safe area (closed ones become safe areas). */
  readonly guide: readonly FlatPath[];
  /**
   * Ignored lines the admin chose to keep as an optional picture behind the dieline
   * (not part of the geometry, exports or 3D). Drawn faint on request.
   */
  readonly reference?: readonly FlatPath[];
}

export const IMPORTED_GENERATOR_ID = "svg-import";

export class ImportedDielineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportedDielineError";
  }
}

const toPoints = (p: FlatPath): Vec2[] => {
  const out: Vec2[] = [];
  for (let i = 0; i + 1 < p.pts.length; i += 2) {
    const v = vec(p.pts[i]!, p.pts[i + 1]!);
    const last = out[out.length - 1];
    if (!last || Math.hypot(v.x - last.x, v.y - last.y) > 1e-9) out.push(v);
  }
  const first = out[0];
  const end = out[out.length - 1];
  if (p.closed && first && end && out.length > 1 && Math.hypot(first.x - end.x, first.y - end.y) <= 1e-9) out.pop();
  return out;
};

/** Closed cut shapes, largest (the outer outline) first. */
function closedCutLoops(flat: FlatDieline): Vec2[][] {
  return flat.cut
    .filter((p) => p.closed)
    .map(toPoints)
    .filter((pts) => pts.length >= 3 && area(pts) > 1e-6)
    .sort((a, b) => area(b) - area(a));
}

/** Throws ImportedDielineError if the lines cannot make a dieline (used when an admin saves a template). */
export function assertImportable(flat: FlatDieline): void {
  if (closedCutLoops(flat).length === 0) {
    throw new ImportedDielineError("The Cut lines do not form a closed outline. Close the outer shape in the SVG, or mark the closed shape as Cut.");
  }
}

/** Ray-cast containment test (points exactly on the edge may go either way). */
function pointInPolygon(p: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * The separate pieces of the sheet: closed cut shapes that are not inside another one
 * (those are holes or cut-outs). Largest first. Usually one; a box with its lid drawn
 * next to it has two.
 */
function sheetPieces(loops: readonly Vec2[][]): Vec2[][] {
  const out: Vec2[][] = [];
  for (const l of loops) if (!out.some((o) => pointInPolygon(l[0]!, o))) out.push(l);
  return out;
}

/** Box around all the pieces. */
function unionBounds(pieces: readonly (readonly Vec2[])[]) {
  const all = pieces.map(bounds);
  return {
    min: vec(Math.min(...all.map((b) => b.min.x)), Math.min(...all.map((b) => b.min.y))),
    max: vec(Math.max(...all.map((b) => b.max.x)), Math.max(...all.map((b) => b.max.y))),
  };
}

const rectangle = (min: Vec2, max: Vec2): Vec2[] => [vec(min.x, min.y), vec(max.x, min.y), vec(max.x, max.y), vec(min.x, max.y)];

/** Width (mm) of the whole sheet's cut outline (all separate pieces together), as imported. */
export function importedCutSize(flat: FlatDieline): { width: number; height: number } {
  const loops = closedCutLoops(flat);
  if (loops.length === 0) throw new ImportedDielineError("No closed cut outline.");
  const b = unionBounds(sheetPieces(loops));
  return { width: b.max.x - b.min.x, height: b.max.y - b.min.y };
}

/** Starting parameters: original width, and the bleed the file itself drew (3 mm if none). */
export function importedDefaults(flat: FlatDieline): { width: number; bleed: number } {
  const loops = closedCutLoops(flat);
  if (loops.length === 0) throw new ImportedDielineError("No closed cut outline.");
  const cb = unionBounds(sheetPieces(loops));
  let bleed = 3;
  const bleeds = flat.bleed.filter((p) => p.closed).map(toPoints).filter((pts) => pts.length >= 3);
  const big = bleeds.sort((a, b) => area(b) - area(a))[0];
  if (big) {
    const bb = bounds(big);
    const d = Math.min(cb.min.x - bb.min.x, cb.min.y - bb.min.y, bb.max.x - cb.max.x, bb.max.y - cb.max.y);
    if (Number.isFinite(d) && d > 0.1 && d <= 20) bleed = Math.round(d * 10) / 10;
  }
  return { width: round1(cb.max.x - cb.min.x), bleed };
}

/**
 * Move paths from the imported frame into the frame of a generated dieline of overall
 * `width` (the same uniform scale about the outline's corner the generator uses).
 */
export function scaleImportedPaths(flat: FlatDieline, width: number, paths: readonly FlatPath[], fold?: FoldSetup | null, sizes: PartSizes = {}): FlatPath[] {
  const loops = closedCutLoops(flat);
  if (loops.length === 0) return [];
  const ob = unionBounds(sheetPieces(loops));
  const k = width / (ob.max.x - ob.min.x);
  const map = sheetMap(ob.min, k, importedPlan(fold), sizes);
  return placeLines(paths, fold).map((p) => {
    const pts: number[] = [];
    for (let i = 0; i + 1 < p.pts.length; i += 2) {
      const q = map(vec(p.pts[i]!, p.pts[i + 1]!));
      pts.push(q.x, q.y);
    }
    return { closed: p.closed, pts };
  });
}

const MAX_SEGMENTS = 60_000;

/** Generator for one imported dieline. `id` is only used as the geometry's template id. */
export function createImportedGenerator(templateId: string, drawn: FlatDieline, fold?: FoldSetup | null): GeneratorDefinition {
  // Fold lines that stop short of the outline (or run past it) are made longer or shorter, the same way the fold detection does it.
  const healed = extendFoldLines(drawn).flat;
  assertImportable(healed);
  if (fold) {
    const problems = validateFoldSetup(fold);
    if (problems.length > 0) throw new ImportedDielineError(problems[0]!);
  }
  // `width` is measured on the drawing of the file, also when the admin moved its pieces apart: a saved box keeps its size then.
  const { width: baseW } = importedCutSize(healed);
  const defaults = importedDefaults(healed);
  const origin = unionBounds(sheetPieces(closedCutLoops(healed))).min;
  const flat = placePieces(healed, fold);
  // Clients see and type the width the sheet really has, with the pieces at their place.
  const wider = flat === healed ? 1 : importedCutSize(flat).width / baseW;
  const plan = importedPlan(fold);
  const cons = plan ? resolveConstruction(fold?.construction, plan) : null;
  const minW = Math.max(10, round1(baseW * 0.05));
  const maxW = Math.min(5000, Math.max(minW + 1, round1(baseW * 20)));

  const generate = (input: unknown): DielineGeometry => {
    const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const issues: { path: string; message: string }[] = [];
    const read = (key: string, fallback: number, min: number, max: number, unit = " mm", times = 1) => {
      const v = raw[key];
      if (v === undefined || v === "") return fallback;
      if (typeof v !== "number" || !Number.isFinite(v)) {
        issues.push({ path: key, message: "must be a number" });
        return fallback;
      }
      if (v < min || v > max) issues.push({ path: key, message: `must be between ${times === 1 ? min : round1(min * times)} and ${times === 1 ? max : round1(max * times)}${unit}` });
      return v;
    };
    const width = read("width", defaults.width, minW, maxW, " mm", wider);
    const bleed = read("bleed", defaults.bleed, 0, 20);
    // The box settings: size mode, board thickness and the allowance used by the inner mode.
    let mode: SizeMode = cons?.sizeMode ?? "manufacture";
    if (plan && raw.sizeMode !== undefined && raw.sizeMode !== "") {
      if (raw.sizeMode === "manufacture" || raw.sizeMode === "inner") mode = raw.sizeMode;
      else issues.push({ path: "sizeMode", message: "must be manufacture or inner" });
    }
    // The board: with box settings it drives the sizes; without them (two pieces, flat only...) it only names the material.
    const thickness = read("thickness", cons?.thickness ?? fold?.construction?.thickness ?? CONSTRUCTION_DEFAULTS.thickness, THICKNESS_RANGE.min, THICKNESS_RANGE.max);
    const allowance = plan ? read("allowanceFactor", cons!.allowanceFactor, FACTOR_RANGE.min, FACTOR_RANGE.max, "") : 0;
    // The part sizes: left empty they start as the admin set (else as drawn, scaled with the sheet); typed, they must stay within 0.1x..10x of the scaled drawing.
    const scale0 = width / baseW;
    const typed: PartSizes = {};
    let targets: ReturnType<typeof sizeTargets> | null = null;
    if (plan && cons) {
      const limits = sizeTargets(plan, cons, scale0, { mode, thickness, allowance, typed: {} }).range;
      const typedParts: Record<string, number>[] = (plan.parts ?? []).map(() => ({}));
      for (const [key, lim] of Object.entries(limits)) {
        const v = raw[key];
        if (v === undefined || v === "") continue;
        if (typeof v !== "number" || !Number.isFinite(v)) {
          issues.push({ path: key, message: "must be a number" });
          continue;
        }
        const lo = round1(lim.min);
        const hi = round1(lim.max);
        if (v < lo || v > hi) issues.push({ path: key, message: `must be between ${lo} and ${hi} mm` });
        const ofPart = /^p(\d+)_(.+)$/.exec(key);
        if (ofPart) {
          const own = typedParts[Number(ofPart[1]) - 1];
          if (own) own[ofPart[2]!] = v;
        } else (typed as Record<string, number>)[key] = v;
      }
      targets = sizeTargets(plan, cons, scale0, { mode, thickness, allowance, typed: typedParts.length > 0 ? { ...typed, parts: typedParts } : typed });
      issues.push(...targets.problems);
    }
    const sizes: PartSizes = targets?.sizes ?? {};
    if (issues.length) throw new ParamValidationError(issues);

    const loops = closedCutLoops(flat);
    const pieces = sheetPieces(loops);
    const ob = unionBounds(pieces);
    const k = width / baseW;
    // Scale about the outline's corner so everything keeps its place relative to it, then stretch the chosen parts.
    const map = sheetMap(origin, k, plan, sizes);
    const mapAll = (pts: readonly Vec2[]) => pts.map(map);
    // A board thicker than the drawing pulls each dust flap's corner back from the closure beside it (a cut slot).
    const edits = slotEdits(plan, sizes, map);

    const cutLoops: Outline[] = loops.map((l) => ({ points: edits.active ? edits.loop(l) : mapAll(l) }));
    const outer = cutLoops[0]!.points;

    let segments = 0;
    const segs = (paths: readonly FlatPath[], prefix: string, withEdits = false): { id: string; a: Vec2; b: Vec2 }[] => {
      const out: { id: string; a: Vec2; b: Vec2 }[] = [];
      paths.forEach((p, pi) => {
        const raw = toPoints(p);
        // Open fold lines may end at a flap corner that moved, or run through it (then they are cut in two there).
        const lines: Vec2[][] = withEdits && edits.active && !p.closed ? edits.crease(raw) : [mapAll(raw)];
        lines.forEach((pts, li) => {
          const n = p.closed ? pts.length : pts.length - 1;
          for (let i = 0; i < n; i++) {
            const a = pts[i]!;
            const b = pts[(i + 1) % pts.length]!;
            if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-9) continue;
            if (++segments > MAX_SEGMENTS) throw new ImportedDielineError("This dieline has too many line segments.");
            out.push({ id: lines.length > 1 ? `${prefix}-${pi}-${li}-${i}` : `${prefix}-${pi}-${i}`, a, b });
          }
        });
      });
      return out;
    };
    // Open cut lines are slits; closed ones that are not the outline or a hole already are loops.
    const slitLines: CutSegment[] = segs(flat.cut.filter((p) => !p.closed), "slit");
    const creaseLines: CreaseLine[] = segs(flat.crease, "fold", true).map((s) => ({ ...s, hingeId: s.id, foldAngleDeg: 90 }));

    // One piece: the cut outline grown by the bleed. Several pieces: one box around all of them.
    const sheetBox = pieces.length > 1 ? unionBounds(pieces.map(mapAll)) : { min: vec(ob.min.x, ob.min.y), max: map(vec(ob.max.x, ob.max.y)) };
    let bleedLoop: readonly Vec2[] = pieces.length > 1 ? rectangle(sheetBox.min, sheetBox.max) : outer;
    if (bleed > 0) {
      if (pieces.length > 1) {
        bleedLoop = rectangle(vec(sheetBox.min.x - bleed, sheetBox.min.y - bleed), vec(sheetBox.max.x + bleed, sheetBox.max.y + bleed));
      } else {
        const grown = offsetPolygon(outer, bleed);
        const largest = [...grown].sort((a, b) => area(b) - area(a))[0];
        if (largest) bleedLoop = largest;
      }
    }

    const guides = flat.guide
      .filter((p) => p.closed)
      .map((p) => mapAll(toPoints(p)))
      .filter((pts) => pts.length >= 3);

    let panels: Panel[];
    let hinges: Hinge[];
    let rootId: string;
    let parts: FoldPart[] = [];
    let groundId: string | undefined;
    let frontId: string | undefined;
    let safeAreas: SafeArea[];
    if (fold) {
      panels = fold.panels.map((p) => {
        const polygon: Vec2[] = [];
        const own: Vec2[] = [];
        for (let i = 0; i + 1 < p.polygon.length; i += 2) own.push(vec(p.polygon[i]!, p.polygon[i + 1]!));
        polygon.push(...(edits.active ? edits.panel(p.id, own) : own.map(map)));
        return { id: p.id, role: p.role, label: p.label, polygon, printable: p.printable };
      });
      hinges = fold.hinges.map((h) => {
        const [a, b] = edits.hinge(h.id, vec(h.line[0], h.line[1]), vec(h.line[2], h.line[3]));
        return { id: h.id, parentId: h.parentId, childId: h.childId, a, b, foldAngleDeg: h.angleDeg, foldOrder: h.order, ...(h.earlier?.length ? { earlier: h.earlier } : {}) };
      });
      rootId = fold.rootId;
      groundId = fold.groundId;
      frontId = fold.frontId;
      const at = pieceRoots({ panels, hinges });
      parts = (fold.parts ?? []).map((q) => ({
        rootId: q.rootId,
        placement: q.placement,
        ...(q.seat && q.seat.level !== "hidden" ? { rest: restOf({ panels, hinges }, at, q.rootId, q.seat, { thickness, clear: SEAT_CLEAR, rise: thickness }) } : {}),
        ...(q.name ? { name: q.name } : {}),
        ...(q.timing ? { timing: q.timing } : {}),
      }));
      // A guide belongs to the panel that contains its first point (else its centre, else the root panel).
      safeAreas = guides.map((polygon) => {
        const centre = vec(polygon.reduce((a, v) => a + v.x, 0) / polygon.length, polygon.reduce((a, v) => a + v.y, 0) / polygon.length);
        const host = panels.find((p) => pointInPolygon(polygon[0]!, p.polygon)) ?? panels.find((p) => pointInPolygon(centre, p.polygon));
        return { panelId: host?.id ?? rootId, polygon };
      });
    } else {
      panels = [{ id: "sheet", role: "body", label: "Sheet", polygon: pieces.length > 1 ? rectangle(sheetBox.min, sheetBox.max) : outer, printable: true }];
      hinges = [];
      rootId = "sheet";
      safeAreas = guides.map((polygon) => ({ panelId: "sheet", polygon }));
    }
    // Closed cut shapes inside a panel (a window, a hand hole) are real holes: the 3D model is cut through there too.
    // A shape that touches the panel's edge or a fold is left out here (it would split the panel), like a window that does not fit.
    const innerLoops = cutLoops.filter((l, i) => cutLoops.filter((o, j) => j !== i && pointInPolygon(l.points[0]!, o.points)).length % 2 === 1);
    if (innerLoops.length > 0) {
      panels = panels.map((p) => {
        const mine = innerLoops.filter((l) => l.points.length >= 3 && l.points.every((v) => pointInPolygon(v, p.polygon)) && !p.polygon.some((v) => l.points.some((w) => Math.hypot(v.x - w.x, v.y - w.y) < 1e-6))).map((l) => l.points);
        return mine.length > 0 ? { ...p, holes: [...(p.holes ?? []), ...mine] } : p;
      });
    }
    const cutBounds = pieces.length > 1 ? sheetBox : bounds(outer);
    const bleedBounds = bounds(bleedLoop);
    const w = cutBounds.max.x - cutBounds.min.x;
    const h = cutBounds.max.y - cutBounds.min.y;
    const annotations: LinearAnnotation[] = [
      { id: "dim-width", kind: "linear", p1: vec(cutBounds.min.x, cutBounds.max.y), p2: vec(cutBounds.max.x, cutBounds.max.y), offset: bleed + 6, text: `Width ${w.toFixed(2)}` },
      { id: "dim-height", kind: "linear", p1: vec(cutBounds.min.x, cutBounds.min.y), p2: vec(cutBounds.min.x, cutBounds.max.y), offset: bleed + 6, text: `Height ${h.toFixed(2)}` },
    ];
    const checks: CheckResult[] = [
      { name: "Closed cut outline", pass: true, detail: `${cutLoops.length} closed ${cutLoops.length === 1 ? "shape" : "shapes"}, ${slitLines.length} open cut ${slitLines.length === 1 ? "segment" : "segments"}` },
      { name: "Fold lines", pass: true, detail: `${creaseLines.length} ${creaseLines.length === 1 ? "segment" : "segments"}` },
      fold
        ? { name: "Imported shape", pass: true, detail: "Fixed shape from an SVG file: only the overall size can change." }
        : { name: "Imported shape", pass: true, detail: "Fixed shape from an SVG file: only the overall size can change. No 3D fold." },
    ];
    if (cons) checks.push({ name: "Cut gap", pass: true, detail: `${round2(cons.cutGapFactor * thickness)} mm (${round2(cons.cutGapFactor)} x board thickness). The slots beside the dust flaps are ${round2(cons.cutGapFactor * (thickness - cons.thickness))} mm ${cons.cutGapFactor * (thickness - cons.thickness) >= 0 ? "wider" : "narrower"} than drawn for a ${round2(cons.thickness)} mm board.` });
    if (fold) checks.push({ name: "Folds into 3D", pass: true, detail: `${panels.length} ${panels.length === 1 ? "panel" : "panels"}, ${hinges.length} ${hinges.length === 1 ? "hinge" : "hinges"}` });

    return {
      unit: "mm",
      templateId,
      engineVersion: ENGINE_VERSION,
      params: {
        width,
        bleed,
        thickness: round2(thickness),
        ...(targets && cons
          ? {
              ...Object.fromEntries(Object.entries(targets.shown).map(([key, v]) => [key, round2(v)])),
              sizeMode: mode,
              thickness: round2(thickness),
              allowanceFactor: round2(allowance),
              cutGapFactor: round2(cons.cutGapFactor),
              slotDelta: round2(cons.cutGapFactor * (thickness - cons.thickness)),
            }
          : {}),
      },
      unverifiedDefaultsUsed: [],
      foldTree: { rootId, panels, hinges, ...(parts.length > 0 ? { parts } : {}), ...(groundId ? { groundId } : {}), ...(frontId ? { frontId } : {}), ...(fold?.turnWhileFolding === false ? { turnWhileFolding: false } : {}), ...(fold?.lift ? { lift: fold.lift } : {}) },
      cutLoops,
      slitLines,
      creaseLines,
      glueAreas: [],
      bleedLoop,
      safeAreas,
      annotations,
      cutBounds,
      bleedBounds,
      checks,
    };
  };

  return {
    id: IMPORTED_GENERATOR_ID,
    name: "Imported dieline",
    schemaVersion: 1,
    schemaKeys: plan && cons ? ["width", "bleed", ...DIM_KEYS, ...FLAP_SIZE_KEYS.filter((k) => plan.natural[k] !== undefined), ...partParams(plan, fold).map((d) => d.key), "sizeMode", "thickness", "allowanceFactor"] : ["width", "thickness", "bleed"],
    generate,
    params: [
      {
        key: "width",
        kind: "number",
        label: plan ? "Sheet width" : "Width",
        unit: "mm",
        group: "Dimensions",
        min: minW,
        max: maxW,
        step: 1,
        optional: true,
        ...(wider === 1 ? {} : { shownTimes: wider }),
        help: `Overall width of the flat shape. Height follows the original proportions (original ${round1(baseW * wider)} mm wide). The whole sheet is scaled.`,
      },
      ...(plan && cons ? boxParams(plan, cons, fold) : [{ key: "thickness", kind: "number", label: "Board thickness", unit: "mm", group: "Material", min: THICKNESS_RANGE.min, max: THICKNESS_RANGE.max, step: 0.05, optional: true, help: "The board this template is made of. The drawing keeps its size." } as ParamDescriptor]),
      { key: "bleed", kind: "number", label: "Bleed", unit: "mm", group: "Print", min: 0, max: 20, step: 0.5, optional: true, help: "Print area outside the cut line." },
    ],
  };
}

const sizeParam = (key: string, label: string, help: string, group: ParamDescriptor["group"] = "Dimensions", min = 1): ParamDescriptor => ({ key, kind: "number", label, unit: "mm", group, min, max: 5000, step: 1, optional: true, help });

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The options of the extra pieces (lid...), by how the admin linked each one to the main body. */
function partParams(plan: ResizePlan, fold?: FoldSetup | null): ParamDescriptor[] {
  const out: ParamDescriptor[] = [];
  const main = fold?.mainName || "the main body";
  const flapLabels = { tuckDepth: "tuck flap depth", glueFlapWidth: "glue flap width", dustFlapDepth: "dust flap depth" } as const;
  (plan.parts ?? []).forEach((q, idx) => {
    const stretch = stretchPlanOf(q);
    if (!stretch) return;
    const pre = (key: string) => partKey(idx + 1, key);
    if (q.mode === "own") {
      // Its own sizes, named like a main body's (the largest of the other two is the width...).
      const names = predictNames(stretch);
      const dims = [...DIM_KEYS].sort((a, b) => DIM_NAMES.indexOf(names[a]) - DIM_NAMES.indexOf(names[b]));
      for (const key of dims) out.push(sizeParam(pre(key), `${q.name} ${DIM_LABELS[names[key]].toLowerCase()}`, `${DIM_LABELS[names[key]]} of ${q.name}, on its own. Measured as Size mode says.`));
    } else {
      out.push(
        sizeParam(pre("boxHeight"), `${q.name} height`, `How tall ${q.name} stands. Its width and depth follow ${main}. Measured as Size mode says.`),
        // The fit gap may be negative; the engine checks the exact range.
        sizeParam(pre("gap"), `${q.name} fit gap`, `Space between ${q.name} and ${main} on each side. A negative gap makes ${q.name} fit inside.`, "Dimensions", -2500),
      );
    }
    for (const key of FLAP_SIZE_KEYS) {
      if (stretch.natural[key] === undefined) continue;
      out.push(sizeParam(pre(key), `${q.name} ${flapLabels[key]}`, `As drawn: ${round1(stretch.natural[key]!)} mm.`, "Flaps (advanced)"));
    }
  });
  return out;
}

/** The options of the dieline page that come from the box settings: sizes, size mode, material thickness, flaps. */
function boxParams(plan: ResizePlan, cons: NonNullable<ReturnType<typeof resolveConstruction>>, fold?: FoldSetup | null): ParamDescriptor[] {
  const dims = [...DIM_KEYS].sort((a, b) => DIM_NAMES.indexOf(cons.names[a]) - DIM_NAMES.indexOf(cons.names[b]));
  const dimHelp: Record<string, string> = {
    width: "Front/back panel width.",
    depth: "Side panel width (shown as Height).",
    height: "The longest side of the box (shown as Length).",
  };
  const out: ParamDescriptor[] = dims.map((key: DimKey) => sizeParam(key, DIM_LABELS[cons.names[key]], `${dimHelp[cons.names[key]]} Measured as Size mode says.`));
  const flapLabels = { tuckDepth: "Tuck flap depth", glueFlapWidth: "Glue flap width", dustFlapDepth: "Dust flap depth" } as const;
  for (const key of FLAP_SIZE_KEYS) {
    if (plan.natural[key] === undefined) continue;
    out.push(sizeParam(key, flapLabels[key], `As drawn: ${round1(plan.natural[key]!)} mm.`, "Flaps (advanced)"));
  }
  out.push(...partParams(plan, fold));
  out.push(
    {
      key: "sizeMode",
      kind: "enum",
      label: "Size mode",
      group: "Structure",
      options: [
        { value: "manufacture", label: "Manufacture (fold-to-fold)" },
        { value: "inner", label: "Inner (inside of the box)" },
      ],
    },
    { key: "thickness", kind: "number", label: "Board thickness", unit: "mm", group: "Material", min: THICKNESS_RANGE.min, max: THICKNESS_RANGE.max, step: 0.05, optional: true },
    {
      key: "allowanceFactor",
      kind: "number",
      label: "Allowance (x thickness)",
      unit: "factor",
      group: "Material",
      min: FACTOR_RANGE.min,
      max: FACTOR_RANGE.max,
      step: 0.1,
      optional: true,
      help: "Added to each dimension in inner size mode. Confirm with your printer.",
      showWhen: { key: "sizeMode", equals: "inner" },
    },
  );
  return out;
}
