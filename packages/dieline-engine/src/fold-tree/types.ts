import type { Vec2 } from "../primitives/vec2";

/**
 * - closure: outer lid/bottom panel, printed side faces outward.
 * - bottom-flap: outer layer of a glued (crash-lock) bottom, printed outward.
 * - lock-flap: inner layer of a crash-lock bottom, rests on the other half.
 * - glue-flap: any area that receives glue (side seam strip, crash-lock tabs).
 */
export type PanelRole = "body" | "closure" | "tuck" | "dust-flap" | "glue-flap" | "bottom-flap" | "lock-flap";

/** A flat piece of board, polygon in flat sheet coordinates (mm, y down). */
export interface Panel {
  readonly id: string;
  readonly role: PanelRole;
  readonly label: string;
  readonly polygon: readonly Vec2[];
  /**
   * Optional bulge per edge (edge i = vertex i -> i+1), DXF convention; see
   * primitives/arc.ts. Missing or 0 = straight. Hinge edges must be straight.
   */
  readonly bulges?: readonly number[];
  /** True if artwork may be printed on this panel (gets a safe area). */
  readonly printable: boolean;
  /** Window holes cut through this panel (flat polygons, fully inside the panel). Absent = none. */
  readonly holes?: readonly (readonly Vec2[])[];
  /**
   * Hard boards: how much further in (mm) the inside face ends at each edge (edge i = vertex i -> i+1) than the outside face, which is
   * the polygon. The edge is cut at a slant there, so two boards meet in a corner and none of them lies in the other. Absent = straight cuts.
   */
  readonly inset?: readonly number[];
}

/** One of the folds of a hinge that folds more than once: the step it happens in, and the angle the panel has at the end of it. */
export interface FoldStop {
  /** 1-based fold step. */
  readonly order: number;
  /** Where the panel is after this step, in degrees (not how far it moves): 0 = flat again, negative = the other way. */
  readonly angleDeg: number;
}

/**
 * A fold between two panels. `a`-`b` is the hinge segment in flat coordinates
 * and MUST coincide exactly with one edge of both parent and child polygons.
 * All folds bring the unprinted (inside) faces toward each other, i.e. the
 * printed side ends up outside the carton.
 */
export interface Hinge {
  readonly id: string;
  readonly parentId: string;
  readonly childId: string;
  readonly a: Vec2;
  readonly b: Vec2;
  /** Target fold angle when closed, in degrees (90 = right angle). */
  readonly foldAngleDeg: number;
  /**
   * Optional 1-based fold step for staged animation. Hinges with the same
   * number fold together; lower numbers fold first. See stagedHingeProgress().
   */
  readonly foldOrder?: number;
  /**
   * Folds of the same hinge in earlier steps, first one first: the panel goes to each angle in turn, and to `foldAngleDeg` in
   * step `foldOrder`, the last one. For a panel that is bent one way and later the other. They only matter while the box
   * folds: the closed box is `foldAngleDeg` alone. Absent = it folds once.
   */
  readonly earlier?: readonly FoldStop[];
  /**
   * Hard boards: how far (mm) under the inside face the fold turns. Their drawing can have the outside of the box: then the paper around
   * the boards bends on the line, and the boards stand inside it. Absent = 0: it turns about the inside face.
   */
  readonly depth?: number;
}

/**
 * Where an extra part (a second piece such as a lid, drawn next to the main body on the
 * same sheet) goes in 3D once everything is folded.
 * - closed: flipped over and set on top of the main body, like a closed lid.
 * - open: the same, then swung up about the back edge by `openDeg` (default 30).
 * - beside: stands next to the main body on the same ground.
 * - inside: set down inside the main body, on its floor (a tray or an insert).
 * - auto: inside when the part fits in the main body, otherwise closed on top.
 */
export type PartPlacementMode = "closed" | "open" | "beside" | "inside" | "auto";

/** Which side of the reference piece a "beside" part stands on. Front is the side a viewer sees first. */
export type PartSide = "right" | "left" | "front" | "back";

export interface PartPlacement {
  readonly mode: PartPlacementMode;
  /** Only for "open": how far the part is lifted, 0..120 degrees. */
  readonly openDeg?: number;
  /** Only for "beside": the side it stands on (default right). */
  readonly side?: PartSide;
  /**
   * Distance in mm: the gap to the reference piece for "beside", the lift above the rim for
   * "closed" and "open", the lift above the floor for "inside". Default 0 (beside: a little space).
   */
  readonly gap?: number;
  /** Extra shift in mm after the part is placed: x to the right, y to the back, z up. */
  readonly offset?: { readonly x?: number; readonly y?: number; readonly z?: number };
  /** Base panel of the piece this one is placed against (default: the main body). */
  readonly relativeTo?: string;
  /**
   * How high (mm) the part is lifted at the middle of its move into place, so it passes over the
   * other piece instead of through it. Absent = automatic (enough to clear both pieces); 0 = straight line.
   */
  readonly hop?: number;
  /**
   * Where the part starts. `from` puts it clear of the piece it is placed against, on that side (default: where it
   * lies on the sheet); x, y and z then shift it further, in mm (x to the right, y to the back, z up).
   * It folds there, then travels to its final place; at the end the shift is gone. Absent = where it lies.
   */
  readonly start?: { readonly from?: PartSide; readonly x?: number; readonly y?: number; readonly z?: number };
}

/**
 * An exact place for a part: glued to, or standing on, a panel of another piece. It goes there in a fold step of its own, so a
 * piece can be set down before the rest of the box closes around it (the tray of a book box), and from then on it moves with that panel.
 */
export interface PartRest {
  /** The panel it lies on. */
  readonly onId: string;
  /** Where the middle of the part's base panel goes, in the flat frame of that panel: x and y on the sheet, z above its inside face (mm). */
  readonly at: { readonly x: number; readonly y: number; readonly z: number };
  /**
   * Turn about that middle in degrees: first in the plane of the sheet (z), then about the x axis (180 = upside down, a lid;
   * -90 = standing on its lower edge), then about the upright axis of the panel it goes to (spin).
   */
  readonly turn?: { readonly x?: number; readonly z?: number; readonly spin?: number };
  /** The fold step it moves in. Numbered together with the steps of the hinges. */
  readonly step: number;
  /** It comes straight to its place from this far (mm, same frame as `at`). Absent = from above; all 0 = it has no way to go. */
  readonly from?: { readonly x?: number; readonly y?: number; readonly z?: number };
  /** `from` was chosen: it goes to that very point first, also when it waits closer to the box. Absent = from as near as it can. */
  readonly exact?: true;
  /**
   * How far out of the straight line it jumps on its way there, at the middle of the way (mm): x to the right and y to the bottom of the
   * sheet, up from the floor. Absent = automatic, up by a part of its own size. All 0 = no jump: it slides there.
   */
  readonly hop?: { readonly x?: number; readonly y?: number; readonly up?: number };
}

/** A second (third...) folded piece. Its panels hang off `rootId`, not off the main root. */
export interface FoldPart {
  readonly rootId: string;
  readonly placement: PartPlacement;
  /** Its exact place. When given, `placement` is not used. */
  readonly rest?: PartRest;
  /** Shown to the admin, e.g. "Lid". */
  readonly name?: string;
  /** "after": this piece starts folding when the previous piece has finished. Default: by its step numbers, which count across the pieces. */
  readonly timing?: "together" | "after";
}

/** Panels joined by hinges. Single source for flat layout (2D) and folding (3D). */
export interface FoldTree {
  readonly rootId: string;
  readonly panels: readonly Panel[];
  readonly hinges: readonly Hinge[];
  /** Extra separately folded pieces, placed relative to the main body (see FoldPart). */
  readonly parts?: readonly FoldPart[];
  /**
   * The panel that lies flat on the ground in 3D (its printed side faces down), e.g. the bottom
   * of a box. Absent = automatic (the sheet's own up direction, or the main base with extra parts).
   */
  readonly groundId?: string;
  /** How far (mm) the box stands above the floor in 3D; negative = it sinks into it. Absent = it rests on the floor. */
  readonly lift?: number;
  /**
   * The panel that faces the viewer in 3D when the box is closed (its printed side to the front). The model is
   * turned about the vertical for it, so what lies on the ground stays there. Absent = as the ground panel leaves it.
   */
  readonly frontId?: string;
  /**
   * Whether the box may turn about the vertical while it folds, when its ground panel is not the base. false = the ground
   * panel lies still, the way it lies in the closed box. Absent = true.
   */
  readonly turnWhileFolding?: boolean;
  /**
   * Cut segments lying on an edge shared by two panels (e.g. tuck-lock slits at
   * the ends of a tuck crease). Each must coincide exactly with one shared edge.
   */
  readonly slits?: readonly Slit[];
}

export interface Slit {
  readonly id: string;
  readonly a: Vec2;
  readonly b: Vec2;
}

/** Dimension annotation, rendered by the SVG/PDF backends. */
export interface LinearAnnotation {
  readonly id: string;
  readonly kind: "linear";
  readonly p1: Vec2;
  readonly p2: Vec2;
  /** Distance of the dimension line from p1-p2, along the normal (mm). */
  readonly offset: number;
  /** Text shown, e.g. "W 100.00". */
  readonly text: string;
}
