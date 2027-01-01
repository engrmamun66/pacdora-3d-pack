import { z } from "zod";

/**
 * The paper patterns of the 3D views, and which one each board family shows (Settings > Paper patterns).
 * Read docs/paper-patterns.md before changing anything here: it has the rules and how to add a pattern.
 *
 * This file only says WHAT there is. How a texture is drawn is in components/viewer3d/paper-textures.ts (new ones) and
 * paper.ts (the "old-" ones). A component gets the chosen pattern with `usePaperPattern(family)`.
 */

/** The board families that have patterns: the ids of `MATERIAL_TYPES` (components/dielines/units.ts), in the same order. */
export const PAPER_FAMILIES = ["white-paperboard", "kraft-paperboard", "art-paper", "corrugated"] as const;
export type PaperFamily = (typeof PAPER_FAMILIES)[number];

/** A drawn paper surface. The "old-" ones are the look from before there were patterns: do not change how they are drawn. */
export type PaperTexture = "old-fibres" | "old-card" | "old-relief" | "natural" | "smooth" | "ribbed" | "recycled" | "soft" | "eggshell" | "linen" | "laid" | "leather" | "hammered" | "kraft-linen" | "brushed" | "diamond";

/** How the surface of a paper takes the light. */
export interface PaperSurface {
  /** Printed side: 0 = mirror, 1 = fully matt. */
  readonly roughness: number;
  /** Unprinted side. */
  readonly insideRoughness: number;
  /** Gloss of a coated paper, 0 to 1. */
  readonly gloss: number;
  /** How much the relief can be felt, 0 = flat. */
  readonly relief: number;
}

export interface PaperPattern {
  /** Saved in the database: never rename or reuse one. */
  readonly id: string;
  readonly name: string;
  /** One line for the admin. */
  readonly note: string;
  /** What is painted over the board colour; null = nothing. */
  readonly colour: PaperTexture | null;
  /** How strongly `colour` shows, 0 to 1. */
  readonly strength: number;
  /** What the light feels: a texture (the same one as `colour`, then the two lie exactly on each other), or the waves of a corrugated core. */
  readonly relief: PaperTexture | "waves";
  /** Shade the waves of the core into the colour too, 0 to 1 (corrugated board only). */
  readonly bands?: number;
  /** The waves lie open, without a liner over them: `bands` gets round ribs with a dark valley between them. */
  readonly open?: boolean;
  readonly surface: PaperSurface;
}

/** The first pattern of every family: the look the site always had. It is the default, so nothing changes until an admin picks another one. */
export const ORIGINAL = "original";

const original = (note: string, rest: Omit<PaperPattern, "id" | "name" | "note">): PaperPattern => ({ id: ORIGINAL, name: "Original", note, ...rest });
/** A pattern whose colour and relief come from the same texture. */
const made = (id: string, name: string, note: string, texture: PaperTexture, strength: number, surface: PaperSurface): PaperPattern => ({ id, name, note, colour: texture, strength, relief: texture, surface });

export const PAPER_PATTERNS: Readonly<Record<PaperFamily, readonly PaperPattern[]>> = {
  "white-paperboard": [
    original("Clay-coated card with a few faint grey fibres.", { colour: "old-card", strength: 0.2, relief: "old-relief", surface: { roughness: 0.58, insideRoughness: 0.85, gloss: 0, relief: 0.5 } }),
    made("smooth", "Smooth", "Even and clean, almost no grain.", "soft", 0.5, { roughness: 0.6, insideRoughness: 0.82, gloss: 0, relief: 0.35 }),
    made("eggshell", "Eggshell", "Soft small bumps, like uncoated art card.", "eggshell", 0.9, { roughness: 0.78, insideRoughness: 0.88, gloss: 0, relief: 1.8 }),
    made("linen", "Linen", "Pressed like woven cloth, as on premium boxes.", "linen", 0.9, { roughness: 0.68, insideRoughness: 0.86, gloss: 0, relief: 1.8 }),
    made("laid", "Laid", "Fine straight lines, like classic letter paper.", "laid", 0.9, { roughness: 0.78, insideRoughness: 0.88, gloss: 0, relief: 1.6 }),
    made("hammered", "Hammered", "Shallow round dents close together, like fine invitation card.", "hammered", 0.9, { roughness: 0.66, insideRoughness: 0.86, gloss: 0, relief: 1.8 }),
  ],
  "kraft-paperboard": [
    original("Long straw-like fibres and dark specks.", { colour: "old-fibres", strength: 1, relief: "old-relief", surface: { roughness: 0.88, insideRoughness: 0.94, gloss: 0, relief: 1.6 } }),
    made("natural", "Natural", "Mottled brown with a fine grain and small pale creases.", "natural", 1, { roughness: 0.9, insideRoughness: 0.94, gloss: 0, relief: 1.7 }),
    made("smooth", "Smooth", "Even brown with a hint of streaks along the paper.", "smooth", 1, { roughness: 0.74, insideRoughness: 0.9, gloss: 0, relief: 0.6 }),
    made("ribbed", "Ribbed", "Fine parallel lines, like kraft wrapping paper.", "ribbed", 1, { roughness: 0.82, insideRoughness: 0.92, gloss: 0, relief: 1.8 }),
    made("recycled", "Recycled", "Speckled with dark and light bits and thin hairs.", "recycled", 1, { roughness: 0.92, insideRoughness: 0.95, gloss: 0, relief: 1.4 }),
    made("linen", "Linen", "Brown card pressed like woven cloth, for gift and craft boxes.", "kraft-linen", 1, { roughness: 0.84, insideRoughness: 0.93, gloss: 0, relief: 1.7 }),
  ],
  "art-paper": [
    original("Smooth, white and glossy.", { colour: null, strength: 0, relief: "old-relief", surface: { roughness: 0.42, insideRoughness: 0.6, gloss: 0.45, relief: 0.12 } }),
    made("silk", "Silk matt", "No shine, soft to the eye: matt lamination.", "soft", 0.35, { roughness: 0.66, insideRoughness: 0.72, gloss: 0, relief: 0.2 }),
    made("linen", "Linen gloss", "Woven pressing under a shiny coat.", "linen", 0.75, { roughness: 0.42, insideRoughness: 0.62, gloss: 0.35, relief: 1.6 }),
    made("leather", "Leather", "Pressed like fine leather grain, with a light shine.", "leather", 0.8, { roughness: 0.46, insideRoughness: 0.64, gloss: 0.25, relief: 1.6 }),
    made("brushed", "Brushed", "Hair-thin lines along the sheet that catch the light.", "brushed", 0.8, { roughness: 0.4, insideRoughness: 0.62, gloss: 0.35, relief: 1.1 }),
    made("diamond", "Diamond", "Small pressed diamonds under a light shine, as on perfume boxes.", "diamond", 0.8, { roughness: 0.44, insideRoughness: 0.64, gloss: 0.3, relief: 1.6 }),
  ],
  corrugated: [
    original("Long fibres, with the waves of the core under them.", { colour: "old-fibres", strength: 1, relief: "waves", surface: { roughness: 0.92, insideRoughness: 0.95, gloss: 0, relief: 1.8 } }),
    made("natural", "Natural", "Mottled brown with a fine grain and small pale creases.", "natural", 1, { roughness: 0.92, insideRoughness: 0.95, gloss: 0, relief: 1.8 }),
    made("smooth", "Smooth", "Even brown liner, clean from close and from far.", "smooth", 1, { roughness: 0.84, insideRoughness: 0.92, gloss: 0, relief: 0.7 }),
    { id: "washboard", name: "Washboard", note: "The waves of the core show through the liner as soft bands.", colour: "natural", strength: 0.7, relief: "waves", bands: 0.6, surface: { roughness: 0.92, insideRoughness: 0.95, gloss: 0, relief: 3 } },
    made("recycled", "Recycled", "Speckled with dark and light bits and thin hairs.", "recycled", 1, { roughness: 0.94, insideRoughness: 0.96, gloss: 0, relief: 1.5 }),
    { id: "open-flute", name: "Open flute", note: "The waves lie open on the outside, as round ribs: single-face board.", colour: "natural", strength: 0.6, relief: "waves", bands: 1, open: true, surface: { roughness: 0.92, insideRoughness: 0.95, gloss: 0, relief: 5 } },
  ],
};

/** A 3D view that is not told what the board is: matt, with a light tooth and nothing painted on the colour. */
export const PLAIN_PAPER: PaperPattern = { id: "plain", name: "Plain", note: "", colour: null, strength: 0, relief: "old-relief", surface: { roughness: 0.75, insideRoughness: 0.9, gloss: 0, relief: 0.5 } };

/** The sample box on the layout icons. Fixed, not a setting: saved icons must keep matching new ones. */
export const ICON_PAPER: PaperPattern = { ...PLAIN_PAPER, id: "icon", colour: "old-fibres", strength: 1 };

/** A board family that is not in the list above. */
const UNKNOWN_PAPER: PaperPattern = { ...PLAIN_PAPER, id: "unknown", colour: "old-fibres", strength: 0.6, surface: { roughness: 0.75, insideRoughness: 0.9, gloss: 0, relief: 0.8 } };

/** The chosen pattern id of every family. */
export type PaperChoice = Readonly<Record<PaperFamily, string>>;

const each = <T>(value: (family: PaperFamily) => T) => Object.fromEntries(PAPER_FAMILIES.map((f) => [f, value(f)])) as Record<PaperFamily, T>;

export const DEFAULT_PAPER_CHOICE: PaperChoice = each(() => ORIGINAL);

/** For saving: every family, each with a pattern that it has. */
export const paperChoiceSchema: z.ZodType<PaperChoice> = z.object(each((f) => z.string().refine((id) => PAPER_PATTERNS[f].some((p) => p.id === id), "Pick a pattern from the list."))).strict();

/** Tolerant read of a stored value: a family that is missing, or has a pattern that is gone, shows the original. */
export function parsePaperChoice(raw: unknown): PaperChoice {
  const got = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return each((f) => PAPER_PATTERNS[f].find((p) => p.id === got[f])?.id ?? ORIGINAL);
}

const isFamily = (id: string | undefined): id is PaperFamily => PAPER_FAMILIES.some((f) => f === id);

/** The patterns to choose from for a board of this family, in order; none for a board without patterns. */
export const patternsOf = (family: string | undefined): readonly PaperPattern[] => (isFamily(family) ? PAPER_PATTERNS[family] : []);

/** Whether this board family has a pattern with this id (an id belongs to its family). */
export const hasPattern = (family: string | undefined, id: string): boolean => patternsOf(family).some((p) => p.id === id);

/**
 * The pattern a board of this family shows: the one `picked` for the project, else (none picked, or it is gone) the admin's `choice`.
 * The same object every time, so it can be compared and used as a dependency.
 */
export function paperPatternOf(family: string | undefined, choice: PaperChoice, picked?: string | null): PaperPattern {
  if (!isFamily(family)) return UNKNOWN_PAPER;
  const all = PAPER_PATTERNS[family];
  return all.find((p) => p.id === picked) ?? all.find((p) => p.id === choice[family]) ?? all[0]!;
}
