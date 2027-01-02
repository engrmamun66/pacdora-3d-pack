"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import type { DielineGeometry, WatermarkSpec } from "@packaging/dieline-engine";
import { buildCartonModel, disposeCartonModel, type CartonModel, type TextureRect } from "@packaging/model3d";
import { cameraToView, STANDARD_VIEW, viewToCamera, type ViewSettings } from "@/lib/view-settings";
import { type Focus, shownView, startZoom, stepBack, storedView } from "@/lib/fold-focus";
import { restingPanels } from "@/lib/rest-panels";
import { layoutInstances, layoutView, type LayoutSpec } from "@/lib/scene-layout";
import { drawWatermark } from "@/lib/watermark-canvas";
import { PLAIN_PAPER, type PaperPattern } from "@/lib/paper-patterns";
import { FoldMarks } from "./fold-marks";
import { fluteEdge, flutePitch, paintPaper, paperRelief, reliefKey } from "./paper";
import { aimFillLights, ContactShadow, fillLights, fitShadow, FloorShadow, type FloorWeights, studioBackdrop, studioEnvironment } from "./studio";
import { useSceneTheme } from "./scene-theme";
import { toolPercent } from "./tool-look";
import { isTyping } from "@/lib/shortcut-target";
import { useSceneToolSettings } from "./scene-tools-provider";
import { changedShadow, DEFAULT_SHADOW, type ShadowSettings } from "@/lib/scene-tools";
import { viewKeys, zoomAmounts, zoomEase, zoomKey, type KeyView } from "./view-keys";

/**
 * The outside and inside of the carton as pictures: artwork (outside) or the board colour, with the paper pattern
 * and the watermark on them. `rect` is the part of the flat sheet (mm) both cover. The inside has the watermark
 * mirrored, so it reads the right way from inside the box.
 */
function boardPictures(geo: DielineGeometry, spec: WatermarkSpec | null, art: HTMLCanvasElement | null, artRect: TextureRect | null, outsideColor: string, insideColor: string, paper: PaperPattern | null, thickness: number, insideArt: HTMLCanvasElement | null = null): { outside: HTMLCanvasElement; inside: HTMLCanvasElement; rect: TextureRect } {
  let rect: TextureRect;
  let w: number;
  let h: number;
  if (art && artRect) {
    rect = artRect;
    w = art.width;
    h = art.height;
  } else {
    rect = sheetRect(geo);
    const px = Math.min(8, 4096 / Math.max(rect.width, rect.height));
    w = Math.ceil(rect.width * px);
    h = Math.ceil(rect.height * px);
  }
  const pxPerMm = w / rect.width;
  const make = (color: string, source: HTMLCanvasElement | null, mirror: boolean) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext("2d")!;
    if (source) c.drawImage(source, 0, 0, w, h);
    else {
      c.fillStyle = color;
      c.fillRect(0, 0, w, h);
      if (paper) paintPaper(c, w, h, paper, pxPerMm, color, thickness);
    }
    if (spec) drawWatermark(c, geo, spec, rect, pxPerMm, mirror);
    return canvas;
  };
  return { outside: make(outsideColor, art && artRect ? art : null, false), inside: make(insideColor, art && artRect ? insideArt : null, true), rect };
}

/**
 * How strong the lights are: the main light, the room around the box with its soft box overhead, and each of the weak lights from all
 * sides. A lot of light from all sides and little from above: white walls are white, and a white top still shows against a white backdrop.
 */
const STUDIO_LIGHT = { sun: 1.3, room: 0.7, overhead: 1, fill: 0.35 };
/** In a layout with auto focus: the most the camera comes closer for pieces that lie apart. */
const MAX_CLOSER = 1.35;
/** The harder light the layout icons were drawn in. Fixed: saved icons must keep matching new ones. */
const ICON_LIGHT = { sun: 1.75, room: 0.44, overhead: 3.2, fill: 0.5 };

/** Colours of the floor grid on each background: the two lines through the middle, and the others. */
const GRID = { light: [0x8f8f8a, 0xc4c4bf], dark: [0x8a8a90, 0x5c5d63] } as const;
/** Colour of the arrows that show the outside sizes: on the dark background a lighter blue, still dark enough to cross a white box. */
const SIZE_LINES = { light: 0x1d4ed8, dark: 0x4f8ff7 } as const;

/** The part of the flat sheet (mm) the pictures cover when there is no artwork: the cut outline and a little around it. */
function sheetRect(geo: DielineGeometry): TextureRect {
  const { min, max } = geo.cutBounds;
  return { minX: min.x - 2, minY: min.y - 2, width: max.x - min.x + 4, height: max.y - min.y + 4 };
}

/** The cut edge for the model: its colour and, on corrugated board, the flutes at their real distance. */
function edgeOptions(edge: { color: string; flute?: boolean; wrapped?: boolean } | undefined, thickness: number) {
  if (!edge) return {};
  return { wrappedEdges: Boolean(edge.wrapped), boardEdgeColor: edge.color, ...(edge.flute ? { boardEdgeTexture: fluteEdge(edge.color), edgePitchMm: flutePitch(thickness) * 2 } : {}) };
}

export interface CartonViewProps {
  /** Several copies of the box in an arrangement (a template layout) with its camera. Null/absent = the one box, as always. */
  layout?: LayoutSpec | null;
  geo: DielineGeometry;
  /** Outside artwork in flat-sheet space (already includes the board colour). */
  texture: HTMLCanvasElement | null;
  textureRect: TextureRect | null;
  /** Artwork for the inside, over the same part of the sheet as `texture` (papers glued inside a rigid box). Only used together with it. */
  insideArt?: HTMLCanvasElement | null;
  /** 0 = flat, 1 = closed. */
  progress: number;
  /** Only these hinges fold, the rest of the sheet stays flat at every fold amount (keep the array the same while its ids are). Null/absent = all of them. */
  onlyHinges?: readonly string[] | null;
  /** With `onlyHinges`, for a box of several boards: only these parts (by their base panel) go to their place. Keep the array the same while its ids are. */
  onlyParts?: readonly string[] | null;
  outsideColor: string;
  insideColor: string;
  /** Board thickness in mm, drawn as the real thickness of the panels. Default 0 (paper-thin). */
  thickness?: number;
  /** Printed faintly on the outside of the box (over the artwork, if any). null/absent = none. */
  watermark?: WatermarkSpec | null;
  /**
   * The paper: what is painted on the plain board colour (not on artwork: see `paperUnder`), and how it takes the light. Get it with
   * `usePaperPattern(family)`, never a fixed one, so the view follows the admin's choice (docs/paper-patterns.md). Default: plain matt paper.
   */
  paper?: PaperPattern | undefined;
  /** The cut edge of the board (with a thickness): its colour, and whether it shows corrugation. Default: a darker board colour. */
  boardEdge?: { color: string; flute?: boolean; /** The outside paper goes around it. */ wrapped?: boolean };
  /** What is behind the box: the photo studio in the colours of Settings > 3D view, light or dark as the visitor chose (default), or the plain light colour of the pages, for pictures that lie on it. Read once, when the view is created. */
  backdrop?: "studio" | "plain";
  className?: string;
  /** Slowly orbit the camera (the user can still drag). Default off. */
  autoRotate?: boolean;
  /** Transparent canvas instead of the studio background. Read once, when the view is created. */
  transparent?: boolean;
  /**
   * Rotate only: no wheel zoom, no panning, and vertical touch drags still scroll the page.
   * For decorative views that sit inside a scrolling page. Read once, when the view is created.
   */
  rotateOnly?: boolean;
  /** The light of the layout icons instead of the usual one. Read once, when the view is created. */
  iconLight?: boolean;
  /** Cast shadows. Read once, when the view is created. Default on. */
  shadows?: boolean;
  /** Draw the shadow from the start, with the usual light. Read once, when the view is created. Left out: the light and the shadow of Settings > 3D view. */
  shadowOn?: boolean;
  /** Size (mm) the camera is framed for, instead of the folded carton's size. Use it when the fold animation opens the sheet wide. */
  frameMm?: number;
  /** Camera the view starts with (and "reset view" returns to), e.g. set by an admin per template. Null = standard framing. */
  initialView?: ViewSettings | null;
  /** Called (at most once per frame) while the camera moves, with the current view. */
  onViewChange?: (v: ViewSettings) => void;
  /** Called once, on the frame after the box is first built and drawn (so a loading placeholder can go away). */
  onReady?: () => void;
  /** Called while the person moves the camera with the mouse or touch (drag, zoom), not for glides the view makes itself. */
  onUserView?: (v: ViewSettings) => void;
  /** Keep the camera where it is when the geometry changes, also when the person did not ask for that (`setKeepView`): while something is dragged. */
  holdView?: boolean;
  /**
   * While the box folds, the camera looks at the middle of everything that is shown and steps back as far as it takes to keep it in the
   * picture. The turn, zoom and shift the person chose are kept on top of it. For views with the checkbox: `useAutoFocus()`. Default off.
   */
  autoFocus?: boolean;
  /** Called with the id of the panel under the mouse (null when none, while dragging, or when the mouse leaves). */
  onPanelHover?: (id: string | null) => void;
  /** Called with the id of the panel the person clicks (a click, not a camera drag). Not called when the click misses the box. */
  onPanelClick?: (id: string) => void;
  /** Called with the id of the panel the person double-clicks. */
  onPanelDoubleClick?: (id: string) => void;
}

/** Camera angles in degrees. */
export interface Rotation {
  x: number;
  y: number;
  z: number;
}

/** The shadow of the box on the floor: whether it is drawn, which way the light comes from, how high it stands, how dark and how soft the shadow is. */

/** What the sizes tool shows: the whole box (each part), the size of every panel, or both, in this unit. */
export interface DimensionConfig {
  unit: "mm" | "in";
  /** Sizes of each part of the box. Default true. */
  box?: boolean;
  /** Width and height of every panel, on the panel. Default false. */
  panels?: boolean;
}

export interface CartonViewHandle {
  /** The carton object currently shown (for GLB export). */
  getModelObject(): THREE.Object3D | null;
  resetView(): void;
  /** The camera as a view (rotation, zoom, pan) plus the current fold amount; null before the model exists. With auto focus the zoom and pan are measured against what is shown now, so the same view fits at every fold amount. */
  getView(): ViewSettings | null;
  /** What is on screen as the starting view of a template (`initialView`), to be saved. */
  getStartView(): ViewSettings | null;
  /** Move the camera to a view. */
  setView(v: ViewSettings): void;
  /** Glide the camera to a view over `ms` (default 600), turning by the short way round; a new call replaces a running glide. */
  setViewSmooth(v: ViewSettings, ms?: number): void;
  /** Where the camera is turned, in degrees: x = tilt up/down, y = turn left/right, z = roll (the view turned like a tilted head); null before the model exists. */
  getRotation(): Rotation | null;
  /** Turn the camera to this tilt (x), turn (y) and/or roll (z), in degrees. Zoom and position are kept. */
  setRotation(r: Partial<Rotation>): void;
  /** Show or hide a floor grid (10 mm-style cells) behind the carton. */
  setGridVisible(on: boolean): void;
  isGridVisible(): boolean;
  /** The shadow settings now in force. */
  getShadow(): ShadowSettings;
  /** Change the shadow (any part): shown or hidden, light direction and height, darkness. */
  setShadow(patch: Partial<ShadowSettings>): void;
  /** Blink one panel softly (by its panel id) so it can be found on the box; null stops it. Kept when the box is rebuilt. */
  highlightPanel(id: string | null): void;
  /**
   * Write a name on each panel the camera can see (panel id -> text); null removes the names. The names follow the
   * panels while the box turns or folds, and stay when the box is rebuilt.
   */
  setPanelLabels(labels: Readonly<Record<string, string>> | null): void;
  /** Let the panel's name rise from the panel like a balloon, sway a little and fade out. */
  popLabel(id: string, text: string): void;
  /**
   * Show the size of every part of the box (width, depth, height) as arrows along its edges, the value at the middle of each
   * arrow, outside and (with a board thickness) inside, in this unit. null hides them. They follow the box while it folds.
   */
  setDimensions(cfg: DimensionConfig | null): void;
  getDimensions(): DimensionConfig | null;
  /**
   * Make a panel findable (null = stop). It blinks; if only its thickness side (or nothing) can be seen from the camera, then
   * with the view kept ("locked") an arrow points at where the panel is, otherwise the camera turns smoothly until its face is
   * seen, and returns when the panel is let go.
   */
  focusPanel(id: string | null): void;
  /**
   * Keep the camera (turn, tilt, roll, zoom, pan) when the model is rebuilt for new geometry, instead of framing
   * the new box from the standard position. Only the 3D object changes. The view is kept relative to the box size.
   */
  setKeepView(on: boolean): void;
  isKeepView(): boolean;
  /** Be told when the camera moves (dragging, buttons, reset). Returns the way to stop. */
  onRotation(cb: (r: Rotation) => void): () => void;
  /**
   * PNG (data URL) of the current view. With `size` it is drawn at exactly that many pixels
   * (same camera, the picture is just cut to that shape), and the view on screen is left as it was.
   */
  snapshot(size?: { width: number; height: number }): string | null;
  /**
   * Rebuild the model at this fold amount right now, without a React render (for smooth animation).
   * `hingeProgress` (hinge id -> 0..1) overrides single hinges, for staged folds.
   */
  setProgress(p: number, hingeProgress?: Readonly<Record<string, number>>): void;
  /**
   * Binary glTF of the carton as shown (metres, y up). With a watermark, it is printed on the outside
   * of the panels (over the artwork, if there is any), like on the flat sheet.
   */
  exportGlb(watermark?: WatermarkSpec | null): Promise<Blob>;
}

/** The zoom keys (plus and minus, view-keys.ts). A list that was chosen from keeps the focus but has no use for them, so there they work too. */
const addZoomView = viewKeys<KeyView & { zoom: (by: 1 | -1, repeat: boolean) => void }>((e, view) => {
  const by = zoomKey(e);
  if (!by || (isTyping(e.target) && !(e.target instanceof HTMLSelectElement))) return;
  const target = view();
  if (!target) return;
  e.preventDefault();
  target.zoom(by, e.repeat);
}, { overFirst: true });
/** How far those keys go: the zoom a saved view can have (lib/view-settings.ts). */
const KEY_ZOOM = [0.2, 10] as const;

/** Height (mm) of a box's bottom edge, just above the shadows on the floor. */
const FLOOR = 0.5;

/** Interactive 3D carton built from the engine's fold tree (three.js, no React renderer). */
export const CartonView = forwardRef<CartonViewHandle, CartonViewProps>(function CartonView(
  { geo, layout = null, texture, textureRect, insideArt = null, progress, onlyHinges = null, onlyParts = null, outsideColor, insideColor, thickness = 0, watermark = null, paper = PLAIN_PAPER, boardEdge, backdrop = "studio", className, autoRotate = false, transparent = false, iconLight = false, shadows = true, shadowOn, frameMm, rotateOnly = false, initialView = null, holdView = false, autoFocus = false, onViewChange, onUserView, onReady, onPanelHover, onPanelClick, onPanelDoubleClick },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  /** The pattern, when it has a colour to paint on the board. */
  const painted = paper.colour ? paper : null;
  const surface = paper.surface;
  const transparentAtStart = useRef(transparent);
  const backdropAtStart = useRef(backdrop);
  const shadowsAtStart = useRef(shadows);
  const iconLightAtStart = useRef(iconLight);
  const rotateOnlyAtStart = useRef(rotateOnly);
  const initialViewRef = useRef(initialView);
  const onViewChangeRef = useRef(onViewChange);
  const onUserViewRef = useRef(onUserView);
  /** True while the person moves the camera (and a moment after, while it settles). */
  const interacting = useRef(false);
  const onReadyRef = useRef(onReady);
  const onPanelHoverRef = useRef(onPanelHover);
  const onPanelClickRef = useRef(onPanelClick);
  const onPanelDoubleClickRef = useRef(onPanelDoubleClick);
  const readyFired = useRef(false);
  const progressRef = useRef(progress);
  /** The layout (an arrangement of copies), the copies added to the scene besides the main box, and the size and centre of the whole group (null = one box). */
  const layoutRef = useRef<LayoutSpec | null>(layout);
  /** `autoFocus` as the camera knows it: changed by its own effect, after the view on screen was read with the old value. */
  const focused = useRef(autoFocus);
  /** One box: the middle of all of it as it is now, and how much further back the camera is for it than for the closed box. Null in a layout, which measures its whole group. */
  const focus = useRef<Focus | null>(null);
  /** In a layout: how much more room the box takes as it is now than the closed one (1 = it is closed). */
  const apart = useRef(1);
  const appliedLayout = useRef<LayoutSpec | null>(layout);
  const extras = useRef<THREE.Object3D[]>([]);
  /** The faded materials of the floor reflection (made for it, so they are disposed with it). */
  const mirrorMats = useRef<THREE.Material[]>([]);
  const groupBounds = useRef<{ r: number; center: [number, number, number] } | null>(null);
  useEffect(() => {
    layoutRef.current = layout;
    initialViewRef.current = initialView;
    onViewChangeRef.current = onViewChange;
    onUserViewRef.current = onUserView;
    onReadyRef.current = onReady;
    onPanelHoverRef.current = onPanelHover;
    onPanelClickRef.current = onPanelClick;
    onPanelDoubleClickRef.current = onPanelDoubleClick;
    progressRef.current = progress;
  });
  /** The panel that blinks (id), the blink overlays now on the model, and their shared materials. */
  const blinkId = useRef<string | null>(null);
  const blinkMeshes = useRef<THREE.Mesh[]>([]);
  const blinkMats = useRef<{ front: THREE.MeshBasicMaterial; through: THREE.MeshBasicMaterial } | null>(null);
  /** The fold lines on the open board, so a flat sheet does not look like one plate, and what they were made for. */
  const marks = useRef<{ lines: FoldMarks; key: readonly unknown[] } | null>(null);
  /** Called every frame by the animation loop (moves the arrow that points at a hidden panel). */
  const arrowTick = useRef<() => void>(() => {});
  /** Called every frame: moves the panel names written over the picture. */
  const labelTick = useRef<() => void>(() => {});
  const labelsRef = useRef<Readonly<Record<string, string>> | null>(null);
  const labelBox = useRef<HTMLDivElement | null>(null);
  const labelEls = useRef(new Map<string, HTMLDivElement>());
  const labelFrame = useRef(0);
  // Dimension arrows (see setDimensions).
  const dimCfg = useRef<DimensionConfig | null>(null);
  const dimPanelGroup = useRef<THREE.Group | null>(null);
  const dimPanelTags = useRef<{ id: string; el: HTMLDivElement; at: THREE.Vector3; w: number; h: number }[]>([]);
  const dimPanelLines = useRef(new Map<string, THREE.LineSegments>());
  const dimFrame = useRef(0);
  const dimBox = useRef<HTMLDivElement | null>(null);
  const dimGroup = useRef<THREE.Group | null>(null);
  /** The space each piece of the box fills, measured as the box stands on its own (see `dimPose`). */
  const dimPieces = useRef<{ box: THREE.Box3; main: boolean }[]>([]);
  const dimTags = useRef<{ el: HTMLDivElement; at: THREE.Vector3; w: number; h: number }[]>([]);
  /** The box of a layout that the sizes are written on: the one in front. Null = the only box. */
  const dimObject = useRef<THREE.Object3D | null>(null);
  /** From the box as it stands on its own to where it is in the picture (`space`, and back), and from the main box to the one that is measured (`copy`, and back). */
  const dimPose = useRef({ space: new THREE.Matrix4(), back: new THREE.Matrix4(), copy: new THREE.Matrix4(), copyBack: new THREE.Matrix4() });
  const dimSide = useRef("");
  const dimTick = useRef<() => void>(() => {});
  /** How far the box stands up from the floor: 0 = a flat sheet, 1 = a box. */
  const standing = useRef(1);
  /** Half of the distance (mm) from the middle that the shadow maps cover: the size of the box, or more when its parts lie apart. */
  const shadowReach = useRef(100);
  /** What throws a shadow on the floor: the boxes, the space they fill, its size and how strongly each piece counts. `drawn`: its contact shadow is up to date. */
  const onFloor = useRef<{ boxes: THREE.Object3D[]; whole: THREE.Box3; r: number; weights: FloorWeights; drawn: boolean } | null>(null);
  const siteShadow = useSceneToolSettings().shadow;
  const theme = useSceneTheme();
  const themeRef = useRef(theme);
  const repaintTheme = useRef(() => {});
  const shadowCfg = useRef<ShadowSettings>(shadows && shadowOn === undefined ? siteShadow : { on: shadows && shadowOn === true, ...DEFAULT_SHADOW });
  const gridObj = useRef<THREE.GridHelper | null>(null);
  const gridOn = useRef(false);
  const keepView = useRef(false);
  /** `holdView` of the picture before: the change that ends a drag still keeps the camera. */
  const heldView = useRef(false);
  /** Cell size (mm) of the floor grid; set when the camera is framed. */
  const gridStep = useRef(10);
  /** How far (mm, from the centre of the floor) the model has reached on the floor since this geometry was set; the grid grows to cover it. */
  const gridReach = useRef(0);
  const gridReachGeo = useRef<unknown>(null);
  const rotationListeners = useRef(new Set<(r: Rotation) => void>());
  const rebuild = useRef<(p: number, hingeProgress?: Readonly<Record<string, number>>) => void>(() => {});
  /** What the camera looks at in the starting view, kept until the box or that view changes. */
  const startFocusOf = useRef<{ geo: DielineGeometry; thickness: number; progress: number; focus: Focus } | null>(null);
  /** The fold amount the model was last built at (an export rebuilds the model with the same fold). */
  const lastBuild = useRef<{ p: number; hp?: Readonly<Record<string, number>> }>({ p: progress });
  const three = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    sun: THREE.DirectionalLight;
    fill: THREE.DirectionalLight[];
    ground: FloorShadow;
    contact: ContactShadow;
    /** The paper's relief at the size of the sheet shown, kept until the board or the sheet changes. */
    relief: { key: string; tex: THREE.Texture } | null;
    model: CartonModel | null;
    tex: THREE.CanvasTexture | null;
    texSource: HTMLCanvasElement | null;
    /** The outside picture with the watermark on it, kept until something it is made from changes. */
    wm: { outside: THREE.CanvasTexture; inside: THREE.CanvasTexture; rect: TextureRect; geo: DielineGeometry; art: HTMLCanvasElement | null; insideArt: HTMLCanvasElement | null; artRect: TextureRect | null; spec: WatermarkSpec | null; color: string; inColor: string; paper: PaperPattern | null; bandsAt: number } | null;
  } | null>(null);
  /** Geometry the camera was last framed for (reset when the renderer is recreated). */
  const lastGeo = useRef<DielineGeometry | null>(null);

  /** Reference size and centre the views are measured against. */
  const frameBase = () => {
    const t = three.current;
    if (!t?.model) return null;
    const g = groupBounds.current;
    const r = Math.max(frameMm ?? Math.max(t.model.size.x, t.model.size.y, t.model.size.z), g?.r ?? 0);
    return { r, base: g ? g.center : ([0, t.model.size.y / 2, 0] as [number, number, number]) };
  };

  /** The same for the camera: with auto focus against the box as it is now, else against the closed one. */
  const viewBase = () => {
    const fb = frameBase();
    const f = focus.current;
    return fb && f && focused.current ? { r: fb.r * f.back, base: f.center } : fb;
  };

  /**
   * Make `up` the camera's up direction, and the axis the mouse orbits around. OrbitControls works
   * out its "up" once, when it is created, so its private copy is updated here as well. That keeps
   * dragging natural after the view has been rolled: left/right still turns around the screen's vertical.
   */
  const setCameraUp = (up: THREE.Vector3) => {
    const t = three.current;
    if (!t) return;
    t.camera.up.copy(up);
    const c = t.controls as unknown as { _quat: THREE.Quaternion; _quatInverse: THREE.Quaternion };
    c._quat.setFromUnitVectors(up, new THREE.Vector3(0, 1, 0));
    c._quatInverse.copy(c._quat).invert();
    t.camera.lookAt(t.controls.target);
  };

  /** The camera's line of sight, and the world "up" cut down to the part that is square to it (what an unrolled camera would use). */
  const sight = () => {
    const t = three.current;
    if (!t) return null;
    const d = t.controls.target.clone().sub(t.camera.position).normalize();
    let base = new THREE.Vector3(0, 1, 0).addScaledVector(d, -d.y);
    if (base.lengthSq() < 1e-8) base = new THREE.Vector3(0, 0, -1).addScaledVector(d, -d.z); // looking straight up or down
    return { d, base: base.normalize() };
  };

  /** Roll of the view in degrees (0 = upright). Positive turns the picture clockwise. */
  const getRoll = (): number => {
    const t = three.current;
    const s = sight();
    if (!t || !s) return 0;
    const up = t.camera.up.clone().addScaledVector(s.d, -t.camera.up.dot(s.d)).normalize();
    const angle = Math.atan2(s.d.dot(new THREE.Vector3().crossVectors(s.base, up)), s.base.dot(up));
    const deg = (-angle * 180) / Math.PI;
    return Math.abs(deg) < 0.05 ? 0 : Math.round(deg * 10) / 10;
  };

  const applyRoll = (rollDeg: number) => {
    const s = sight();
    if (!s) return;
    setCameraUp(s.base.clone().applyAxisAngle(s.d, (-rollDeg * Math.PI) / 180));
  };

  /** Move the camera to a view (position, zoom, pan and roll). */
  const applyView = (v: ViewSettings) => {
    const t = three.current;
    const fb = viewBase();
    if (!t || !fb) return;
    const { position, target } = viewToCamera(v, fb.base, fb.r);
    t.camera.position.set(...position);
    t.controls.target.set(...target);
    applyRoll(v.rollDeg);
    t.controls.update();
  };

  const getView = (fb = viewBase()): ViewSettings | null => {
    const t = three.current;
    if (!t || !fb) return null;
    const p = t.camera.position;
    const c = t.controls.target;
    return cameraToView([p.x, p.y, p.z], [c.x, c.y, c.z], fb.base, fb.r, progressRef.current, getRoll());
  };

  const getRotation = (): Rotation | null => {
    const v = getView();
    return v ? { x: v.elevationDeg, y: v.azimuthDeg, z: v.rollDeg } : null;
  };

  /** The background behind this view: light or dark. */
  const themeNow = () => (backdropAtStart.current === "plain" ? "light" : themeRef.current);

  /** (Re)build the floor grid, or remove it. Cells are round millimetre sizes, so they read as a scale. */
  const rebuildGrid = () => {
    const t = three.current;
    if (!t) return;
    if (gridObj.current) {
      t.scene.remove(gridObj.current);
      gridObj.current.geometry.dispose();
      (gridObj.current.material as THREE.Material).dispose();
      gridObj.current = null;
    }
    if (!gridOn.current) return;
    // 40 cells across; more when a part of the model lies outside that (a second or third part set aside), so the floor always covers it.
    const step = gridStep.current;
    const cells = Math.max(40, Math.ceil((gridReach.current * 1.15 * 2) / step / 2) * 2);
    const [middle, line] = GRID[themeNow()];
    const g = new THREE.GridHelper(step * cells, cells, middle, line);
    const m = g.material as THREE.LineBasicMaterial;
    m.transparent = true;
    m.opacity = 0.8;
    m.depthWrite = false;
    g.position.y = 0.3; // just under the carton's bottom, above the shadow plane
    t.scene.add(g);
    gridObj.current = g;
  };

  /** Note how far the model reaches over the floor; if it passes the grid, make the grid bigger (it never shrinks while the same geometry is shown). */
  const growGrid = (geo: unknown) => {
    const t = three.current;
    if (!t?.model) return;
    if (gridReachGeo.current !== geo) {
      gridReachGeo.current = geo;
      gridReach.current = 0;
    }
    const box = new THREE.Box3().setFromObject(t.model.object);
    const reach = Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z));
    if (!Number.isFinite(reach) || reach <= gridReach.current) return;
    const before = Math.max(40, Math.ceil((gridReach.current * 1.15 * 2) / gridStep.current / 2) * 2);
    gridReach.current = reach;
    const after = Math.max(40, Math.ceil((reach * 1.15 * 2) / gridStep.current / 2) * 2);
    if (after !== before && gridOn.current) rebuildGrid();
  };

  /** How high (mm) the top of a sheet lying on the floor can be: its board, a flap pushed onto the next layer, and the gap under it. */
  const flatTop = () => 1 + 2.5 * thickness;

  /**
   * The shadow on the floor: as dark and soft as `shadowCfg` says, and gone when the sheet lies flat on it. It is drawn into
   * pictures, not on every frame, and not at all while it is off. `direction` points to the light.
   */
  const floorShadow = (direction: THREE.Vector3) => {
    const t = three.current;
    if (!t) return;
    const c = shadowCfg.current;
    const up = standing.current;
    const f = onFloor.current;
    const seen = c.on && up > 0 && f !== null;
    t.ground.mesh.visible = t.contact.mesh.visible = seen;
    if (!seen) return;
    t.contact.strength = Math.min(1, c.strength * 2.6); // each piece fades with its own height, see redrawShadows
    t.ground.strength = Math.min(1, c.strength * 1.6) * Math.min(1, up * 3); // full where the box stands, less further out
    if (!f.drawn) t.contact.update(t.renderer, t.scene, f.boxes, f.whole, f.r, f.weights);
    f.drawn = true;
    const size = frameBase()?.r ?? f.r;
    t.ground.update(t.renderer, t.scene, f.boxes, f.whole, FLOOR, { direction, spread: (c.softness * 0.35) / direction.y, widest: c.softness * 0.16 * size, fade: 0.3 * size }, f.weights);
  };

  /** Put the sun, the shadow switch and the shadow darkness where `shadowCfg` says. */
  const applyShadow = () => {
    const t = three.current;
    if (!t) return;
    const c = shadowCfg.current;
    if (c.on && !t.renderer.shadowMap.enabled) {
      t.renderer.shadowMap.enabled = true; // a view made without shadows: the materials need to learn about them
      t.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true));
        else if (m) m.needsUpdate = true;
      });
    }
    t.sun.castShadow = c.on;
    t.sun.shadow.radius = 1.5 + c.softness * 12; // and on the box itself
    const r = shadowReach.current;
    const az = (c.azimuthDeg * Math.PI) / 180;
    const el = (c.elevationDeg * Math.PI) / 180;
    const direction = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    t.sun.position.copy(direction).multiplyScalar(r * 5);
    fitShadow(t.sun, r);
    floorShadow(direction);
    aimFillLights(t.fill, r);
    t.renderer.shadowMap.needsUpdate = true;
  };

  const notifyRotation = () => {
    if (!rotationListeners.current.size) return;
    const r = getRotation();
    if (r) rotationListeners.current.forEach((cb) => cb(r));
  };

  /** What depends on the size of the picture: grid cells, clip planes and the area the shadow covers. */
  const fitBounds = () => {
    const t = three.current;
    const fb = frameBase();
    if (!t || !fb) return;
    const r = fb.r;
    gridStep.current = Math.max(5, Math.round(r / 4 / 10) * 10);
    rebuildGrid();
    t.camera.near = r / 100;
    t.camera.far = r * 50;
    t.camera.updateProjectionMatrix();
    applyShadow();
  };

  /** What the camera looks at when the box is folded as in the starting view, whatever it is now. Null = that view shows it closed. */
  const startFocus = (v: ViewSettings): Focus | null => {
    if (v.progress >= 1) return null;
    const known = startFocusOf.current;
    if (known?.geo === geo && known.thickness === thickness && known.progress === v.progress) return known.focus;
    const model = buildCartonModel(geo, { progress: v.progress, outsideColor, insideColor, thickness });
    const found = rest(model).focus;
    disposeCartonModel(model);
    if (found) startFocusOf.current = { geo, thickness, progress: v.progress, focus: found };
    return found;
  };
  /**
   * The zoom of the view the box starts with, for the box as it is folded now. With auto focus it changes a little on the way: in a layout the
   * camera comes closer for pieces that lie apart, so they do not look small; from a starting view close to an open box it goes back to the usual zoom.
   */
  const homeZoom = (): number => {
    const spec = layoutRef.current;
    if (spec) return spec.zoom * (focused.current ? Math.min(MAX_CLOSER, Math.max(1, apart.current)) : 1);
    const v = initialViewRef.current;
    if (!v || !focused.current) return v?.zoom ?? 1;
    const open = startFocus(v);
    const fb = frameBase();
    if (!open || !fb) return v.zoom;
    return startZoom(v.zoom, shownView(v, fb, open).zoom, open.back, Math.abs(lastBuild.current.p - v.progress) < 0.005 ? open.back : (focus.current?.back ?? 1));
  };
  /** The view the box starts with and "reset view" returns to. Null = the standard one. */
  const homeView = (): ViewSettings | null => {
    if (layoutRef.current) return { ...layoutView(layoutRef.current, progressRef.current), zoom: homeZoom() };
    const v = initialViewRef.current;
    const open = v && focused.current ? startFocus(v) : null;
    const fb = frameBase();
    return v && open && fb ? { ...shownView(v, fb, open), zoom: homeZoom() } : v;
  };

  const frame = () => {
    const t = three.current;
    if (!t?.model) return;
    setCameraUp(new THREE.Vector3(0, 1, 0)); // back to upright
    const fb = frameBase();
    const r = fb?.r ?? 100;
    t.camera.position.set(r * 1.6, r * 1.3, r * 2.2);
    t.controls.target.set(...(fb?.base ?? [0, t.model.size.y / 2, 0]));
    fitBounds();
    t.controls.update();
    const to = homeView() ?? (focused.current ? getView(fb) : null); // the standard view was just set for the closed box
    if (to) applyView(to);
    notifyRotation();
  };

  /** Take the copies of the box (and the floor reflection) out of the scene. They share the box's geometry, so only the faded materials are disposed. */
  const clearLayout = () => {
    for (const o of extras.current) o.parent?.remove(o);
    extras.current = [];
    for (const mt of mirrorMats.current) mt.dispose();
    mirrorMats.current = [];
  };

  /**
   * Put the box (and, for a layout, its copies) where they belong: each one turned and leaned, then lowered to the floor (and lifted
   * by its own height steps). Distances in the layout are in sizes of the box as it stands after its turn, so they fit any box.
   * With the mirror on, a faded upside-down copy of everything is put under the floor. Copies share the box's geometry and materials.
   */
  const placeLayout = () => {
    placeLayoutOnly();
    if (three.current?.model) marks.current?.lines.follow([three.current.model.object, ...extras.current.filter((o) => !o.userData.reflection)]);
    redrawShadows();
    refreshDims(); // the box has moved: measure and draw again
  };
  /**
   * The box moved or folded: draw its shadows again. They are kept between frames (turning the camera does not change them),
   * so without this the box would go on wearing the shadow of its last shape.
   */
  const redrawShadows = () => {
    const t = three.current;
    if (!t?.model || (!shadowsAtStart.current && !shadowCfg.current.on)) return;
    const boxes = [t.model.object, ...extras.current];
    const whole = new THREE.Box3();
    // How far a height is above a sheet on the floor, 0 (lies flat) to 1 (stands). Against the closed box, not the picture:
    // parts set aside make the picture wide, not the box low.
    const closed = Math.max(1, t.model.size.x, t.model.size.y, t.model.size.z);
    const stands = (top: number) => THREE.MathUtils.smoothstep((top - flatTop()) / closed, 0, 0.15);
    // Every piece on its own: a lid that still lies flat has no shadow while the body beside it stands.
    const pieceOf = new Map<string, number>();
    piecesOfGeo().forEach((ids, i) => ids.forEach((id) => pieceOf.set(id, i)));
    for (const h of geo.foldTree.hinges) pieceOf.set(`fold-${h.id}`, pieceOf.get(h.childId) ?? 0);
    const weights = new Map<THREE.Object3D, number>();
    for (const o of boxes) {
      o.updateMatrixWorld(true); // it was just put on the floor; measure it there
      const pieces = new Map<number, { top: number; meshes: THREE.Object3D[] }>();
      for (const part of o.children[0]?.children ?? []) {
        const box = new THREE.Box3().setFromObject(part);
        whole.union(box);
        const i = pieceOf.get(part.name) ?? 0;
        const piece = pieces.get(i) ?? { top: 0, meshes: [] };
        piece.top = Math.max(piece.top, box.max.y);
        part.traverse((m) => piece.meshes.push(m));
        pieces.set(i, piece);
      }
      for (const { top, meshes } of pieces.values()) for (const m of meshes) weights.set(m, stands(top));
    }
    const size = whole.getSize(new THREE.Vector3());
    const r = Math.max(size.x, size.y, size.z);
    standing.current = stands(whole.max.y);
    // Unfolded, a second part can lie far from the middle: the shadows must reach it.
    const far = Math.hypot(Math.max(-whole.min.x, whole.max.x), whole.max.y, Math.max(-whole.min.z, whole.max.z));
    shadowReach.current = Math.max(frameBase()?.r ?? r, (far * 1.05) / 2);
    onFloor.current = { boxes, whole, r, weights, drawn: false };
    applyShadow();
  };
  /**
   * The height of `obj` that belongs on the floor: its lowest point, but never far under the base. The base of a box lies on the
   * floor all the time; a flap that swings below it for a moment while folding must not lift the whole box.
   */
  const restingHeight = (obj: THREE.Object3D, whole: THREE.Box3, base = three.current?.model?.base) => {
    const panel = base ? obj.getObjectByName(base.panelId) : undefined;
    if (base && panel) return Math.max(whole.min.y, new THREE.Box3().setFromObject(panel).min.y - base.under * Math.max(obj.scale.x, obj.scale.y, obj.scale.z));
    // No panel to rest on: the lowest of the panels that are not small flaps. A corner flap that sticks out below must not hold the box up.
    const tree = geo.foldTree;
    const fit = restingPanels(tree.panels);
    const flaps = new Set(tree.panels.filter((q) => !fit.has(q.id)).map((q) => q.id));
    const childOf = new Map(tree.hinges.map((h) => [h.id, h.childId]));
    let lowest = Infinity;
    for (const c of obj.children[0]?.children ?? []) {
      const id = c.name.startsWith("fold-") ? childOf.get(c.name.slice(5)) : c.name;
      if (id === undefined || !flaps.has(id)) lowest = Math.min(lowest, new THREE.Box3().setFromObject(c).min.y);
    }
    return Number.isFinite(lowest) ? Math.max(whole.min.y, lowest) : whole.min.y;
  };
  /** How far one box, standing at the origin, is lifted to rest on the floor, and what auto focus then looks at. */
  const rest = (m: CartonModel): { lift: number; focus: Focus | null } => {
    m.object.updateMatrixWorld(true);
    const now = new THREE.Box3().setFromObject(m.object);
    const low = restingHeight(m.object, now, m.base);
    const lift = (Number.isFinite(low) ? FLOOR - low : m.size.y / 2 + FLOOR) + (geo.foldTree.lift ?? 0);
    const c = now.getCenter(new THREE.Vector3());
    return { lift, focus: now.isEmpty() ? null : { center: [c.x, c.y + lift - FLOOR, c.z], back: stepBack(now.getSize(new THREE.Vector3()).length(), m.size.length()) } };
  };
  const placeLayoutOnly = () => {
    const t = three.current;
    if (!t?.model) return;
    clearLayout();
    dimObject.current = null;
    const m = t.model;
    const spec = layoutRef.current;
    appliedLayout.current = spec;
    const stand = (m.object.userData.stand as THREE.Quaternion | undefined) ?? new THREE.Quaternion();
    const rad = THREE.MathUtils.degToRad;
    const aim = (obj: THREE.Object3D, o: { yawDeg: number; pitchDeg: number; rollDeg: number; scale: number }, stretch: readonly number[] = [1, 1, 1]) => {
      obj.rotation.set(rad(o.pitchDeg), rad(o.yawDeg), rad(o.rollDeg), "YXZ");
      obj.quaternion.multiply(stand); // the layout turns the box as it stands (right way up, on its ground panel)
      obj.scale.set(o.scale * (stretch[0] ?? 1), o.scale * (stretch[1] ?? 1), o.scale * (stretch[2] ?? 1)); // stretches the box's own width, height and depth
    };
    if (!spec) {
      m.object.quaternion.copy(stand);
      m.object.scale.setScalar(1);
      // Rest the model on the floor as it is NOW. The model is centred on the closed box, so when some panels fold below the
      // base (the closed box reaches under the flat sheet) a height taken from the closed box would leave the flat sheet
      // floating in the air. The resting height moves smoothly while folding, so nothing jumps.
      m.object.position.set(0, 0, 0);
      const { lift, focus: at } = rest(m);
      m.object.position.set(0, lift, 0);
      groupBounds.current = null;
      focus.current = at;
      return;
    }
    aim(m.object, { yawDeg: 0, pitchDeg: 0, rollDeg: 0, scale: 1 });
    m.object.position.set(0, 0, 0);
    m.object.updateMatrixWorld(true);
    const takes = new THREE.Box3().setFromObject(m.object).getSize(new THREE.Vector3());
    apart.current = Math.max(takes.x, takes.y, takes.z) / Math.max(1, m.size.x, m.size.y, m.size.z);
    // One unit of distance = the size of that item's box as it stands (measured once per item).
    const units = spec.items.map((it) => {
      aim(m.object, it, [it.stretchX, it.stretchY, it.stretchZ]);
      m.object.position.set(0, 0, 0);
      m.object.updateMatrixWorld(true);
      return new THREE.Box3().setFromObject(m.object).getSize(new THREE.Vector3());
    });
    const whole = new THREE.Box3();
    const placed: THREE.Object3D[] = [];
    layoutInstances(spec).forEach((it, i) => {
      const u = units[it.item]!;
      const obj = i === 0 ? m.object : m.object.clone(true);
      aim(obj, it, it.stretch);
      obj.position.set(it.x * u.x, 0, it.z * u.z);
      obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj);
      // A box that leans rests on its lowest corner or edge, not on its base.
      obj.position.y += FLOOR - (it.pitchDeg || it.rollDeg ? box.min.y : restingHeight(obj, box)) + it.y * u.y + (geo.foldTree.lift ?? 0) * it.scale;
      obj.updateMatrixWorld(true);
      whole.union(box.setFromObject(obj));
      placed.push(obj);
      if (i > 0) {
        t.scene.add(obj);
        extras.current.push(obj);
      }
    });
    // The sizes go on the box in front, seen from the layout's own camera (of boxes on top of each other: the lowest), so that no other box stands before them.
    const [ax, az] = [Math.sin(rad(spec.azimuthDeg)), Math.cos(rad(spec.azimuthDeg))];
    let nearest = -Infinity;
    for (const obj of placed) {
      const c = new THREE.Box3().setFromObject(obj).getCenter(new THREE.Vector3());
      const near = c.x * ax + c.z * az;
      if (near < nearest + 1) continue;
      nearest = near;
      dimObject.current = obj;
    }
    if (spec.mirror.on) {
      // A glossy floor: everything flipped about the floor, strongest where it touches and fading out further down.
      const flip = new THREE.Matrix4().makeTranslation(0, FLOOR, 0).multiply(new THREE.Matrix4().makeScale(1, -1, 1)).multiply(new THREE.Matrix4().makeTranslation(0, -FLOOR, 0));
      const reach = Math.max(1, whole.max.y - FLOOR) * spec.mirror.fade;
      const strength = spec.mirror.opacity;
      const faded = new Map<THREE.Material, THREE.Material>();
      const fade = (mat: THREE.Material) => {
        let f = faded.get(mat);
        if (!f) {
          f = mat.clone();
          f.transparent = true;
          f.opacity = mat.opacity;
          // The fade by depth below the floor is done in the shader, per pixel.
          f.onBeforeCompile = (sh) => {
            sh.uniforms.uMirror = { value: new THREE.Vector3(FLOOR, reach, strength) };
            sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying float vMirrorY;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvMirrorY = (modelMatrix * vec4(position, 1.0)).y;");
            sh.fragmentShader = sh.fragmentShader
              .replace("#include <common>", "#include <common>\nvarying float vMirrorY;\nuniform vec3 uMirror;")
              .replace("#include <dithering_fragment>", "#include <dithering_fragment>\nfloat mirrorDepth = clamp((uMirror.x - vMirrorY) / uMirror.y, 0.0, 1.0);\ngl_FragColor.a *= uMirror.z * (1.0 - mirrorDepth) * (1.0 - mirrorDepth);");
          };
          f.customProgramCacheKey = () => "floor-mirror";
          faded.set(mat, f);
          mirrorMats.current.push(f);
        }
        return f;
      };
      for (const obj of placed) {
        const ghost = obj.clone(true);
        ghost.userData.reflection = true;
        ghost.matrixAutoUpdate = false;
        ghost.matrix.multiplyMatrices(flip, obj.matrixWorld);
        ghost.traverse((o) => {
          // The outlines of the panels fade like the faces do (they are lines, not meshes), or the reflection shows as a full-strength wire frame.
          if (o instanceof THREE.Line) {
            o.material = Array.isArray(o.material) ? o.material.map(fade) : fade(o.material);
            return;
          }
          if (!(o instanceof THREE.Mesh)) return;
          o.castShadow = false;
          o.receiveShadow = false;
          if (o.material instanceof THREE.MeshBasicMaterial) o.visible = false; // the blink marks are not reflected
          else o.material = Array.isArray(o.material) ? o.material.map(fade) : fade(o.material);
        });
        t.scene.add(ghost);
        extras.current.push(ghost);
      }
    }
    const size = whole.getSize(new THREE.Vector3());
    const c = whole.getCenter(new THREE.Vector3());
    groupBounds.current = { r: Math.max(size.x, size.y, size.z), center: [c.x, c.y, c.z] };
    focus.current = null;
  };

  /** Put the blink overlays on the panel named in `blinkId` (after the model changed, or the choice did). */
  const applyBlink = () => {
    for (const m of blinkMeshes.current) m.parent?.remove(m);
    blinkMeshes.current = [];
    const t = three.current;
    const id = blinkId.current;
    if (!t?.model || !id) return;
    const group = t.model.object.getObjectByName(id);
    const face = group?.children.find((c): c is THREE.Mesh => c instanceof THREE.Mesh);
    if (!group || !face) return;
    if (!blinkMats.current) {
      const base = { color: 0x2f6bff, transparent: true, side: THREE.DoubleSide, depthWrite: false } as const;
      blinkMats.current = {
        // On the faces of the panel (polygon offset keeps it from flickering against the face).
        front: new THREE.MeshBasicMaterial({ ...base, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
        // A faint pass that ignores depth: a panel hidden inside the closed box still shows where it is.
        through: new THREE.MeshBasicMaterial({ ...base, depthTest: false }),
      };
    }
    const { front, through } = blinkMats.current;
    const board = thickness > 0 ? thickness : 0;
    // The printed face lies one board thickness outside the dieline face (z = 0 .. -board); sit just off both.
    const lift = 0.06;
    const add = (z: number, mat: THREE.MeshBasicMaterial, order: number) => {
      const m = new THREE.Mesh(face.geometry, mat);
      m.position.z = z;
      m.renderOrder = order;
      m.raycast = () => {};
      group.add(m);
      blinkMeshes.current.push(m);
    };
    add(lift, front, 5);
    add(-board - lift, front, 5);
    add(-board / 2, through, 6);
  };

  // ---- Finding a panel: is it seen, where is it on screen, which way must the camera look to see it ----
  const savedView = useRef<ViewSettings | null>(null);
  const moveAnim = useRef<number | null>(null);
  const arrowFor = useRef<string | null>(null);
  const arrowEl = useRef<HTMLDivElement | null>(null);
  const caster = useRef(new THREE.Raycaster());

  /** The two big faces of a panel (outside and inside), as the model builds them first in its group. */
  const panelFaces = (id: string) => {
    const t = three.current;
    const group = t?.model?.object.getObjectByName(id);
    if (!t || !group) return null;
    const faces = group.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh).slice(0, 2);
    return faces.length > 0 ? { group, faces } : null;
  };

  const panelInfo = (id: string, from?: THREE.Vector3): { visible: boolean; x: number; y: number; w: number; h: number; front: boolean } | null => {
    const t = three.current;
    const found = panelFaces(id);
    if (!t || !found) return null;
    const { group, faces } = found;
    t.model!.object.updateMatrixWorld(true);
    const geom = faces[0]!.geometry;
    geom.computeBoundingBox();
    const bb = geom.boundingBox;
    if (!bb) return null;
    const bw = bb.max.x - bb.min.x;
    const bh = bb.max.y - bb.min.y;
    const board = thickness > 0 ? thickness : 0;
    const at = (ox: number, oy: number) => group.localToWorld(new THREE.Vector3((bb.min.x + bb.max.x) / 2 + ox * bw, (bb.min.y + bb.max.y) / 2 + oy * bh, -board / 2));
    const centre = at(0, 0);
    const cam = from ?? t.camera.position;
    // Seen = the camera looks at a big face (not just the edge) and a ray to the panel reaches one of its faces first.
    const normal = new THREE.Vector3(0, 0, 1).transformDirection(group.matrixWorld).normalize();
    const toCam = cam.clone().sub(centre).normalize();
    let visible = false;
    if (Math.abs(normal.dot(toCam)) > 0.2) {
      for (const [ox, oy] of [[0, 0], [-0.28, 0], [0.28, 0], [0, -0.28], [0, 0.28]] as const) {
        const p = at(ox, oy);
        const dir = p.clone().sub(cam);
        const dist = dir.length();
        caster.current.set(cam, dir.normalize());
        caster.current.far = dist + board + 1;
        const hit = caster.current.intersectObject(t.model!.object, true)[0];
        if (hit && faces.includes(hit.object as THREE.Mesh)) {
          visible = true;
          break;
        }
      }
    }
    const w = t.renderer.domElement.clientWidth;
    const h = t.renderer.domElement.clientHeight;
    const ndc = centre.clone().project(t.camera);
    const behind = ndc.z > 1;
    return { visible, x: (ndc.x * 0.5 + 0.5) * w * (behind ? -1 : 1), y: (1 - (ndc.y * 0.5 + 0.5)) * h * (behind ? -1 : 1), w, h, front: !behind };
  };

  /** The camera angles (turn, tilt) from which the panel's face is seen unobstructed; null if the panel is unknown. */
  const faceAngles = (id: string): { azimuthDeg: number; elevationDeg: number } | null => {
    const t = three.current;
    const found = panelFaces(id);
    if (!t || !found) return null;
    const { group, faces } = found;
    t.model!.object.updateMatrixWorld(true);
    const board = thickness > 0 ? thickness : 0;
    const centre = group.localToWorld(new THREE.Vector3(0, 0, -board / 2));
    const geom = faces[0]!.geometry;
    geom.computeBoundingBox();
    if (geom.boundingBox) group.localToWorld(geom.boundingBox.getCenter(centre).setZ(-board / 2));
    const normal = new THREE.Vector3(0, 0, 1).transformDirection(group.matrixWorld).normalize();
    const reach = Math.max(t.model!.size.x, t.model!.size.y, t.model!.size.z) * 4 + 200;
    const seesFrom = (d: THREE.Vector3) => {
      caster.current.set(centre.clone().addScaledVector(d, reach), d.clone().negate());
      caster.current.far = reach + board + 1;
      const hit = caster.current.intersectObject(t.model!.object, true)[0];
      return Boolean(hit && faces.includes(hit.object as THREE.Mesh));
    };
    const now = t.camera.position.clone().sub(centre).normalize();
    const options = [normal, normal.clone().negate()].sort((a, b) => b.dot(now) - a.dot(now));
    const dir = options.find(seesFrom) ?? options[0]!;
    let el = (Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180) / Math.PI;
    if (Math.abs(el) < 12) el = 14; // a wall seen straight on looks flat: tip the box a little
    const cur = getView();
    const az = Math.hypot(dir.x, dir.z) < 0.08 ? (cur?.azimuthDeg ?? 0) : (Math.atan2(dir.x, dir.z) * 180) / Math.PI;
    return { azimuthDeg: Math.round(az * 10) / 10, elevationDeg: Math.round(Math.max(-89, Math.min(89, el)) * 10) / 10 };
  };

  /** Move the camera to a view over `ms` (turn by the short way round). */
  const smoothTo = (to: ViewSettings, ms = 380) => {
    if (moveAnim.current !== null) cancelAnimationFrame(moveAnim.current);
    moveAnim.current = null;
    const from = getView();
    if (!from) return;
    const t0 = performance.now();
    const turn = ((((to.azimuthDeg - from.azimuthDeg) % 360) + 540) % 360) - 180;
    const mix = (a: number, b: number, e: number) => a + (b - a) * e;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      const az = from.azimuthDeg + turn * e;
      applyView({ ...to, azimuthDeg: ((((az + 180) % 360) + 360) % 360) - 180, elevationDeg: mix(from.elevationDeg, to.elevationDeg, e), rollDeg: mix(from.rollDeg, to.rollDeg, e), zoom: mix(from.zoom, to.zoom, e), panX: mix(from.panX, to.panX, e), panY: mix(from.panY, to.panY, e), panZ: mix(from.panZ, to.panZ, e), progress: from.progress });
      moveAnim.current = k < 1 ? requestAnimationFrame(step) : null;
    };
    moveAnim.current = requestAnimationFrame(step);
  };

  /** The arrow over the picture that points at a panel the camera cannot see (made once, moved every frame while it is needed). */
  const showArrow = (info: { x: number; y: number; w: number; h: number; front: boolean } | null) => {
    const el = host.current;
    if (!el) return;
    if (!arrowEl.current) {
      if (getComputedStyle(el).position === "static") el.style.position = "relative";
      const box = document.createElement("div");
      box.setAttribute("aria-hidden", "true");
      box.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:15;display:none";
      box.innerHTML =
        '<div class="hover-pulse" style="position:absolute;left:-60px;top:-60px;width:120px;height:120px"><svg data-arrow viewBox="-60 -60 120 120" width="120" height="120" fill="none" stroke="#1d4ed8" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" style="filter:drop-shadow(0 0 2px #fff) drop-shadow(0 0 4px rgba(255,255,255,.9))"><circle r="14"/><path d="M-56 0H-26M-38 -10L-26 0L-38 10"/></svg></div>';
      el.appendChild(box);
      arrowEl.current = box;
    }
    const box = arrowEl.current;
    if (!info) {
      box.style.display = "none";
      return;
    }
    const m = 30;
    const px = Math.max(m, Math.min(info.w - m, info.x));
    const py = Math.max(m, Math.min(info.h - m, info.y));
    const dx = px - info.w / 2;
    const dy = py - info.h / 2;
    const angle = Math.hypot(dx, dy) < 2 ? -45 : (Math.atan2(dy, dx) * 180) / Math.PI;
    box.style.display = "block";
    box.style.transform = `translate(${px}px, ${py}px)`;
    const svg = box.querySelector<SVGElement>("[data-arrow]");
    if (svg) svg.style.transform = `rotate(${angle}deg)`;
  };

  /** Each frame while an arrow is wanted: show it only while the panel really is out of sight. */
  const followArrow = () => {
    const id = arrowFor.current;
    if (!id) return;
    const info = panelInfo(id);
    showArrow(info && !info.visible ? info : null);
  };
  arrowTick.current = followArrow;

  /** Names written on the panels: a small tag at the middle of each panel the camera can see (made once, moved every frame). */
  const syncLabels = () => {
    const el = host.current;
    const names = labelsRef.current;
    if (!el) return;
    if (!names) {
      labelBox.current?.remove();
      labelBox.current = null;
      labelEls.current.clear();
      return;
    }
    if (!labelBox.current) {
      if (getComputedStyle(el).position === "static") el.style.position = "relative";
      const box = document.createElement("div");
      box.setAttribute("aria-hidden", "true");
      box.style.cssText = "position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:14";
      el.appendChild(box);
      labelBox.current = box;
    }
    const box = labelBox.current;
    for (const [id, tag] of labelEls.current) {
      if (names[id] === undefined) {
        tag.remove();
        labelEls.current.delete(id);
      }
    }
    for (const [id, text] of Object.entries(names)) {
      let tag = labelEls.current.get(id);
      if (!tag) {
        tag = document.createElement("div");
        tag.style.cssText = "position:absolute;left:0;top:0;display:none;white-space:nowrap;padding:0 5px;border-radius:9999px;background:rgba(255,255,255,.92);color:#18181b;border:1px solid rgba(24,24,27,.25);font:600 9px/13px system-ui,sans-serif;box-shadow:0 1px 2px rgba(0,0,0,.18)";
        box.appendChild(tag);
        labelEls.current.set(id, tag);
      }
      if (tag.textContent !== text) tag.textContent = text;
    }
  };
  const followLabels = () => {
    if (!labelsRef.current || !labelBox.current) return;
    // Seeing which panels are in view takes ray casts, so it is done on every other frame.
    labelFrame.current = (labelFrame.current + 1) % 2;
    if (labelFrame.current !== 0) return;
    for (const [id, tag] of labelEls.current) {
      const info = panelInfo(id);
      if (!info || !info.visible || !info.front) {
        tag.style.display = "none";
        continue;
      }
      tag.style.display = "block";
      tag.style.transform = `translate(${Math.round(info.x)}px, ${Math.round(info.y)}px) translate(-50%, -50%)`;
    }
  };
  labelTick.current = followLabels;

  /** The name of a panel rises from it like a balloon: straight up, growing a bit, and fades out (a plain fade when motion is reduced). */
  const popLabel = (id: string, text: string) => {
    const layer = dimLayer();
    const info = panelInfo(id);
    if (!layer || !info) return;
    const tag = document.createElement("div");
    tag.textContent = text;
    tag.style.cssText = "position:absolute;left:0;top:0;white-space:nowrap;padding:2px 10px;border-radius:9999px;background:rgba(255,255,255,.95);color:#18181b;border:1px solid rgba(24,24,27,.3);font:600 13px/18px system-ui,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.25);will-change:transform,opacity";
    layer.appendChild(tag);
    const x = Math.round(info.x);
    const y = Math.round(info.y);
    const at = (dx: number, dy: number, k: number) => `translate(${x + dx}px, ${y + dy}px) translate(-50%, -50%) scale(${k})`;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frames: Keyframe[] = calm
      ? [{ transform: at(0, 0, 1), opacity: 1 }, { transform: at(0, 0, 1), opacity: 1, offset: 0.6 }, { transform: at(0, 0, 1), opacity: 0 }]
      : [
          { transform: at(0, 0, 0.6), opacity: 0 },
          { transform: at(0, -14, 1.1), opacity: 1, offset: 0.1 },
          { transform: at(0, -48, 1.08), opacity: 1, offset: 0.35 },
          { transform: at(0, -92, 1.05), opacity: 0.9, offset: 0.62 },
          { transform: at(0, -136, 1), opacity: 0.5, offset: 0.85 },
          { transform: at(0, -168, 0.95), opacity: 0 },
        ];
    const run = tag.animate(frames, { duration: calm ? 1000 : 1400, easing: "ease-out", fill: "forwards" });
    run.onfinish = () => tag.remove();
    run.oncancel = () => tag.remove();
  };

  /** Take the arrows and their numbers away. */
  const clearDims = () => {
    const g = dimGroup.current;
    if (g) {
      three.current?.scene.remove(g);
      g.traverse((o) => {
        if (o instanceof THREE.LineSegments) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
    }
    dimGroup.current = null;
    for (const t of dimTags.current) t.el.remove();
    dimTags.current = [];
    dimSide.current = "";
    clearPanelDims();
  };
  /** Take the arrows and numbers of the panels away. */
  const clearPanelDims = () => {
    const g = dimPanelGroup.current;
    if (g) {
      three.current?.scene.remove(g);
      g.traverse((o) => {
        if (o instanceof THREE.LineSegments) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
    }
    dimPanelGroup.current = null;
    dimPanelLines.current.clear();
    for (const t of dimPanelTags.current) t.el.remove();
    dimPanelTags.current = [];
  };
  /** The layer the numbers are written on (made once, on top of the picture). */
  const dimLayer = (): HTMLDivElement | null => {
    const el = host.current;
    if (!el) return null;
    if (!dimBox.current) {
      if (getComputedStyle(el).position === "static") el.style.position = "relative";
      const box = document.createElement("div");
      box.setAttribute("aria-hidden", "true");
      box.style.cssText = "position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:5"; // under the buttons of the tools
      el.appendChild(box);
      dimBox.current = box;
    }
    return dimBox.current;
  };
  /** Note how big the numbers are (read once, all together), to keep them off each other. */
  const measureTags = (tags: { el: HTMLDivElement; w: number; h: number }[]) => {
    for (const tag of tags) tag.el.style.display = "block";
    for (const tag of tags) [tag.w, tag.h] = [tag.el.offsetWidth, tag.el.offsetHeight];
    for (const tag of tags) tag.el.style.display = "none"; // shown when they are put in place, in the next frame
  };
  /** A small picture (a phone): the numbers are written smaller, or they would hide the box. */
  const smallView = () => (host.current?.clientWidth ?? 0) < 480;
  /**
   * The size of every panel: two arrows on it (its width and its height, at a little distance in from the edges) with the value
   * in the middle of each, in a violet that tells them from the box sizes. Hidden for a panel the camera cannot see.
   */
  const drawPanelDims = () => {
    clearPanelDims();
    const t = three.current;
    const cfg = dimCfg.current;
    const layer = dimLayer();
    if (!t?.model || !cfg?.panels || !layer) return;
    const board = thickness > 0 ? thickness : 0;
    const group = new THREE.Group();
    group.name = "panel-dimensions";
    const small = smallView();
    for (const p of geo.foldTree.panels) {
      const o = t.model.object.getObjectByName(p.id);
      if (!o || p.polygon.length < 3) continue;
      const xs = p.polygon.map((v) => v.x);
      const ys = p.polygon.map((v) => v.y);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const w = x1 - x0;
      const h = y1 - y0;
      if (w < 0.5 || h < 0.5) continue;
      const P = (x: number, y: number) => o.localToWorld(new THREE.Vector3(x, y, -board / 2)).applyMatrix4(dimPose.current.copy);
      const head = Math.min(w, h) * 0.07;
      const pts: THREE.Vector3[] = [];
      const arrow = (a: THREE.Vector3, b: THREE.Vector3, across: THREE.Vector3, value: number) => {
        pts.push(a, b);
        const dir = b.clone().sub(a).normalize();
        for (const [tip, sign] of [[a, 1], [b, -1]] as const) for (const k of [1, -1]) pts.push(tip, tip.clone().addScaledVector(dir, sign * head).addScaledVector(across, k * head * 0.35));
        const tag = document.createElement("div");
        tag.style.cssText = `position:absolute;left:0;top:0;display:none;white-space:nowrap;padding:0 ${small ? 3 : 6}px;border-radius:5px;background:rgba(255,255,255,.95);color:#6d28d9;border:1px solid rgba(109,40,217,.35);font:600 ${small ? "8px/11px" : "10px/14px"} system-ui,sans-serif;box-shadow:0 1px 2px rgba(0,0,0,.18)`;
        tag.textContent = fmtDim(value, cfg.unit);
        layer.appendChild(tag);
        dimPanelTags.current.push({ id: p.id, el: tag, at: a.clone().add(b).multiplyScalar(0.5), w: 0, h: 0 });
      };
      const yw = y0 + h * 0.2; // the width arrow runs along x, near the bottom edge
      const xh = x0 + w * 0.2; // the height arrow runs along y, near the left edge
      const along = P(x0, yw);
      const acrossW = P(x0, yw + 1).sub(along).normalize();
      arrow(P(x0, yw), P(x1, yw), acrossW, w);
      const alongH = P(xh, y0);
      const acrossH = P(xh + 1, y0).sub(alongH).normalize();
      arrow(P(xh, y0), P(xh, y1), acrossH, h);
      const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x6d28d9, depthTest: false, transparent: true }));
      lines.renderOrder = 998;
      group.add(lines);
      dimPanelLines.current.set(p.id, lines);
    }
    measureTags(dimPanelTags.current);
    dimFrame.current = 1; // the next frame works out which panels are seen
    dimPanelGroup.current = group;
    t.scene.add(group);
  };
  /** Which panels belong together (a main body and each extra part are separate pieces, joined by fold lines inside). */
  const piecesOfGeo = (): string[][] => {
    const parent = new Map<string, string>(geo.foldTree.panels.map((p) => [p.id, p.id]));
    const root = (id: string): string => {
      let r = id;
      while (parent.get(r) !== r) r = parent.get(r)!;
      parent.set(id, r);
      return r;
    };
    for (const h of geo.foldTree.hinges) if (parent.has(h.parentId) && parent.has(h.childId)) parent.set(root(h.parentId), root(h.childId));
    const groups = new Map<string, string[]>();
    for (const p of geo.foldTree.panels) groups.set(root(p.id), [...(groups.get(root(p.id)) ?? []), p.id]);
    return [...groups.values()];
  };
  const fmtDim = (mm: number, unit: "mm" | "in") => {
    const v = unit === "mm" ? mm : mm / 25.4;
    const f = unit === "mm" ? 10 : 100;
    return `${Math.round(v * f) / f} ${unit}`;
  };
  /**
   * What each side of the main body is called, by how it stands: Height is the side that goes up, Length the longer of the two
   * across (along the floor), Width the shorter. Returns the names of the x, y and z sides. A tie goes to x being the Length.
   */
  const sideNames = (size: THREE.Vector3): [string, string, string] => (size.x >= size.z ? ["Length", "Height", "Width"] : ["Width", "Height", "Length"]);
  /**
   * Which way is up for the box as it lies in the picture (0, 1, 2 = its own x, y, z), and on which side of a piece the arrows
   * go: at the bottom of the way up, and towards the camera on the two others. A box on its back keeps its own Height.
   */
  const dimSides = (box: THREE.Box3, cam: THREE.Vector3): { up: number; side: [number, number, number] } => {
    const e = dimPose.current.space.elements;
    const rise = [0, 1, 2].map((i) => e[i * 4 + 1]! / Math.hypot(e[i * 4]!, e[i * 4 + 1]!, e[i * 4 + 2]!)); // how much each side of the box goes up
    const up = rise.reduce((best, v, i) => (Math.abs(v) > Math.abs(rise[best]!) + 1e-6 ? i : best), 1);
    const c = box.getCenter(new THREE.Vector3());
    const side = [0, 1, 2].map((i) => (i === up ? (rise[i]! >= 0 ? -1 : 1) : cam.getComponent(i) >= c.getComponent(i) ? 1 : -1)) as [number, number, number];
    return { up, side };
  };
  /** Draw the arrows for the camera's side of every piece (the lines are made again when the camera crosses to another side). */
  const drawDims = () => {
    const t = three.current;
    const cfg = dimCfg.current;
    if (!t || !cfg || !host.current) return;
    if (cfg.box === false) {
      // Only the panel sizes are wanted: no box arrows.
      if (dimGroup.current) {
        t.scene.remove(dimGroup.current);
        dimGroup.current.traverse((o) => {
          if (o instanceof THREE.LineSegments) {
            o.geometry.dispose();
            (o.material as THREE.Material).dispose();
          }
        });
        dimGroup.current = null;
      }
      for (const tag of dimTags.current) tag.el.remove();
      dimTags.current = [];
      dimSide.current = "";
      return;
    }
    if (dimGroup.current) {
      t.scene.remove(dimGroup.current);
      dimGroup.current.traverse((o) => {
        if (o instanceof THREE.LineSegments) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
    }
    for (const tag of dimTags.current) tag.el.remove();
    dimTags.current = [];
    const group = new THREE.Group();
    group.name = "dimensions";
    dimLayer();
    // Everything is worked out on the box as it stands on its own; the group then puts it where the box is in the picture.
    const { space, back } = dimPose.current;
    group.matrixAutoUpdate = false;
    group.matrix.copy(space);
    const cam = t.camera.position.clone().applyMatrix4(back);
    const board = thickness > 0 ? thickness : 0;
    const small = smallView();
    let sig = "";
    for (const { box, main } of dimPieces.current) {
      const size = box.getSize(new THREE.Vector3());
      const names = main ? sideNames(size) : null; // only the main body is named: [x, y, z]
      const { up, side } = dimSides(box, cam);
      const [p, q] = [0, 1, 2].filter((i) => i !== up) as [number, number]; // the two sides along the floor
      sig += `${up}${side.join("")}`;
      const big = Math.max(size.x, size.y, size.z, 1);
      const off = big * 0.1;
      const head = big * 0.035;
      const min = box.min.toArray();
      const max = box.max.toArray();
      const edge = side.map((d, i) => (d > 0 ? max[i]! : min[i]!)); // the edges the arrows belong to
      const out = side.map((d, i) => edge[i]! + d * off); // and a little further out
      /** The point with these values along `p`, `q` and up. */
      const V = (vp: number, vq: number, vu: number) => new THREE.Vector3().setComponent(p, vp).setComponent(q, vq).setComponent(up, vu);
      const pts: THREE.Vector3[] = [];
      const seg = (a: THREE.Vector3, b: THREE.Vector3) => pts.push(a, b);
      // An arrow from a to b with a head at each end; `across` is the direction the heads open in.
      const arrow = (a: THREE.Vector3, b: THREE.Vector3, across: THREE.Vector3) => {
        seg(a, b);
        const dir = b.clone().sub(a).normalize();
        for (const [tip, sign] of [[a, 1], [b, -1]] as const) {
          for (const k of [1, -1]) seg(tip, tip.clone().addScaledVector(dir, sign * head).addScaledVector(across, k * head * 0.35));
        }
      };
      const items: { a: THREE.Vector3; b: THREE.Vector3; axis: number; across: THREE.Vector3; feet: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3] }[] = [
        // along the floor, in front of the box's bottom edge
        { a: V(min[p]!, out[q]!, edge[up]!), b: V(max[p]!, out[q]!, edge[up]!), axis: p, across: V(0, 0, 1), feet: [V(min[p]!, edge[q]!, edge[up]!), V(min[p]!, out[q]!, edge[up]!), V(max[p]!, edge[q]!, edge[up]!), V(max[p]!, out[q]!, edge[up]!)] },
        // the other way along the floor, beside the bottom edge
        { a: V(out[p]!, min[q]!, edge[up]!), b: V(out[p]!, max[q]!, edge[up]!), axis: q, across: V(0, 0, 1), feet: [V(edge[p]!, min[q]!, edge[up]!), V(out[p]!, min[q]!, edge[up]!), V(edge[p]!, max[q]!, edge[up]!), V(out[p]!, max[q]!, edge[up]!)] },
        // up the corner nearest the camera
        { a: V(out[p]!, out[q]!, min[up]!), b: V(out[p]!, out[q]!, max[up]!), axis: up, across: V(-side[p]!, 0, 0), feet: [V(edge[p]!, edge[q]!, min[up]!), V(out[p]!, out[q]!, min[up]!), V(edge[p]!, edge[q]!, max[up]!), V(out[p]!, out[q]!, max[up]!)] },
      ];
      const tagAt = (text: string, at: THREE.Vector3, tone: "out" | "in", name: string | null) => {
        const tag = document.createElement("div");
        const color = tone === "out" ? "#1d4ed8" : "#0f766e";
        tag.style.cssText = `position:absolute;left:0;top:0;display:none;white-space:nowrap;padding:${small ? "0 4px" : "1px 7px"};border-radius:${small ? 4 : 6}px;background:rgba(255,255,255,.95);color:${color};border:1px solid ${tone === "out" ? "rgba(29,78,216,.35)" : "rgba(15,118,110,.4)"};font:600 ${small ? "9px/12px" : "11px/15px"} system-ui,sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.18);text-align:center`;
        tag.textContent = tone === "out" ? (name ? `${name} ${text}` : text) : name ? `Inside ${name.toLowerCase()} ${text}` : `inside ${text}`;
        dimBox.current!.appendChild(tag);
        dimTags.current.push({ el: tag, at: at.applyMatrix4(space), w: 0, h: 0 });
      };
      items.forEach((it) => {
        arrow(it.a, it.b, it.across);
        seg(it.feet[0], it.feet[1]); // the thin lines that reach from the box out to the arrow
        seg(it.feet[2], it.feet[3]);
        tagAt(fmtDim(size.getComponent(it.axis), cfg.unit), it.a.clone().add(it.b).multiplyScalar(0.5), "out", names ? names[it.axis]! : null);
      });
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      const lines = new THREE.LineSegments(geom, new THREE.LineBasicMaterial({ color: SIZE_LINES[themeNow()], depthTest: false, transparent: true }));
      lines.name = "outside-sizes";
      lines.renderOrder = 999;
      group.add(lines);

      // The inside sizes (the board takes its thickness off every side) are drawn INSIDE the box, along the three inner edges
      // that meet at the corner farthest from the camera, so they never sit on top of the outside arrows.
      const inner = size.clone().subScalar(2 * board);
      if (board > 0 && Math.min(inner.x, inner.y, inner.z) > 0.001) {
        const iMin = min.map((v) => v + board);
        const iMax = max.map((v) => v - board);
        const far = side.map((d, i) => (d > 0 ? iMin[i]! : iMax[i]!)); // the inner walls on the far side
        const low = side[up]! > 0 ? iMax[up]! : iMin[up]!; // the inner floor
        const inPts: THREE.Vector3[] = [];
        const inSeg = (a: THREE.Vector3, b: THREE.Vector3) => inPts.push(a, b);
        const inArrow = (a: THREE.Vector3, b: THREE.Vector3, across: THREE.Vector3, value: number, axis: number) => {
          inSeg(a, b);
          const dir = b.clone().sub(a).normalize();
          const h = Math.min(head, value * 0.2);
          for (const [tip, sign] of [[a, 1], [b, -1]] as const) for (const k of [1, -1]) inSeg(tip, tip.clone().addScaledVector(dir, sign * h).addScaledVector(across, k * h * 0.35));
          tagAt(fmtDim(value, cfg.unit), a.clone().add(b).multiplyScalar(0.5), "in", names ? names[axis]! : null);
        };
        inArrow(V(iMin[p]!, far[q]!, low), V(iMax[p]!, far[q]!, low), V(0, 0, 1), inner.getComponent(p), p);
        inArrow(V(far[p]!, iMin[q]!, low), V(far[p]!, iMax[q]!, low), V(0, 0, 1), inner.getComponent(q), q);
        inArrow(V(far[p]!, far[q]!, iMin[up]!), V(far[p]!, far[q]!, iMax[up]!), V(-side[p]!, 0, 0), inner.getComponent(up), up);
        const inLines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(inPts), new THREE.LineBasicMaterial({ color: 0x0f766e, depthTest: false, transparent: true }));
        inLines.renderOrder = 999;
        group.add(inLines);
      }
    }
    measureTags(dimTags.current);
    dimSide.current = sig;
    dimGroup.current = group;
    t.scene.add(group);
  };
  /** Measure every piece of the box as it stands now, and draw the arrows (called when the box is built or moved). */
  const refreshDims = () => {
    const t = three.current;
    if (!dimCfg.current) {
      clearDims();
      return;
    }
    if (!t?.model) return;
    const obj = t.model.object;
    // Measured as the box stands on its own: a layout turns, leans and resizes its boxes, which must not change the sizes.
    const stand = (obj.userData.stand as THREE.Quaternion | undefined) ?? new THREE.Quaternion();
    const own = { position: obj.position.clone(), quaternion: obj.quaternion.clone(), scale: obj.scale.clone() };
    obj.position.set(0, 0, 0);
    obj.quaternion.copy(stand);
    obj.scale.setScalar(1);
    obj.updateMatrixWorld(true);
    dimPieces.current = piecesOfGeo()
      .map((ids) => {
        const box = new THREE.Box3();
        for (const id of ids) {
          const o = t.model!.object.getObjectByName(id);
          if (o) box.expandByObject(o);
        }
        return { box, main: ids.includes(geo.foldTree.rootId) };
      })
      .filter((p) => !p.box.isEmpty());
    obj.position.copy(own.position);
    obj.quaternion.copy(own.quaternion);
    obj.scale.copy(own.scale);
    obj.updateMatrixWorld(true);
    const shown = dimObject.current ?? obj;
    shown.updateMatrixWorld(true);
    const pose = dimPose.current;
    pose.space.copy(shown.matrixWorld).multiply(new THREE.Matrix4().makeRotationFromQuaternion(stand.clone().invert()));
    pose.back.copy(pose.space).invert();
    pose.copy.copy(shown.matrixWorld).multiply(obj.matrixWorld.clone().invert());
    pose.copyBack.copy(pose.copy).invert();
    drawDims();
    drawPanelDims();
  };
  const followDims = () => {
    const t = three.current;
    if (!dimCfg.current || !t) return;
    const w = t.renderer.domElement.clientWidth;
    const h = t.renderer.domElement.clientHeight;
    // Where a number cannot go: on the tools in the bottom corners (the sizes tool at the right, light and camera at the left).
    const taken = [
      { x: w - 110, y: h - 22, w: 220, h: 40 },
      { x: 22, y: h - 42, w: 40, h: 80 },
    ];
    /**
     * Put a number on its arrow, or up to `reach` pixels above or below it to stay clear of the tools and of the numbers placed before
     * it. Without such a place it is left out with `drop` (zooming in makes room), else it goes on its arrow all the same.
     */
    const place = ({ el, at, ...size }: { el: HTMLDivElement; at: THREE.Vector3; w: number; h: number }, reach: number, drop: boolean) => {
      const p = at.clone().project(t.camera);
      const x = Math.round((p.x * 0.5 + 0.5) * w);
      const y = Math.round((-p.y * 0.5 + 0.5) * h);
      const onPicture = y > 0 && y < h;
      const free = (v: number) =>
        (!onPicture || (v > 0 && v < h)) && taken.every((o) => Math.abs(o.x - x) >= (o.w + size.w) / 2 + 2 || Math.abs(o.y - v) >= (o.h + size.h) / 2 + 2);
      let spot: number | null = null;
      for (let d = 0; d <= reach && spot === null; d += 2) spot = free(y + d) ? y + d : free(y - d) ? y - d : null;
      if (p.z > 1 || (spot === null && drop)) {
        el.style.display = "none";
        return;
      }
      spot ??= y;
      taken.push({ x, y: spot, w: size.w, h: size.h });
      el.style.display = "block";
      el.style.transform = `translate(${x}px, ${spot}px) translate(-50%, -50%)`;
    };
    if (dimGroup.current) {
      // The arrows sit on the side of the box facing the camera: made again when the camera moves to another side.
      let sig = "";
      const cam = t.camera.position.clone().applyMatrix4(dimPose.current.back);
      for (const { box } of dimPieces.current) {
        const { up, side } = dimSides(box, cam);
        sig += `${up}${side.join("")}`;
      }
      if (sig !== dimSide.current) drawDims();
      for (const tag of dimTags.current) place(tag, 120, false);
    }
    if (dimPanelTags.current.length > 0) {
      // Which panels the camera sees takes ray casts, so it is worked out on every other frame.
      dimFrame.current = (dimFrame.current + 1) % 2;
      if (dimFrame.current === 0) {
        const seen = new Map<string, boolean>();
        const cam = t.camera.position.clone().applyMatrix4(dimPose.current.copyBack); // the camera as the main box would see it from the measured one's place
        for (const tag of dimPanelTags.current) {
          if (!seen.has(tag.id)) {
            const info = panelInfo(tag.id, cam);
            seen.set(tag.id, Boolean(info && info.visible && info.front));
          }
        }
        for (const [id, line] of dimPanelLines.current) line.visible = seen.get(id) === true;
        for (const tag of dimPanelTags.current) {
          if (seen.get(tag.id) === true) place(tag, 40, true);
          else tag.el.style.display = "none";
        }
      } else {
        for (const tag of dimPanelTags.current) if (tag.el.style.display !== "none") place(tag, 40, true);
      }
    }
  };
  dimTick.current = followDims;

  const focusPanel = (id: string | null) => {
    blinkId.current = id;
    applyBlink();
    arrowFor.current = null;
    showArrow(null);
    if (!id) {
      const back = savedView.current;
      savedView.current = null;
      if (back) smoothTo(back);
      return;
    }
    const info = panelInfo(id);
    if (!info || info.visible) return;
    if (keepView.current) {
      arrowFor.current = id; // locked view: the camera stays, an arrow shows where the panel is
      followArrow();
      return;
    }
    const to = faceAngles(id);
    const now = getView();
    if (!to || !now) return;
    if (!savedView.current) savedView.current = now;
    smoothTo({ ...now, azimuthDeg: to.azimuthDeg, elevationDeg: to.elevationDeg });
  };

  useImperativeHandle(ref, () => ({
    focusPanel,
    setPanelLabels: (labels) => {
      labelsRef.current = labels;
      labelFrame.current = 1; // draw on the next frame
      syncLabels();
    },
    setDimensions: (cfg) => {
      dimCfg.current = cfg ? { unit: cfg.unit, box: cfg.box !== false, panels: cfg.panels === true } : null;
      refreshDims();
    },
    getDimensions: () => (dimCfg.current ? { ...dimCfg.current } : null),
    highlightPanel: (id) => {
      blinkId.current = id;
      applyBlink();
    },
    setProgress: (p, hingeProgress) => rebuild.current(p, hingeProgress),
    getModelObject: () => three.current?.model?.object ?? null,
    popLabel,
    resetView: frame,
    getView: () => getView(),
    getStartView: () => {
      const fb = frameBase();
      const f = focus.current;
      if (!fb || !f || progressRef.current >= 1) return getView(fb);
      const v = getView({ r: fb.r * f.back, base: f.center });
      return v && storedView(v, fb, f);
    },
    setView: (v) => applyView(v),
    setViewSmooth: (v, ms = 600) => smoothTo(v, ms),
    setGridVisible: (on) => {
      gridOn.current = on;
      rebuildGrid();
    },
    isGridVisible: () => gridOn.current,
    getShadow: () => ({ ...shadowCfg.current }),
    setShadow: (patch) => {
      shadowCfg.current = changedShadow(shadowCfg.current, patch);
      applyShadow();
    },
    setKeepView: (on) => {
      keepView.current = on;
    },
    isKeepView: () => keepView.current,
    getRotation,
    setRotation: (r) => {
      const v = getView();
      if (!v) return;
      applyView({
        ...v,
        ...(r.y === undefined ? {} : { azimuthDeg: Math.max(-180, Math.min(180, r.y)) }),
        ...(r.x === undefined ? {} : { elevationDeg: Math.max(-89, Math.min(89, r.x)) }),
        ...(r.z === undefined ? {} : { rollDeg: Math.max(-180, Math.min(180, r.z)) }),
      });
    },
    onRotation: (cb) => {
      rotationListeners.current.add(cb);
      return () => {
        rotationListeners.current.delete(cb);
      };
    },
    exportGlb: async (watermark) => {
      const t = three.current;
      const shown = t?.model;
      if (!t || !shown) throw new Error("No 3D model to export.");
      let model = shown;
      let temp: { model: CartonModel; tex: THREE.CanvasTexture[] } | null = null;
      if (watermark) {
        // A copy of the model whose outside carries the watermark (and the artwork under it).
        const pics = boardPictures(geo, watermark, t.texSource, textureRect, outsideColor, insideColor, painted, thickness, insideArt);
        const rect = pics.rect;
        const tex = new THREE.CanvasTexture(pics.outside);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = t.renderer.capabilities.getMaxAnisotropy();
        const inTex = new THREE.CanvasTexture(pics.inside);
        inTex.colorSpace = THREE.SRGBColorSpace;
        tex.userData.mimeType = inTex.userData.mimeType = "image/jpeg";
        const { p, hp } = lastBuild.current;
        model = buildCartonModel(geo, { progress: p, ...(hp ? { hingeProgress: hp } : {}), ...(onlyHinges ? { onlyHinges, ...(onlyParts ? { onlyParts } : {}) } : {}), outsideTexture: tex, textureRect: rect, outsideColor: 0xffffff, insideTexture: inTex, insideColor, thickness, ...edgeOptions(boardEdge, thickness), surface: { roughness: surface.roughness, insideRoughness: surface.insideRoughness, gloss: surface.gloss } });
        temp = { model, tex: [tex, inTex] };
      }
      const flats = new Map<THREE.Material, THREE.MeshStandardMaterial>();
      try {
        // glTF uses metres; the scene is in millimetres. Export a scaled copy, standing on y = 0.
        const root = new THREE.Group();
        root.name = "carton";
        root.scale.setScalar(0.001);
        const copy = model.object.clone(true);
        copy.position.set(0, model.size.y / 2, 0);
        // The fibres that can be felt are for this view's light; in the file they would only be a large picture most programs ignore.
        copy.traverse((o) => {
          if (!(o instanceof THREE.Mesh) || !(o.material instanceof THREE.MeshStandardMaterial) || !o.material.bumpMap) return;
          let flat = flats.get(o.material);
          if (!flat) {
            flat = o.material.clone();
            flat.bumpMap = null;
            flat.bumpScale = 1;
            flats.set(o.material, flat);
          }
          o.material = flat;
        });
        root.add(copy);
        root.updateMatrixWorld(true);
        const result = await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true });
        if (!(result instanceof ArrayBuffer)) throw new Error("GLB export failed.");
        return new Blob([result], { type: "model/gltf-binary" });
      } finally {
        flats.forEach((m) => m.dispose());
        if (temp) {
          disposeCartonModel(temp.model);
          temp.tex.forEach((x) => x.dispose());
        }
      }
    },
    snapshot: (size) => {
      const t = three.current;
      if (!t) return null;
      // Pictures never show the helper grid, nor the fold lines.
      const grid = gridObj.current;
      const gridWas = grid?.visible ?? false;
      if (grid) grid.visible = false;
      const folds = marks.current?.lines.object;
      if (folds) folds.visible = false;
      try {
        return takeSnapshot(t, size);
      } finally {
        if (grid) grid.visible = gridWas;
        if (folds) folds.visible = true;
        if (gridWas || folds) t.renderer.render(t.scene, t.camera);
      }
    },
  }));

  const takeSnapshot = (t: NonNullable<typeof three.current>, size?: { width: number; height: number }): string => {
    if (!size) {
      t.renderer.render(t.scene, t.camera);
      return t.renderer.domElement.toDataURL("image/png");
    }
    const shown = t.renderer.getSize(new THREE.Vector2());
    const ratio = t.renderer.getPixelRatio();
    const aspect = t.camera.aspect;
    t.renderer.setPixelRatio(1);
    t.renderer.setSize(size.width, size.height, false);
    t.camera.aspect = size.width / size.height;
    t.camera.updateProjectionMatrix();
    t.renderer.render(t.scene, t.camera);
    const url = t.renderer.domElement.toDataURL("image/png");
    t.renderer.setPixelRatio(ratio);
    t.renderer.setSize(shown.x, shown.y, false);
    t.camera.aspect = aspect;
    t.camera.updateProjectionMatrix();
    t.renderer.render(t.scene, t.camera);
    return url;
  };

  // Renderer, scene, lights: once.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: transparentAtStart.current });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = shadowsAtStart.current;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.NeutralToneMapping; // keeps print colours close to the artwork
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";

    const scene = new THREE.Scene();
    let backdropTex: THREE.CanvasTexture | null = null;
    const paintBackdrop = () => {
      if (transparentAtStart.current) return;
      backdropTex?.dispose();
      backdropTex = backdropAtStart.current === "studio" ? studioBackdrop(el, themeNow()) : null;
      scene.background = backdropTex ?? new THREE.Color(0xf4f4f2);
    };
    paintBackdrop();
    repaintTheme.current = () => {
      paintBackdrop();
      rebuildGrid();
      dimGroup.current?.traverse((o) => {
        if (o.name === "outside-sizes") ((o as THREE.LineSegments).material as THREE.LineBasicMaterial).color.setHex(SIZE_LINES[themeNow()]);
      });
    };
    const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    if (rotateOnlyAtStart.current) {
      controls.enableZoom = false; // the mouse wheel must keep scrolling the page
      controls.enablePan = false;
      renderer.domElement.style.touchAction = "pan-y"; // vertical swipes scroll the page, horizontal ones turn the box
    }
    // Studio light from all sides, one main light for the shadow, and weak lights that shade the corners.
    const light = iconLightAtStart.current ? ICON_LIGHT : STUDIO_LIGHT;
    const room = studioEnvironment(renderer, light.overhead);
    scene.environment = room.texture;
    scene.environmentIntensity = light.room;
    const sun = new THREE.DirectionalLight(0xffffff, light.sun);
    sun.castShadow = shadowsAtStart.current;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0005; // scene units are mm
    scene.add(sun);
    const fill = fillLights(shadowsAtStart.current, light.fill);
    scene.add(...fill);
    renderer.shadowMap.autoUpdate = false; // drawn when the box or the light changes, not on every frame
    const ground = new FloorShadow();
    const contact = new ContactShadow();
    ground.mesh.visible = contact.mesh.visible = false; // until there is a box to draw them for
    scene.add(ground.mesh, contact.mesh);

    three.current = { renderer, scene, camera, controls, sun, fill, ground, contact, relief: null, model: null, tex: null, texSource: null, wm: null };
    const resize = () => {
      const w = Math.max(1, el.clientWidth);
      const h = Math.max(1, el.clientHeight);
      el.dataset.tools = String(toolPercent(w, h)); // the tools beside it shrink with the view
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      // Changing the size clears the canvas; draw at once, in the same frame, or the box blinks while a divider is dragged.
      renderer.render(scene, camera);
    };
    let notifyQueued = false;
    const onChange = () => {
      if ((!onViewChangeRef.current && !onUserViewRef.current && !rotationListeners.current.size) || notifyQueued) return;
      notifyQueued = true;
      requestAnimationFrame(() => {
        notifyQueued = false;
        const v = getView();
        if (!v) return;
        onViewChangeRef.current?.(v);
        if (interacting.current) onUserViewRef.current?.(v);
        rotationListeners.current.forEach((cb) => cb({ x: v.elevationDeg, y: v.azimuthDeg, z: v.rollDeg }));
      });
    };
    controls.addEventListener("change", onChange);
    // The person starts and stops moving the camera; the view keeps settling for a moment after (damping), so "stopped" is a little later.
    let settle: ReturnType<typeof setTimeout> | null = null;
    const onStart = () => {
      if (settle) clearTimeout(settle);
      settle = null;
      interacting.current = true;
    };
    const onEnd = () => {
      if (settle) clearTimeout(settle);
      settle = setTimeout(() => {
        interacting.current = false;
        const v = getView();
        if (v) onUserViewRef.current?.(v);
      }, 400);
    };
    controls.addEventListener("start", onStart);
    controls.addEventListener("end", onEnd);
    // Plus and minus: what is still to be zoomed (natural logarithm), done bit by bit in the frames that follow.
    let zoomLeft = 0;
    let lastFrame = 0;
    const amount = zoomAmounts();
    const stopKeys = rotateOnlyAtStart.current ? null : addZoomView({
      el: () => el,
      zoom: (by, repeat) => {
        if (Math.sign(zoomLeft) === -by) zoomLeft = 0; // the other way now
        zoomLeft += amount(by, repeat, performance.now());
        onStart();
      },
    });
    const zoomOn = (dt: number) => {
      const now = getView()?.zoom;
      if (now === undefined) return void (zoomLeft = 0);
      let by = zoomLeft * zoomEase(dt);
      zoomLeft -= by;
      if (Math.abs(zoomLeft) < 0.002) {
        by += zoomLeft;
        zoomLeft = 0;
      }
      const room = Math.log(KEY_ZOOM[by > 0 ? 1 : 0] / now);
      if (Math.abs(by) >= Math.abs(room)) {
        by = room;
        zoomLeft = 0;
      }
      camera.position.sub(controls.target).multiplyScalar(Math.exp(-by)).add(controls.target);
      if (zoomLeft === 0) onEnd();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    // Hover: the panel under the mouse is reported (once per frame at most), so a screen can light it up elsewhere.
    const picker = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let hovered: string | null = null;
    let hoverFrame = 0;
    const setHovered = (id: string | null) => {
      if (id === hovered) return;
      hovered = id;
      onPanelHoverRef.current?.(id);
    };
    const onMove = (e: PointerEvent) => {
      if (e.buttons !== 0) {
        cancelAnimationFrame(hoverFrame);
        setHovered(null); // dragging the camera
        return;
      }
      cancelAnimationFrame(hoverFrame);
      hoverFrame = requestAnimationFrame(() => {
        const t = three.current;
        if (!t?.model) return;
        const r = renderer.domElement.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        picker.setFromCamera(ndc, camera);
        const hit = picker.intersectObject(t.model.object, true)[0];
        const group = hit?.object.parent;
        // A panel's meshes sit in a group named with the panel id; the rounded folds are named "fold-...".
        setHovered(group && group.name && !group.name.startsWith("fold-") ? group.name : null);
      });
    };
    const onLeave = () => {
      cancelAnimationFrame(hoverFrame);
      setHovered(null);
    };
    // Click: press and release in nearly the same spot (so a camera drag does not count) on a panel.
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const onUp = (e: PointerEvent) => {
      const d = down;
      down = null;
      if (!d || !onPanelClickRef.current || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
      const t = three.current;
      if (!t?.model) return;
      const r = renderer.domElement.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      picker.setFromCamera(ndc, camera);
      const group = picker.intersectObject(t.model.object, true)[0]?.object.parent;
      if (group && group.name && !group.name.startsWith("fold-")) onPanelClickRef.current(group.name);
    };
    const onDouble = (e: MouseEvent) => {
      if (!onPanelDoubleClickRef.current) return;
      const t = three.current;
      if (!t?.model) return;
      const r = renderer.domElement.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      picker.setFromCamera(ndc, camera);
      const group = picker.intersectObject(t.model.object, true)[0]?.object.parent;
      if (group && group.name && !group.name.startsWith("fold-")) onPanelDoubleClickRef.current(group.name);
    };
    renderer.domElement.addEventListener("dblclick", onDouble);
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerleave", onLeave);
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.setAnimationLoop((now: number) => {
      if (zoomLeft !== 0) zoomOn(Math.min(100, now - lastFrame));
      lastFrame = now;
      controls.update();
      arrowTick.current();
      labelTick.current();
      dimTick.current();
      const mats = blinkMats.current;
      if (mats && blinkMeshes.current.length > 0) {
        // Soft blink: a slow breathing glow, not a flash.
        const k = 0.5 + 0.5 * Math.sin(now / 240);
        mats.front.opacity = 0.14 + 0.4 * k;
        mats.through.opacity = 0.05 + 0.13 * k;
      }
      renderer.render(scene, camera);
    });
    return () => {
      stopKeys?.();
      ro.disconnect();
      cancelAnimationFrame(hoverFrame);
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerleave", onLeave);
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("dblclick", onDouble);
      setHovered(null);
      controls.removeEventListener("change", onChange);
      renderer.setAnimationLoop(null);
      blinkMats.current?.front.dispose();
      blinkMats.current?.through.dispose();
      blinkMats.current = null;
      blinkMeshes.current = [];
      const t = three.current;
      marks.current?.lines.dispose();
      marks.current = null;
      clearDims();
      if (gridObj.current) {
        gridObj.current.geometry.dispose();
        (gridObj.current.material as THREE.Material).dispose();
        gridObj.current = null;
      }
      for (const mt of mirrorMats.current) mt.dispose();
      mirrorMats.current = [];
      extras.current = [];
      if (t?.model) disposeCartonModel(t.model);
      scene.environment = null;
      room.dispose();
      scene.background = null;
      backdropTex?.dispose();
      contact.dispose();
      sun.dispose();
      fill.forEach((l) => l.dispose());
      t?.relief?.tex.dispose();
      t?.tex?.dispose();
      t?.wm?.outside.dispose();
      t?.wm?.inside.dispose();
      ground.dispose();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      three.current = null;
      lastGeo.current = null;
      repaintTheme.current = () => {};
    };
    // getView, rebuildGrid and themeNow only read refs and three.current, so the first render's copies stay correct.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The sun / moon button changes every view on the page at once; the next frame shows it.
  useEffect(() => {
    if (themeRef.current === theme) return;
    themeRef.current = theme;
    repaintTheme.current();
  }, [theme]);

  useEffect(() => {
    const c = three.current?.controls;
    if (!c) return;
    c.autoRotate = autoRotate;
    c.autoRotateSpeed = 1.2;
  }, [autoRotate]);

  // Model: rebuilt when geometry, artwork, fold or colours change.
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    if (texture !== t.texSource) {
      t.tex?.dispose();
      t.tex = null;
      if (texture) {
        t.tex = new THREE.CanvasTexture(texture);
        t.tex.colorSpace = THREE.SRGBColorSpace;
        t.tex.anisotropy = t.renderer.capabilities.getMaxAnisotropy();
      }
      t.texSource = texture;
    }
    // With a watermark or a paper pattern the faces are pictures (artwork or board colour, with the pattern and watermark on them).
    let outsideTex = t.tex;
    let outsideRect = textureRect;
    let insideTex: THREE.CanvasTexture | null = null;
    const bandsAt = painted?.bands ? thickness : 0; // only the bands of a pattern move with the thickness
    if (watermark || painted || insideArt) {
      let wm = t.wm;
      if (!wm || wm.geo !== geo || wm.art !== texture || wm.insideArt !== insideArt || wm.artRect !== textureRect || wm.spec !== watermark || wm.color !== outsideColor || wm.inColor !== insideColor || wm.paper !== painted || wm.bandsAt !== bandsAt) {
        wm?.outside.dispose();
        wm?.inside.dispose();
        const made = boardPictures(geo, watermark, texture, textureRect, outsideColor, insideColor, painted, thickness, insideArt);
        const outside = new THREE.CanvasTexture(made.outside);
        outside.colorSpace = THREE.SRGBColorSpace;
        outside.anisotropy = t.renderer.capabilities.getMaxAnisotropy();
        const inside = new THREE.CanvasTexture(made.inside);
        inside.colorSpace = THREE.SRGBColorSpace;
        inside.anisotropy = outside.anisotropy;
        outside.userData.mimeType = inside.userData.mimeType = "image/jpeg"; // for the GLB file: the fibres make a PNG of it very large
        wm = { outside, inside, rect: made.rect, geo, art: texture, insideArt, artRect: textureRect, spec: watermark, color: outsideColor, inColor: insideColor, paper: painted, bandsAt };
        t.wm = wm;
      }
      outsideTex = wm.outside;
      outsideRect = wm.rect;
      insideTex = wm.inside;
    } else if (t.wm) {
      t.wm.outside.dispose();
      t.wm.inside.dispose();
      t.wm = null;
    }
    const useTex = Boolean(outsideTex && outsideRect);
    const sheet = (useTex ? outsideRect : null) ?? sheetRect(geo);
    const felt = `${sheet.width}|${sheet.height}|${reliefKey(paper, thickness)}`;
    if (t.relief?.key !== felt) {
      t.relief?.tex.dispose();
      t.relief = { key: felt, tex: paperRelief(sheet.width, sheet.height, paper, thickness, t.renderer.capabilities.getMaxAnisotropy()) };
    }
    const relief = t.relief.tex;
    // With the view kept, note where the camera is (measured against the box that is still shown) before the box is replaced.
    const kept = (keepView.current || holdView || heldView.current) && lastGeo.current !== geo ? getView() : null;
    const markKey = [geo, thickness, outsideColor, insideColor];
    if (!marks.current || marks.current.key.some((k, i) => k !== markKey[i])) {
      marks.current?.lines.dispose();
      marks.current = { lines: new FoldMarks(geo, thickness > 0 ? thickness : 0, outsideColor, insideColor), key: markKey };
      t.scene.add(marks.current.lines.object);
    }
    marks.current.lines.wear(texture && textureRect ? outsideTex : null, texture && textureRect && insideArt ? insideTex : null, sheet);
    const build = (p: number, hingeProgress?: Readonly<Record<string, number>>) => {
      // Auto focus: the same view, measured against what is shown now and then against what will be.
      const followed = focused.current && t.model && appliedLayout.current === layoutRef.current && lastGeo.current === geo ? getView() : null;
      const zoomWas = followed ? homeZoom() : 1;
      lastBuild.current = { p, ...(hingeProgress ? { hp: hingeProgress } : {}) };
      if (t.model) {
        for (const m of blinkMeshes.current) m.parent?.remove(m); // shared geometry and materials stay alive
        blinkMeshes.current = [];
        clearLayout(); // the copies share what is disposed below
        t.scene.remove(t.model.object);
        disposeCartonModel(t.model);
      }
      t.model = buildCartonModel(geo, {
        progress: p,
        ...(hingeProgress ? { hingeProgress } : {}),
        ...(onlyHinges ? { onlyHinges, ...(onlyParts ? { onlyParts } : {}) } : {}),
        outsideTexture: useTex ? outsideTex : null,
        textureRect: sheet,
        surface: { roughness: surface.roughness, insideRoughness: surface.insideRoughness, gloss: surface.gloss, relief, reliefScale: surface.relief },
        outsideColor: useTex ? 0xffffff : outsideColor, // the texture already contains the board colour
        ...(useTex && insideTex ? { insideTexture: insideTex } : {}),
        insideColor,
        thickness,
        ...edgeOptions(boardEdge, thickness),
      });
      t.scene.add(t.model.object);
      growGrid(geo);
      placeLayout();
      if (followed) applyView({ ...followed, zoom: (followed.zoom / zoomWas) * homeZoom() });
      applyBlink();
    };
    build(progress);
    rebuild.current = build;
    if (!readyFired.current) {
      readyFired.current = true;
      requestAnimationFrame(() => requestAnimationFrame(() => onReadyRef.current?.())); // after the first frame is drawn
    }
    if (lastGeo.current !== geo) {
      lastGeo.current = geo;
      frame();
      if (kept) {
        applyView(kept);
        notifyRotation();
      }
    }
  // `frame` only reads frameMm, which stays constant for the life of a view.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo, texture, textureRect, insideArt, progress, onlyHinges, onlyParts, outsideColor, insideColor, thickness, watermark, boardEdge?.color, boardEdge?.flute, boardEdge?.wrapped, paper]);

  useEffect(() => {
    heldView.current = holdView; // after the box was built
  }, [holdView]);

  // A different layout (or none): arrange the copies and glide the camera to the layout's view (or back to the standard one).
  useEffect(() => {
    const t = three.current;
    if (!t?.model || appliedLayout.current === layout) return;
    const before = appliedLayout.current;
    placeLayout();
    fitBounds();
    if (layout) {
      // Only the camera numbers changed and the camera is already there (the person moved it): nothing to glide to.
      const now = getView();
      const sameTurn = (a: number, b: number) => Math.abs((((a - b) % 360) + 540) % 360 - 180) < 1.5;
      const sameBoxes = before && JSON.stringify(before.items) === JSON.stringify(layout.items) && JSON.stringify(before.mirror) === JSON.stringify(layout.mirror);
      const there = now && sameTurn(now.azimuthDeg, layout.azimuthDeg) && Math.abs(now.elevationDeg - layout.elevationDeg) < 1.5 && Math.abs(now.zoom / layout.zoom - 1) < 0.02;
      if (sameBoxes && there) return;
    }
    smoothTo(homeView() ?? { ...STANDARD_VIEW, progress: progressRef.current }, 700);
  // The helpers only read refs and three.current.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  // Auto focus switched on: glide to the middle of what is shown, all of it in the picture; the turn of the camera stays. Off: the camera stays where it is.
  useEffect(() => {
    if (focused.current === autoFocus) return;
    if (moveAnim.current !== null) cancelAnimationFrame(moveAnim.current); // its steps are measured the other way
    moveAnim.current = null;
    focused.current = autoFocus;
    const now = autoFocus ? getView() : null;
    if (!now) return;
    const { zoom, panX, panY, panZ } = homeView() ?? STANDARD_VIEW;
    smoothTo({ ...now, zoom: Math.min(now.zoom, zoom), panX, panY, panZ }, 500);
  // The helpers only read refs and three.current.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus]);

  return <div ref={host} className={className} data-testid="carton-3d" />;
});
