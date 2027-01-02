"use client";

import { useDeferredValue, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppWindow, ArrowDownToLine, Check, ListOrdered, Menu, Merge, Minus, Move, Pencil, Play, Plus, Redo2, RotateCcw, Scissors, SquarePlus, Undo2, Wand2, X } from "lucide-react";
import { applyWindows, canMovePieces, createImportedGenerator, detectFoldSetup, hasPieceMoves, MAX_LIFT_MM, movePiece, pieceBoxes, placeLines, unmovePieces, THICKNESS_RANGE, validateFoldSetup, type DielineGeometry, type FlatDieline, type FoldRing, type FoldSetup, type PanelRole, type PieceMove, type WindowSpec, partFits, type WatermarkSpec } from "@packaging/dieline-engine";
import { frontTurnDeg, modelTurnDeg, turnsWhileFolding } from "@packaging/model3d";
import type { FlatDielineData } from "@packaging/svg-import";
import { Toggle } from "@/components/admin/pages/fields";
import { Button } from "@/components/ui/button";
import { CartonView, type CartonViewHandle } from "@/components/viewer3d/carton-view";
import { applyFoldSteps, depthOf, makeBase, moveHinge, pieceMap, pieceNameOf, pieceOf, rootsOf, setFront, setGround, setLift, setMainName, setTurnWhileFolding, sortedFolds, sortedHinges, stepCount, stepsOf, updateHinge, updatePanel, updatePartMeta } from "@/lib/fold-edit";
import { applyAssemblySteps, assemblyQueue, assemblySteps, goes, isHidden, letMove, makeMainPiece, moveFoldRow, moveKey, partsOn, seatOf, setBase, setLevel, setMainPart, setSeatStep, setStillShift, setTarget, shiftPart, stillShift, takePlace } from "@/lib/assembly-edit";
import { BOARD_ROOM, carryWindows, dragStep, PIECE_ROOM, pieceGaps, startOnSheet, type DragStep } from "@/lib/piece-drag";
import { cutPreview, emptyAreaAt, fillEmptyPanel, mergePanels, panelAt, splitPanel, type EmptyArea, type PanelEdit } from "@/lib/panel-edit";
import { rigidStops, type RigidBox } from "@/lib/rigid-box";
import { notify } from "@/lib/notify";
import { ConstructionEditor, PieceLinksEditor } from "./construction-editor";
import { HelpTip, InfoTip } from "./help-tip";
import { PiecesEditor } from "./pieces-editor";
import { HingeList } from "./hinge-list";
import { FoldRowPanel } from "./fold-row-panel";
import { GoesTo, PartPlacePanel, Shift } from "./part-place-panel";
import { StillPlacePanel } from "./still-place-panel";
import { FoldSeamsDialog } from "./fold-seams-dialog";
import { PanelKindHelp } from "./panel-kind-help";
import { confirmAction } from "@/lib/confirm";
import { QUICK_SLIDE_MS, QuickSortBar } from "./quick-sort-bar";
import { addToStep, dropStep, foldNote, moveChip, openStepAfter, removeChip, swapSteps, type QueuedLine } from "@/lib/quick-sort";
import type { ViewSettings } from "@/lib/view-settings";
import { useAutoFocus } from "@/components/viewer3d/auto-focus";
import { FOLD_STEP, foldPercent, isAtFold } from "@/components/viewer3d/fold-range";
import { MIN_PLAY_MS, STEP_MS } from "@/components/viewer3d/play-time";
import { SceneTools } from "@/components/viewer3d/scene-tools";
import { pathData } from "@/lib/template-import";
import { importedStartParams } from "@/lib/imported-start";
import { materialFor, materialsFor, MATERIAL_TYPES, type Unit } from "@/components/dielines/units";
import { boardLookOf, wrapOf, type Board } from "@/lib/board-look";
import { usePaperPattern } from "@/components/viewer3d/paper-pattern-provider";
import { WindowEditorModal } from "./window-editor-modal";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { createPref } from "@/lib/local-pref";
import { keepOpenTab, readOpenTab } from "@/lib/open-tab";
import { createSize } from "@/lib/saved-size";
import { isTyping } from "@/lib/shortcut-target";
import { RangeSlider } from "@/components/ui/range-slider";

/** The "Bottom (on the ground)" picker is hidden for now (the code stays; set this to true to show it again). A ground panel set earlier still applies. */
const SHOW_GROUND_PICKER = false;
/** The sheet and the 3D view share one height: this at first, never below the minimum (px). */
const SECTION_H = 460;
const SECTION_MIN_H = 240;
/** Move tool: how close (px) a part must come to the edge or middle of another one to snap in line with it. */
const SNAP_PX = 7;
/** How long a click on a panel waits for a second one before the settings of the panel open (ms). */
const DOUBLE_CLICK_MS = 250;
/** How long a panel blinks on the sheet after a double click in the 3D view (ms). */
const FLASH_MS = 4000;
/** Sizes the user dragged are remembered for the next visit. */
const splitSize = createSize("fold-editor-split", 50, 25, 75);
const sectionSize = createSize("fold-editor-height", SECTION_H, SECTION_MIN_H, 4000);
/** "Show Labels" under the 3D view, kept in this browser for every template. */
const labelsPref = createPref<"on" | "off">("fold-editor-labels", "on", (v): v is "on" | "off" => v === "on" || v === "off");

const ROLE_OPTIONS: { value: PanelRole; label: string; hint: string }[] = [
  { value: "body", label: "Wall / main panel", hint: "A side of the box or the front of a card." },
  { value: "closure", label: "Lid or bottom", hint: "A big panel that closes the top or bottom." },
  { value: "tuck", label: "Tuck flap", hint: "A flap that tucks inside." },
  { value: "dust-flap", label: "Dust flap", hint: "A small side flap inside the box." },
  { value: "glue-flap", label: "Glue flap", hint: "The strip that is glued to another panel." },
  { value: "bottom-flap", label: "Bottom flap", hint: "Outer flap of a glued bottom." },
  { value: "lock-flap", label: "Lock flap", hint: "Inner flap of a glued bottom." },
];

const noSubscribe = () => () => {};


const DEPTH_COLORS = ["#fde68a", "#bfdbfe", "#bbf7d0", "#fbcfe8", "#ddd6fe", "#fed7aa", "#a5f3fc"];
/** The parts of a split template, the one that lies still first. */
const PART_COLORS = ["#fde68a", "#bfdbfe", "#bbf7d0", "#fbcfe8", "#ddd6fe", "#fed7aa", "#a5f3fc", "#d9f99d"];
const field = "h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
const NO_KINDS: { value: PanelRole; label: string; hint: string }[] = [];

/**
 * A split template: a box of several boards. They fold on their own, as here, and are then put together, so next to the folds there are
 * parts that go to a place (their seat in the setup). In Quick sort a click on the base of a part adds that moment.
 */
export interface BoardsMode {
  /** The box a setup makes, for the 3D view. */
  build: (setup: FoldSetup) => RigidBox | null;
  /** The setup the system works out. "Use automatic" goes back to it. */
  automatic: FoldSetup;
}

type Sel = { kind: "panel"; id: string } | { kind: "hinge"; id: string } | null;

/** Width and height (mm) of a panel's bounding box. */
const panelSize = (poly: readonly number[]) => {
  const xs = poly.filter((_, i) => i % 2 === 0);
  const ys = poly.filter((_, i) => i % 2 === 1);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};

/** What the drawing shows with the Move tool: the sheet with room around it to move a piece to. */
const roomAround = (b: { x: number; y: number; w: number; h: number }) => {
  const [across, down] = [b.w * 0.17 + Math.max(b.w, b.h) * 0.04, b.h * 0.17 + Math.max(b.w, b.h) * 0.04];
  return { x: b.x - across, y: b.y - down, w: b.w + 2 * across, h: b.h + 2 * down };
};
/** The box around the cut lines of a sheet. */
const boundsOf = (cut: readonly { pts: readonly number[] }[]) => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { pts } of cut) {
    for (let i = 0; i + 1 < pts.length; i += 2) {
      [x0, x1] = [Math.min(x0, pts[i]!), Math.max(x1, pts[i]!)];
      [y0, y1] = [Math.min(y0, pts[i + 1]!), Math.max(y1, pts[i + 1]!)];
    }
  }
  return x1 >= x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 100, h: 100 };
};

const centroid = (poly: readonly number[]): [number, number] => {
  let x = 0;
  let y = 0;
  const n = poly.length / 2;
  for (let i = 0; i < poly.length; i += 2) {
    x += poly[i]!;
    y += poly[i + 1]!;
  }
  return [x / n, y / n];
};

/** A link-like button at the end of the message beside the tools menu: Cancel, Done. */
const hintLink = "shrink-0 font-medium underline underline-offset-2 outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 rounded-sm";

/**
 * The admin's 3D fold screen for an imported dieline: pick the panels, say which one stays
 * flat, and for every fold line its order, direction and angle, with a live 3D preview.
 * The same screen sets up a split template (`boards`, see split-fold-editor.tsx). A piece of an ordinary template can have an exact place
 * too (Piece placement tab); from then on the two work the same: one list of steps for all the pieces, with that move in it.
 */
export function FoldSetupEditor({
  flat,
  fold,
  onChange: emitFold,
  stale,
  onQuickChange,
  onEditLines,
  startView = null,
  memoryKey,
  windows = [],
  onWindows,
  watermark = null,
  boards = null,
  boxPaper = null,
  materialTab = null,
}: {
  /** Given, this is a split template: `fold` is the setup of its boards, and `flat` their outlines, before any was moved. Keep it the same while the drawing is. */
  boards?: BoardsMode | null;
  /** Split template: the paper around its boards, for the 3D view. */
  boxPaper?: Board | null;
  /** Split template: what its tab "Material & Paper" shows (an ordinary template has the box settings there). */
  materialTab?: ReactNode;
  /** The watermark of the admin settings, shown on the 3D box; null = switched off. */
  watermark?: WatermarkSpec | null;
  /** Window holes new projects start with. They are cut into the 3D preview here. */
  windows?: readonly WindowSpec[];
  /** Given, the "Window holes" button opens the window editor and reports the result. */
  onWindows?: (w: WindowSpec[]) => void;
  flat: FlatDielineData;
  fold: FoldSetup | null;
  onChange: (f: FoldSetup | null) => void;
  /** True when the lines changed after the fold was set up: it must be detected again or removed. */
  stale: boolean;
  /** Given, an "Edit fold lines" button (next to Detect again) opens the raw data of the fold lines. */
  onEditLines?: () => void;
  /** Told when Quick sort opens or closes, so the page can clear the bottom of the window for it. */
  onQuickChange?: (open: boolean) => void;
  /** The template's saved starting 3D view: the preview opens with it, returns to it on reset, and moves to it when it changes. */
  startView?: ViewSettings | null;
  /** Edit page: saving rebuilds this editor from the saved data. With a key, the open tab is remembered across that. */
  memoryKey?: string;
}) {
  const [sel, setSel] = useState<Sel>(null);
  /** "Blink mode": hovering a panel on the flat sheet makes the same panel blink softly on the 3D box. */
  // Blink Mode is always on: the panel under the mouse blinks on the 3D box. (No switch is shown for it.)
  const blinkMode = true;
  const [hoverId, setHoverId] = useState<string | null>(null);
  // The panel under the mouse in the 3D view: it is lit on the flat sheet.
  const [hover3d, setHover3d] = useState<string | null>(null);
  // The panel that blinks on the sheet after a double click in the 3D view.
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);
  // The chip in the Quick sort bar that is under the pointer (its key): the panel of its fold line is lit on the sheet and on the 3D box.
  const [sortHover, setSortHover] = useState<string | null>(null);
  // Hand tools for the panels: "merge" (click a fold line to join the two panels it separates) and "split" (two clicks draw a cut across a panel).
  // And "move", next to the zoom buttons: a whole piece (a lid, a tray) is dragged to another place on the sheet.
  const [tool, setTool] = useState<"merge" | "split" | "fill" | "move" | null>(null);
  // Fill tool: the empty area under the pointer, shown before it is clicked.
  const [fillHover, setFillHover] = useState<EmptyArea | null>(null);
  const [cutFrom, setCutFrom] = useState<[number, number] | null>(null);
  const [cutTo, setCutTo] = useState<[number, number] | null>(null);
  const [mergeHover, setMergeHover] = useState<string | null>(null);
  // Undo / redo of every change to the fold setup (panels, steps, angles, names...), also with Ctrl / Cmd + Z and Ctrl + Y / Ctrl + Shift + Z.
  // Changes that come one right after the other (typing a name, dragging a slider) count as one step.
  const [history, setHistory] = useState<{ past: FoldSetup[]; future: FoldSetup[]; at: FoldSetup | null; hot: boolean }>({ past: [], future: [], at: fold, hot: false });
  if (history.at !== fold && (history.past.length > 0 || history.future.length > 0)) setHistory({ past: [], future: [], at: fold, hot: false }); // the setup was replaced from outside
  /** Hand a setup on. Where its pieces lie on the sheet may be new (Move, undo of it): the window holes in them go along. */
  const emit = (f: FoldSetup | null) => {
    if (fold && f && onWindows && windows.length > 0 && (hasPieceMoves(fold) || hasPieceMoves(f))) {
      try {
        const [before, after] = [fold, f].map((s) => createImportedGenerator("move", flat as FlatDieline, s).generate(importedStartParams(flat, s)));
        const next = carryWindows(windows, before!, after!);
        if (next.some((x, i) => x !== windows[i])) onWindows(next);
      } catch {
        // a setup with a problem makes no sheet: the holes stay, and the page says what is wrong
      }
    }
    emitFold(f);
  };
  const onChange = (f: FoldSetup | null) => {
    if (fold && f !== fold) {
      // "hot" lasts half a second after a change: changes in that time (typing, dragging) join the step before.
      const together = history.hot && history.past.length > 0;
      setHistory((h) => ({ past: together ? h.past : [...h.past.slice(-99), fold], future: [], at: f, hot: true }));
      window.setTimeout(() => setHistory((h) => (h.hot ? { ...h, hot: false } : h)), 500);
    }
    emit(f);
  };
  const undoEdit = () => {
    const prev = history.past[history.past.length - 1];
    if (!prev || !fold) return;
    setHistory((h) => ({ past: h.past.slice(0, -1), future: [fold, ...h.future], at: prev, hot: false }));
    emit(prev);
    setSel(null);
  };
  const redoEdit = () => {
    const next = history.future[0];
    if (!next || !fold) return;
    setHistory((h) => ({ past: [...h.past, fold], future: h.future.slice(1), at: next, hot: false }));
    emit(next);
    setSel(null);
  };
  const historyKeys = useRef({ undo: undoEdit, redo: redoEdit });
  useEffect(() => {
    historyKeys.current = { undo: undoEdit, redo: redoEdit };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || !(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      const redo = (k === "z" && e.shiftKey) || (k === "y" && !e.metaKey && !e.shiftKey);
      if (k !== "z" && !redo) return;
      // Typing in a field keeps the browser's own undo; so does an open dialog (the window editor has its own).
      // A slider, checkbox or button has no text to undo, so the shortcut works while one of those has focus (the Open / Closed slider).
      if (isTyping(e.target)) return;
      if (document.querySelector("dialog[open], [role='dialog']")) return;
      e.preventDefault();
      if (redo) historyKeys.current.redo();
      else historyKeys.current.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const sheetSvg = useRef<SVGSVGElement>(null);
  // Size of the panel names on the flat sheet: "sm" (about 60% of the usual size) at first; "mid" is the usual size.
  const [labelSize, setLabelSize] = useState<"sm" | "mid">("sm");
  useEffect(() => {
    if (!tool) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (cutFrom) {
        setCutFrom(null);
        setCutTo(null);
      } else setTool(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool, cutFrom]);
  // The fold line of the panel just clicked while Quick sort is open: its row in the steps table is lit (the page does not scroll to it).
  const [picked, setPicked] = useState<string | null>(null);
  // Which piece's fold list is shown (one tab per piece). Selecting something in the picture switches to its piece.
  // The page is built again after every save, so the tab chosen last is kept outside of it.
  const keptTab = useSyncExternalStore(noSubscribe, () => readOpenTab(memoryKey), () => 0);
  const [chosenTab, setTab] = useState<number | null>(null);
  const tab = chosenTab ?? keptTab;
  useEffect(() => {
    if (memoryKey && chosenTab !== null) keepOpenTab(memoryKey, chosenTab);
  }, [memoryKey, chosenTab]);
  const [seenSel, setSeenSel] = useState<Sel>(null);
  if (seenSel !== sel) {
    setSeenSel(sel);
    if (sel && fold) {
      const panelId = sel.kind === "panel" ? sel.id : fold.hinges.find((h) => h.id === sel.id)?.childId;
      const piece = panelId ? pieceMap(fold).get(panelId) : undefined;
      if (piece !== undefined && piece !== tab) setTab(piece);
    }
  }
  // Quick sort: while on, a click on a fold line (or the panel it swings) adds it to `queue` with the step now chosen
  // (1 at first; "Add step" opens a new one right after it, and the lines clicked from then on take that step).
  // A line can be in several steps, with its own angle in each: a chip per step (see lib/quick-sort.ts).
  const [quick, setQuick] = useState(false);
  const [quickClosing, setQuickClosing] = useState(false);
  useEffect(() => {
    onQuickChange?.(quick);
    return () => onQuickChange?.(false);
  }, [quick, onQuickChange]);
  const [queue, setQueue] = useState<QueuedLine[]>([]);
  const [quickStep, setQuickStep] = useState(1);
  // How many steps the bar shows. Empty steps stay in the bar (they are dropped when the sort is applied), so a line can be added to any of them.
  const [quickCount, setQuickCount] = useState(1);
  // The fold line whose settings are open in the side panel (opened from a chip of the Quick sort bar), and which of its chips.
  // For a part that goes to a place in a step of its own `id` is the name of its move (moveKey), and the panel says where the part goes.
  const [editHinge, setEditHinge] = useState<{ id: string; chip: string | null } | null>(null);
  // The part that goes to the next panel that is clicked, and where that was asked: in that side panel, or on the Piece placement tab.
  const [pick, setPick] = useState<{ rootId: string; at: "panel" | "tab" } | null>(null);
  const picking = pick !== null;
  if (pick?.at === "panel" && !editHinge) setPick(null);
  const pickHint = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (pick?.at !== "tab") return;
    pickHint.current?.scrollIntoView({ behavior: "smooth", block: "start" }); // the tab is below the drawing
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPick(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pick]);
  /** All the pieces share one list of steps, and a piece goes to its place in one of them. */
  const oneList = boards !== null || (fold?.parts ?? []).some(goes);
  // "Preview 3D folding" in the Quick sort bar: while on, the 3D box folds in the order being sorted (steps of the clicked lines first).
  const [previewSort, setPreviewSort] = useState(true);
  // "Strict" next to it: while on, only the queued lines fold in that preview. The other panels stay flat, at every fold amount.
  const [strictSort, setStrictSort] = useState(true);
  // What the 3D box is folded by while sorting (null = the saved fold). It follows a moment behind: the bar answers a click at once, and
  // the box, which takes longer to build, comes after it.
  const sorting = useMemo(() => (quick && previewSort ? { queue, strict: strictSort } : null), [quick, previewSort, strictSort, queue]);
  const shownSort = useDeferredValue(sorting);
  const strictHinges = useMemo(() => (shownSort?.strict ? [...new Set(shownSort.queue.map((q) => q.id))] : null), [shownSort]);
  // The parts that go to their exact place in that preview (by their base panel).
  const strictParts = useMemo(() => (oneList && fold && shownSort?.strict ? (fold.parts ?? []).filter((p) => shownSort.queue.some((q) => q.id === moveKey(p.rootId))).map((p) => p.rootId) : null), [oneList, fold, shownSort]);
  // Move tool: the piece being dragged (0 = the main body) and how far, until it is let go; and the one the arrow keys move.
  const [drag, setDrag] = useState<({ piece: number } & DragStep) | null>(null);
  const [held, setHeld] = useState<number | null>(null);
  const live = useMemo(() => (fold && drag ? movePiece(fold, drag.piece, drag.by) : fold), [fold, drag]);
  // The 3D box follows the drag a moment behind; the drawing does not wait for it.
  const dragLate = useDeferredValue(drag);
  const dragShown = drag ? dragLate : null;
  // With the Move tool the open box lies as the sheet does.
  const asSheet = tool === "move";
  const boxFold = useMemo(() => {
    const now = fold && dragShown ? movePiece(fold, dragShown.piece, dragShown.by) : fold;
    return now && asSheet ? startOnSheet(now) : now;
  }, [fold, dragShown, asSheet]);
  const [warnings, setWarnings] = useState<readonly string[]>([]);
  const [progress, setProgress] = useState(startView?.progress ?? 1);
  const view = useRef<CartonViewHandle>(null);
  const autoFocus = useAutoFocus();
  // Sheet | 3D side by side (xl and up): share (%) of the width the sheet takes, set by dragging the divider between them.
  const splitBox = useRef<HTMLDivElement>(null);
  const splitDrag = useRef<number | null>(null);
  const [splitPct, setSplitPct] = splitSize.useSize();
  // Height (px) of the sheet and the 3D view, one for both: the bar under them drags it taller or shorter.
  const [sectionH, setSectionH] = sectionSize.useSize();
  const heightDrag = useRef<{ y: number; h: number } | null>(null);
  const resizeSection = (h: number) => setSectionH(Math.min(Math.max(SECTION_MIN_H, window.innerHeight * 1.5), h));
  const anim = useRef<number | null>(null);
  // The board picked on the "Material & Paper" tab (null = not picked: the family is guessed from the thickness). The 3D preview shows its colour, grain, cut edge and thickness.
  const [pickedMaterial, setPickedMaterial] = useState<string | null>(null);

  // A newly saved (or removed) starting view shows in this preview at once: the fold amount is set while rendering, the camera in an effect.
  const [seenView, setSeenView] = useState(startView);
  if (seenView !== startView) {
    setSeenView(startView);
    if (startView) setProgress(startView.progress);
  }
  const cameraView = useRef(startView);
  useEffect(() => {
    if (cameraView.current === startView) return;
    cameraView.current = startView;
    view.current?.resetView();
  }, [startView]);

  // Rings of panels found by the last detection (petals around a corner, for example): one fold line of each stays open, and the admin may choose which.
  const [rings, setRings] = useState<readonly FoldRing[]>([]);
  const [seamsOpen, setSeamsOpen] = useState(false);
  // The slits the admin chose (fold lines kept open) in the last "Apply"; a plain Detect clears them.
  const [slits, setSlits] = useState<readonly (readonly number[])[]>([]);
  const detect = (openLines?: readonly (readonly number[])[]) => {
    const r = detectFoldSetup(flat as FlatDieline, openLines ? { openLines } : {});
    setWarnings(r.warnings);
    setRings(r.loops ?? []);
    setSlits(openLines ?? []);
    setSeamsOpen(false);
    setEditHinge(null);
    setSel(null);
    setQuick(false);
    setQueue([]);
    setQuickStep(1);
    setQuickCount(1);
    onChange(r.setup);
  };

  /** "Detect again" starts the whole fold setup over, so it asks first. */
  const detectAgain = async () => {
    const ok = await confirmAction({
      title: "Detect panels and folds again?",
      description: "This resets the fold setup: panel names and kinds, the base, the bottom, the front, Turn while folding, fold steps, directions, angles and the places of the parts on the sheet go back to what is detected. Window holes are kept. This cannot be undone.",
      confirmLabel: "Detect again",
    });
    if (ok) detect();
  };

  /** Split template: back to the folds, places and names the system works out. */
  const backToAutomatic = async () => {
    if (!boards) return;
    const ok = await confirmAction({
      title: "Use the automatic 3D again?",
      description: "The steps, angles, names and places set up here are removed. Undo brings them back until you leave this page.",
      confirmLabel: "Use automatic",
    });
    if (!ok) return;
    if (quick) stopQuick();
    setEditHinge(null);
    setSel(null);
    onChange(boards.automatic);
  };

  const problems = useMemo(() => (fold ? validateFoldSetup(fold) : []), [fold]);
  const geo = useMemo<{ geo: DielineGeometry | null; error: string | null; thickness?: number; stops?: { label: string; at: number }[] }>(() => {
    if (!boxFold || problems.length || stale) return { geo: null, error: null };
    try {
      if (boards) {
        const box = boards.build(shownSort ? applyAssemblySteps(boxFold, shownSort.queue) : boxFold);
        // While only the lines being sorted fold, there is no moment at which the box stands open.
        return box ? { geo: box.geo, error: null, thickness: box.thickness, stops: rigidStops(shownSort?.strict ? { ...box, openAt: 0 } : box) } : { geo: null, error: "The 3D box could not be built from these boards." };
      }
      const f = flat as FlatDieline;
      const params = importedStartParams(flat, boxFold);
      const shown = shownSort && shownSort.queue.length > 0 ? (oneList ? applyAssemblySteps : applyFoldSteps)(boxFold, shownSort.queue) : boxFold;
      return { geo: createImportedGenerator("preview", f, shown).generate(params), error: null, thickness: params.thickness };
    } catch (e) {
      return { geo: null, error: e instanceof Error ? e.message : "The 3D preview could not be built." };
    }
  }, [boxFold, problems, stale, flat, shownSort, boards, oneList]);
  /** How far the chosen front and "Turn while folding" turn the open sheet about the vertical (degrees). */
  const sheetDeg = useMemo(() => Math.round((geo.geo ? modelTurnDeg(geo.geo, 0) : 0) * 100) / 100, [geo.geo]);
  /** Whether "Turn while folding" does anything for this box: its bottom is not the base and swings round while it folds. */
  const canTurn = useMemo(() => Boolean(geo.geo && turnsWhileFolding(geo.geo)), [geo.geo]);

  // The flat sheet seen from above is the dieline turned over (up and down swapped), because the box folds upward and the print faces down.
  // So when the sheet is fully open, the camera goes below it and shows it the way the dieline is drawn; when it folds, the camera goes back.
  // Not while the view is locked, and not after the person moved the camera themselves while the sheet was open.
  const flatNow = progress < 0.005;
  const wasFlat = useRef(flatNow);
  const turnedFrom = useRef<ViewSettings | null>(null);
  const lookFromBelow = (smooth: boolean) => {
    const h = view.current;
    // The boards of a split template are seen from above, where they are put together, but as the drawing has them while they are moved in it.
    if ((boards && !asSheet) || !h || h.isKeepView()) return;
    const now = h.getView();
    if (!now || now.elevationDeg <= -60) return; // already below
    turnedFrom.current = now;
    const to = { ...now, azimuthDeg: sheetDeg, elevationDeg: -89, rollDeg: 0 }; // turned with the box, so the sheet still reads as drawn
    if (smooth) h.setViewSmooth(to);
    else h.setView(to);
  };
  const lookBack = () => {
    const now = turnedFrom.current && view.current?.getView();
    if (now) view.current!.setViewSmooth({ ...turnedFrom.current!, progress: now.progress });
    turnedFrom.current = null;
  };
  useEffect(() => {
    if (wasFlat.current === flatNow) return;
    wasFlat.current = flatNow;
    if (flatNow) lookFromBelow(true);
    else lookBack();
  });
  // A sheet that is already open when the preview first appears (its start view or a fold amount of 0) is turned at once.
  const onViewReady = () => {
    if (flatNow) lookFromBelow(false);
  };
  // Another front, or "Turn while folding" switched, turns the box: an open sheet seen from below turns the camera with it.
  const seenTurn = useRef(sheetDeg);
  useEffect(() => {
    if (seenTurn.current === sheetDeg) return;
    seenTurn.current = sheetDeg;
    const h = view.current;
    const now = h?.getView();
    if (h && now && flatNow && !h.isKeepView() && now.elevationDeg <= -60) h.setView({ ...now, azimuthDeg: sheetDeg });
  }, [sheetDeg, flatNow]);

  // Panel settings open in a dialog that slides down from the top; the last panel stays in it while it slides back up.
  const panelDialog = useRef<HTMLDialogElement>(null);
  const panelName = useRef<HTMLInputElement>(null);
  const selPanel = sel?.kind === "panel" ? fold?.panels.find((p) => p.id === sel.id) : undefined;
  const [lastPanel, setLastPanel] = useState(selPanel);
  if (selPanel && selPanel !== lastPanel) setLastPanel(selPanel);
  const shownPanel = selPanel ?? lastPanel;
  const panelOpen = selPanel !== undefined;
  /** Whether the panel in the dialog is the front of the 3D view, and whether it could be (a side wall of the closed box). */
  const isFront = shownPanel !== undefined && fold?.frontId === shownPanel.id;
  const canFront = useMemo(() => Boolean(geo.geo && shownPanel && geo.geo.foldTree.panels.some((p) => p.id === shownPanel.id) && frontTurnDeg(geo.geo, shownPanel.id) !== null), [geo.geo, shownPanel]);
  useEffect(() => {
    const d = panelDialog.current;
    if (!d) return;
    if (panelOpen && !d.open) {
      d.showModal();
      // ready to rename: focus the Name field with its text selected
      panelName.current?.focus({ preventScroll: true });
      panelName.current?.select();
    } else if (!panelOpen && d.open) d.close();
  }, [panelOpen]);

  // Window holes: cut into the preview (the ones that do not fit the dieline any more are left out here and flagged on the page).
  const [windowsOpen, setWindowsOpen] = useState(false);
  const [windowUnit, setWindowUnit] = useState<Unit>("mm");
  // During a drag the holes go along with their piece, as they do when it is let go.
  const dragging = dragShown !== null;
  const beforeDrag = useMemo(() => {
    if (!dragging || !fold || windows.length === 0) return null;
    try {
      return createImportedGenerator("move", flat as FlatDieline, fold).generate(importedStartParams(flat, fold));
    } catch {
      return null; // a setup with a problem makes no sheet
    }
  }, [dragging, fold, flat, windows.length]);
  const windowResult = useMemo(() => (geo.geo && windows.length > 0 ? applyWindows(geo.geo, beforeDrag ? carryWindows(windows, beforeDrag, geo.geo) : windows) : null), [geo.geo, windows, beforeDrag]);
  const shownGeo = windowResult ? windowResult.geo : geo.geo;
  // The board in the 3D preview: the picked family (or the one that fits the thickness), with its look and the real thickness.
  const boardThickness = geo.thickness ?? 0;
  const around = boards ? boxPaper ?? wrapOf() : null;
  const boardTypeId = around?.family ?? pickedMaterial ?? materialFor(boardThickness || 0.5, materialsFor(THICKNESS_RANGE.min, THICKNESS_RANGE.max)).typeId;
  const paper = usePaperPattern(boardTypeId);
  const boardColor = around?.color ?? MATERIAL_TYPES.find((t) => t.id === boardTypeId)?.color ?? "#c9a574";
  // Hard boards are wrapped in paper: no bare board is seen, not on the cut edges and not inside.
  const boardLook = around?.look ?? boardLookOf(boardTypeId);
  // Blink Mode: the panel under the mouse on the flat sheet blinks on the 3D box (the box keeps it across rebuilds).
  const sortLine = quick && sortHover ? queue.find((q) => q.key === sortHover)?.id : undefined;
  const sortHinge = sortLine ? fold?.hinges.find((h) => h.id === sortLine) ?? null : null;
  const sortPanel = sortHinge?.childId ?? (sortLine ? fold?.parts?.find((p) => moveKey(p.rootId) === sortLine)?.rootId : undefined) ?? null;
  // The panel under the pointer on the sheet or in the 3D view: its chips in the Quick sort bar blink, and the bar scrolls to its (first) step.
  const overPanel = hoverId ?? hover3d;
  const overLine = quick && overPanel ? (fold?.hinges.find((h) => h.childId === overPanel)?.id ?? (oneList ? moveKey(overPanel) : undefined)) : undefined;
  const overChips = overLine ? queue.filter((q) => q.id === overLine).map((q) => q.key) : [];
  // The fold chosen in the steps table (or its line on the sheet): the panel it swings stays lit on the sheet and on the 3D box, except while the pointer is on another one.
  const selHinge = sel?.kind === "hinge" ? fold?.hinges.find((h) => h.id === sel.id) : undefined;
  const blinkTarget = blinkMode ? sortPanel ?? hoverId ?? hover3d ?? selHinge?.childId ?? null : null;
  useEffect(() => {
    view.current?.focusPanel(blinkTarget);
  }, [blinkTarget, shownGeo]);
  // "Show Labels": the name of each panel is written on it in the 3D box (the names are the ones on the flat sheet).
  const showLabels = useSyncExternalStore(labelsPref.subscribe, labelsPref.read, () => labelsPref.fallback) === "on";
  const labelNames = useMemo(() => (showLabels && fold ? Object.fromEntries(fold.panels.map((p) => [p.id, p.label || p.id])) : null), [showLabels, fold]);
  useEffect(() => {
    view.current?.setPanelLabels(labelNames);
  }, [labelNames, shownGeo]);
  const fits = useMemo(() => (geo.geo ? partFits(geo.geo.foldTree) : []), [geo.geo]);

  /** The lines of the sheet, each with its piece: where they are now, also during a drag. */
  const lines = useMemo(() => ({ cut: placeLines(flat.cut, live), crease: placeLines(flat.crease, live) }), [flat, live]);
  const movable = useMemo(() => !stale && canMovePieces(flat as FlatDieline, fold), [stale, flat, fold]);
  const moving = tool === "move" && movable;
  const room = boards ? BOARD_ROOM : PIECE_ROOM;
  if (tool === "move" && !movable) setTool(null);
  if (!moving && (drag || held !== null)) {
    setDrag(null);
    setHeld(null);
  }
  const boxes = useMemo(() => (live && moving ? pieceBoxes(live) : []), [live, moving]);

  // Not during a drag: the view must not move under the pointer.
  const bounds = useMemo(() => boundsOf(placeLines(flat.cut, fold)), [flat, fold]);
  const size = Math.max(bounds.w, bounds.h);
  const pad = size * 0.04;
  // Zoom and pan of the flat sheet: the buttons zoom, a drag moves the sheet. The mouse wheel is left to the page, which scrolls. `view` is null while the whole sheet is shown.
  const base = { x: bounds.x - pad, y: bounds.y - pad, w: bounds.w + 2 * pad, h: bounds.h + 2 * pad };
  const [zoomed, setZoomed] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const baseRef = useRef(base);
  useEffect(() => {
    baseRef.current = base;
  });
  // Of the file: moving a piece is not a different sheet.
  const boundsKey = useMemo(() => Object.values(boundsOf(flat.cut)).map((v) => v.toFixed(2)).join("|"), [flat]);
  const [seenBounds, setSeenBounds] = useState(boundsKey);
  if (seenBounds !== boundsKey) {
    setSeenBounds(boundsKey);
    setZoomed(null); // a different sheet: show all of it again
  }
  const zoomBy = (factor: number) =>
    setZoomed((cur) => {
      const b = baseRef.current;
      const v = cur ?? b;
      const w = Math.min(b.w * 1.5, Math.max(b.w / 30, v.w / factor));
      const k = w / v.w;
      const h = v.h * k;
      const px = v.x + v.w / 2;
      const py = v.y + v.h / 2;
      return { x: px - (px - v.x) * k, y: py - (py - v.y) * k, w, h };
    });
  const dragged = useRef(false);
  /** Open the tab of the part a panel belongs to, with the fold of that panel chosen in its list. */
  const openPartOf = (id: string) => {
    if (!fold) return;
    const swings = fold.hinges.find((h) => h.childId === id);
    setSel(swings ? { kind: "hinge", id: swings.id } : null);
    setTab(pieceMap(fold).get(id) ?? 0);
  };
  // A click on a panel opens its settings, a double click its part in the list below.
  const clickTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(clickTimer.current), []);
  const clickPanel = (id: string, times: number) => {
    if (!fold) return;
    if (times < 2) {
      clickTimer.current = window.setTimeout(() => setSel({ kind: "panel", id }), DOUBLE_CLICK_MS);
      return;
    }
    openPartOf(id);
  };
  const startPan = (e: React.PointerEvent<SVGSVGElement>) => {
    window.clearTimeout(clickTimer.current); // the second press of a double click, or the start of something else
    if (e.button > 2) return; // left, middle or right button
    const svg = sheetSvg.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return;
    dragged.current = false;
    const from = { x: e.clientX, y: e.clientY };
    const origin = zoomed ?? base;
    const unit = 1 / ctm.a; // sheet millimetres per screen pixel
    if (moving && e.button === 0) {
      const at = toSheet(e);
      const piece = at ? pieceUnder(at) : null;
      setHeld(piece);
      if (piece !== null) return startMove(piece, from, unit);
    }
    const move = (m: PointerEvent) => {
      const dx = m.clientX - from.x;
      const dy = m.clientY - from.y;
      if (!dragged.current && Math.hypot(dx, dy) < 5) return;
      dragged.current = true;
      setZoomed({ ...origin, x: origin.x - dx * unit, y: origin.y - dy * unit });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  /** A point of the screen on the sheet, mm. */
  const toSheet = (e: { clientX: number; clientY: number }): [number, number] | null => {
    const svg = sheetSvg.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const r = pt.matrixTransform(ctm.inverse());
    return [r.x, r.y];
  };
  /** Move tool: the piece at a point of the sheet. Between its panels it counts too, unless two pieces lie into each other there. */
  const pieceUnder = (at: [number, number]): number | null => {
    if (!fold) return null;
    const panel = panelAt(fold, at);
    if (panel) return pieceMap(fold).get(panel) ?? null;
    const around = pieceBoxes(fold).flatMap((b, i) => (at[0] >= b.x0 && at[0] <= b.x1 && at[1] >= b.y0 && at[1] <= b.y1 ? [i] : []));
    return around.length === 1 ? around[0]! : null;
  };
  /** A piece was moved: in 3D too the parts now start where they lie on the sheet. */
  const keepMove = (next: FoldSetup) => {
    const at = startOnSheet(next);
    if (at !== next) notify.info("In 3D the parts now start where they lie on the sheet, not at the start set in Piece placement.", { id: "start-on-sheet" });
    onChange(at);
  };
  /** Move tool: the piece follows the pointer until it is let go. */
  const startMove = (piece: number, from: PieceMove, unit: number) => {
    if (!fold) return;
    const still = pieceBoxes(fold);
    let now: DragStep = { by: { x: 0, y: 0 }, inLine: [] };
    const move = (m: PointerEvent) => {
      const by = { x: (m.clientX - from.x) * unit, y: (m.clientY - from.y) * unit };
      if (!dragged.current && Math.hypot(by.x, by.y) < 3 * unit) return;
      dragged.current = true;
      now = dragStep(still, piece, by, SNAP_PX * unit, room);
      setDrag({ piece, ...now });
    };
    const end = (keep: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", onKey, true);
      setDrag(null);
      const next = keep ? movePiece(fold, piece, now.by) : fold;
      if (next === fold) return;
      // Put down outside of what the drawing shows: show the whole sheet again, unless the person zoomed in.
      const [v, b] = [zoomed ?? base, boundsOf(placeLines(flat.cut, next))];
      // The drawing is as wide or as tall as its frame, and shows more than `v` the other way.
      const [w, h] = [Math.max(v.w, (sheetSvg.current?.clientWidth ?? 0) * unit), Math.max(v.h, (sheetSvg.current?.clientHeight ?? 0) * unit)];
      const seen = Math.abs(b.x + b.w / 2 - v.x - v.w / 2) + b.w / 2 <= w / 2 && Math.abs(b.y + b.h / 2 - v.y - v.h / 2) + b.h / 2 <= h / 2;
      if (v.w >= base.w * 0.99 && !seen) setZoomed(roomAround(b));
      keepMove(next);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    // Esc puts the piece back, the tool stays on.
    const onKey = (k: KeyboardEvent) => {
      if (k.key !== "Escape") return;
      k.preventDefault();
      k.stopPropagation();
      end(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onKey, true);
  };
  // Move tool: the arrow keys move the piece that was dragged or clicked last. (After the keys of a field or a slider.)
  const nudge = useEffectEvent((e: KeyboardEvent) => {
    const [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [0, 0];
    if (!fold || held === null || drag || (!x && !y) || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || isTyping(e.target) || (e.target instanceof HTMLElement && e.target.closest("input, [role='slider'], [role='tablist'], [role='separator'], [role='menu'], dialog"))) return;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const next = movePiece(fold, held, dragStep(pieceBoxes(fold), held, { x: x! * step, y: y! * step }, 0, room).by);
    if (next !== fold) keepMove(next);
  });
  useEffect(() => {
    if (!moving) return;
    const onKey = (e: KeyboardEvent) => nudge(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moving]);
  const depth = useMemo(() => (fold ? depthOf(fold) : new Map<string, number>()), [fold]);
  const label = (id: string) => fold?.panels.find((p) => p.id === id)?.label ?? id;

  const play = () => {
    if (anim.current) cancelAnimationFrame(anim.current);
    let start: number | null = null;
    // While only the lines being sorted fold, their steps are all there is to show.
    const count = strictHinges ? new Set(queue.map((q) => q.step)).size : !fold ? 1 : oneList ? assemblySteps(fold).length : stepCount(fold);
    const total = Math.max(MIN_PLAY_MS, STEP_MS * count);
    const step = (now: number) => {
      start ??= now;
      const t = Math.min(1, (now - start) / total);
      setProgress(t);
      anim.current = t < 1 ? requestAnimationFrame(step) : null;
    };
    anim.current = requestAnimationFrame(step);
  };

  /** Fold to a named moment of a split box (flat, open, closed), from where it is now. Returns how long that takes, ms. */
  const foldTo = (at: number): number => {
    if (anim.current) cancelAnimationFrame(anim.current);
    let start: number | null = null;
    const from = progress;
    const total = Math.max(500, 4200 * Math.abs(at - from));
    const step = (now: number) => {
      start ??= now;
      const t = Math.min(1, (now - start) / total);
      setProgress(from + (at - from) * (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2));
      anim.current = t < 1 ? requestAnimationFrame(step) : null;
    };
    anim.current = requestAnimationFrame(step);
    return total;
  };

  // Where a piece lies shows only while the sheet is open: the Move tool opens the 3D box, and folds it again when it is put away.
  const wasMoving = useRef(false);
  const foldedAt = useRef(1);
  const openForMove = useEffectEvent((on: boolean) => {
    if (on) {
      foldedAt.current = progress;
      if (progress > 0) foldTo(0);
      else lookFromBelow(true);
    } else if (flatNow && foldedAt.current > 0) foldTo(foldedAt.current);
    else if (boards) lookBack();
  });
  useEffect(() => {
    if (wasMoving.current === moving) return;
    wasMoving.current = moving;
    openForMove(moving);
  }, [moving]);

  if (!fold) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed p-6">
        <p className="text-sm">
          This template is <strong>flat only</strong>: clients can resize it, add artwork and export it, but there is no 3D view.{" "}
          <InfoTip label="3D view">To give it a 3D view, we find the panels between your cut and fold lines, then you check how each fold goes.</InfoTip>
        </p>
        <Button type="button" variant="dark" onClick={() => detect()}><Wand2 className="size-4" aria-hidden /> Detect panels and folds</Button>
      </div>
    );
  }

  /** The setup as the drawing shows it: with the piece that is being dragged at the pointer. */
  const sheet = live ?? fold;
  /** Move tool: the piece with the frame and the distance around it. */
  const shownPiece = !moving ? null : drag ? drag.piece : ((hoverId ? pieceMap(fold).get(hoverId) : undefined) ?? held);
  const pieceCount = (fold.parts?.length ?? 0) + 1;
  // The tabs under the pictures: one per piece, "Piece placement" and "Piece links" when there is more than one piece (the parts of a split template have no need for them), then "Material & Paper", always.
  type TabKind = { k: "piece"; i: number } | { k: "placement" } | { k: "links" } | { k: "material" };
  const tabKinds: TabKind[] = [...Array.from({ length: pieceCount }, (_, i): TabKind => ({ k: "piece", i })), ...(boards || pieceCount < 2 ? [] : [{ k: "placement" } as TabKind, { k: "links" } as TabKind]), { k: "material" }];
  const tabNow = Math.min(tab, tabKinds.length - 1);
  const curTab = tabKinds[tabNow]!;
  if (pick?.at === "tab" && curTab.k !== "placement") setPick(null);
  /** The part a move is about. (In an ordinary template only a part with an exact place has a move of its own.) */
  const movedPart = (id: string) => fold.parts?.find((p) => moveKey(p.rootId) === id && (boards !== null || goes(p)));
  const hingeName = (id: string) => {
    const h = fold.hinges.find((x) => x.id === id);
    const part = h ? undefined : movedPart(id);
    return h ? label(h.childId) : part ? pieceNameOf(fold, part.rootId) : id;
  };
  const liveQueue = queue.filter((it) => fold.hinges.some((h) => h.id === it.id) || movedPart(it.id) !== undefined);
  const stepsShown = Math.max(quickCount, quickStep, ...liveQueue.map((it) => it.step));
  // A click on a line adds it to the chosen step, also when it is in another step already: its panel then folds in both (with the
  // same angle and direction, see addToStep). A click on a line that is in the chosen step takes it out of that step, or leaves it with `addOnly`.
  const toggleQueued = (id: string, addOnly = false) => {
    const part = movedPart(id);
    if (part) {
      // A part goes to its place once: a click with another step open brings that moment there.
      const has = queue.find((x) => x.id === id);
      const next = !has ? [...queue, { key: `${id}#1`, id, step: quickStep }] : has.step !== quickStep ? (moveChip(queue, has.key, quickStep) ?? queue) : addOnly ? queue : removeChip(queue, has.key);
      if (editHinge) setEditHinge({ id, chip: next.some((x) => x.id === id) ? `${id}#1` : null });
      setTab(rootsOf(fold).indexOf(part.rootId));
      setQueue(next);
      return;
    }
    const h = fold.hinges.find((x) => x.id === id);
    if (!h) return;
    const its = boards ? fold.parts?.[(pieceMap(fold).get(h.childId) ?? 0) - 1] : undefined;
    if (its && isHidden(its) && !queue.some((x) => x.id === moveKey(its.rootId))) {
      notify.info(`${pieceNameOf(fold, its.rootId)} is not in the 3D box. Click its base to bring it in.`, { id: "not-in-box" });
      return;
    }
    const here = queue.find((x) => x.id === id && x.step === quickStep);
    const next = !here ? addToStep(queue, id, quickStep, h.angleDeg) : addOnly ? queue : removeChip(queue, here.key);
    setPicked(id);
    setSel(null); // the row chosen in the table gives way to the line clicked now
    // the side panel follows the panel clicked, wherever it is clicked
    if (editHinge) setEditHinge({ id, chip: next.find((x) => x.id === id && x.step === quickStep)?.key ?? null });
    const piece = pieceMap(fold).get(h.childId);
    if (piece !== undefined) setTab(piece); // show the table of the piece this line belongs to
    setQueue(next);
  };
  // Double click on a panel in the 3D view: its name floats up from it like a balloon and fades out, the panel blinks on the sheet for a few
  // seconds, and its part is opened below, as with a double click on the sheet. (In Quick sort the click itself has opened it already.)
  const onPanel3dDouble = (id: string) => {
    const p = fold?.panels.find((x) => x.id === id);
    if (!p) return;
    view.current?.popLabel(id, p.label || p.id);
    setFlashId(id);
    if (!quick && tool !== "merge" && tool !== "split") openPartOf(id);
    // A zoomed sheet may have the panel out of view: move it to the middle.
    if (zoomed) {
      const [cx, cy] = centroid(p.polygon);
      if (cx < zoomed.x || cx > zoomed.x + zoomed.w || cy < zoomed.y || cy > zoomed.y + zoomed.h) setZoomed({ ...zoomed, x: cx - zoomed.w / 2, y: cy - zoomed.h / 2 });
    }
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlashId(null), FLASH_MS);
  };
  // Quick sort: a click on a panel in the 3D view adds its fold line to the open step. It only adds: a line that is already in that
  // step stays there (a click while turning the box must not undo the sorting). The flat sheet and the chips remove.
  const onPanel3dClick = (id: string) => {
    if (picking) return putOn(id);
    if (!quick || quickClosing) return;
    queuePanel(id, true);
  };
  /** Quick sort: add the fold line of a panel to the open step. The base of a part adds the moment that part goes to its place. */
  const queuePanel = (id: string, addOnly = false) => {
    const h = fold.hinges.find((x) => x.childId === id);
    if (h) toggleQueued(h.id, addOnly);
    else if (oneList && id === fold.rootId) notify.info(`${pieceNameOf(fold, id)} lies still. The other parts go to it.`, { id: "lies-still" });
    else if (movedPart(moveKey(id))) toggleQueued(moveKey(id), addOnly);
    else if (rootsOf(fold).includes(id) && id !== fold.rootId) notify.info(`${pieceNameOf(fold, id)} goes to its place when everything is folded. Give it a step on the Piece placement tab to put it here.`, { id: "no-step" });
  };
  /** The part whose place is being changed goes to this panel. */
  const putOn = (id: string) => {
    const box = pick?.rootId === fold.rootId ? letMove(fold)?.setup : fold;
    const part = box?.parts?.find((p) => p.rootId === pick?.rootId);
    if (!box || !part) return;
    const to = pieceMap(box).get(id) ?? 0;
    const target = rootsOf(box)[to]!;
    const [name, onto] = [pieceNameOf(box, part.rootId), pieceNameOf(box, target)];
    const why = target === part.rootId ? `This panel belongs to ${name} itself. Click a panel of another part.` : to > 0 && isHidden(box.parts![to - 1]!) ? `${onto} is not in the 3D box.` : partsOn(box, part.rootId).has(target) ? `${onto} goes to ${name} itself. Click a panel of another part.` : null;
    if (why) return void notify.error(why, { id: "no-place" });
    setPick(null);
    takePlaced(setTarget(goes(part) ? box : boards ? setLevel(box, part.rootId, "floor") : takePlace(box, part.rootId, fits.find((f) => f.rootId === part.rootId)?.auto), part.rootId, id));
  };
  // The part(s) being sorted: the pieces the clicked lines belong to; before any click, the piece of the open tab. Only for a sheet with several pieces.
  const sortingParts = (() => {
    if (pieceCount < 2 || oneList) return undefined; // everything is in one list of steps
    const map = pieceMap(fold);
    const used = [...new Set(liveQueue.map((it) => map.get(fold.hinges.find((h) => h.id === it.id)?.childId ?? "") ?? 0))].sort((a, b) => a - b);
    const shown = used.length ? used : [curTab.k === "piece" ? curTab.i : 0];
    return shown.map((i) => pieceNameOf(fold, rootsOf(fold)[i] ?? fold.rootId));
  })();
  // Hand edits of the panels (merge, split).
  const applyEdit = (r: PanelEdit, done: string) => {
    if (!r.setup) {
      notify.error(r.error ?? "That edit could not be done.");
      return false;
    }
    onChange(r.setup);
    setSel(null);
    setMergeHover(null);
    setFillHover(null);
    setCutFrom(null);
    setCutTo(null);
    notify.success(done);
    return true;
  };
  const pickTool = (t: "merge" | "split" | "fill" | "move") => {
    setFillHover(null);
    setTool((cur) => (cur === t ? null : t));
    setPick(null);
    setCutFrom(null);
    setCutTo(null);
    setMergeHover(null);
    if (quick) closeQuick();
  };
  /** Move tool on or off. While it is on there is some room around the sheet, and the view stays where it is. */
  const toggleMove = () => {
    if (!moving) {
      setSel(null);
      setZoomed((cur) => cur ?? roomAround(bounds));
    } else setZoomed(null);
    pickTool("move");
  };
  const onSheetClick = (e: React.MouseEvent) => {
    if (tool === "fill") {
      const at = toSheet(e);
      if (at) applyEdit(fillEmptyPanel(fold, lines.crease, at), "Panel made from the empty place. Set its fold angle in the list below.");
      return;
    }
    if (tool !== "split") return setSel(null);
    const at = toSheet(e);
    if (!at) return;
    if (!cutFrom) {
      if (!panelAt(fold, at)) return notify.error("Start the cut inside a panel.");
      setCutFrom(at);
      return;
    }
    const id = panelAt(fold, cutFrom);
    if (id) applyEdit(splitPanel(fold, id, cutFrom, at), "Panel split in two. Set its fold angle in the list below.");
  };
  const chord = tool === "split" && cutFrom && cutTo ? cutPreview(fold, cutFrom, cutTo) : null;
  const mergePair = tool === "merge" && mergeHover ? fold.hinges.find((h) => h.id === mergeHover) ?? null : null;
  const stopQuick = () => { setQuick(false); setSortHover(null); setPicked(null); setEditHinge(null); setQueue([]); setQuickStep(1); setQuickCount(1); setPreviewSort(true); setStrictSort(true); };
  // "Sort again": Quick sort opens with this piece's lines already grouped in the steps they have now, and an empty step after them.
  const sortAgain = () => {
    if (oneList) {
      const now = assemblyQueue(fold);
      const last = now.at(-1)?.step ?? 0;
      setQueue(now);
      setQuickCount(last + 1);
      setQuickStep(last + 1);
      setQuickClosing(false);
      setQuick(true);
      setSel(null);
      return;
    }
    const piece = curTab.k === "piece" ? curTab.i : 0;
    const orders = stepsOf(fold, piece);
    // A line that folds in several steps gets a chip in each, with its angle there.
    setQueue(sortedFolds(fold, piece).map((f) => ({ key: `${f.id}#${f.at + 1}`, id: f.id, step: orders.indexOf(f.order) + 1, ...(f.of > 1 ? { angleDeg: f.angleDeg } : {}) })));
    setQuickCount(orders.length + 1);
    setQuickStep(orders.length + 1);
    setQuickClosing(false);
    setQuick(true);
    setSel(null);
  };
  // Closing slides the bar down first and only then lets go of the sort, so it does not empty out while it leaves.
  const closeQuick = () => {
    if (quickClosing) return;
    setQuickClosing(true);
    window.setTimeout(() => {
      stopQuick();
      setQuickClosing(false);
    }, QUICK_SLIDE_MS);
  };
  // Put a chip in another step (dragged into it, or moved with the keys), before another chip of it or last. Within a step the place only
  // changes how it is listed: its lines fold together. A line folds once in a step, so a step that has it already does not take it again.
  const moveQueued = (key: string, step: number, beforeKey: string | null = null) => {
    const next = moveChip(queue, key, step, beforeKey);
    if (next) setQueue(next);
    else notify.error(`${hingeName(queue.find((x) => x.key === key)?.id ?? "")} is already in step ${step}.`);
  };
  // Drop a step and its lines; later steps move up one. The open step follows, and never goes below 1.
  const removeQueuedStep = (n: number) => {
    setQueue((q) => dropStep(q, n));
    setQuickStep((cur) => (cur >= n ? Math.max(1, cur - 1) : cur));
    setQuickCount(Math.max(1, stepsShown - 1));
  };
  // A new empty step right after the open one (the later steps move on by one); it becomes the open step.
  const addQueuedStep = () => {
    setQueue((q) => openStepAfter(q, quickStep));
    setQuickCount(stepsShown + 1);
    setQuickStep(quickStep + 1);
  };
  // A step changes places with the one before or after it. The open step stays the same step, wherever it goes.
  const moveQueuedStep = (n: number, by: -1 | 1) => {
    const to = n + by;
    if (to < 1 || to > stepsShown) return;
    setQueue((q) => swapSteps(q, n, to));
    setQuickCount(stepsShown); // an empty step that is now the last one must not fall off
    setQuickStep((cur) => (cur === n ? to : cur === to ? n : cur));
  };
  const steps = oneList ? assemblySteps(fold) : stepsOf(fold);
  const setHinge = (key: string, patch: { angleDeg?: number; order?: number }) => onChange(updateHinge(fold, key, patch));
  const roots = rootsOf(fold);
  const parts = fold.parts ?? [];
  /** "Main body" or "Part 2" for the piece whose base panel is `rootId`. */
  const pieceName = (rootId: string) => pieceNameOf(fold, rootId);
  const partOf = boards ? pieceMap(fold) : null;
  /** The part a panel belongs to, as the chips of Quick sort show it. */
  const partLook = (panelId: string) => (partOf ? { name: pieceNameOf(fold, rootsOf(fold)[partOf.get(panelId) ?? 0]!), color: PART_COLORS[(partOf.get(panelId) ?? 0) % PART_COLORS.length]! } : undefined);
  /** The part that lies still can be moved when another part goes to it. */
  const movedBy = boards ? stillShift(fold) : null;
  const stillMoves = movedBy !== null;
  const notInBox = (piece: number) => boards !== null && piece > 0 && isHidden(parts[piece - 1]!);
  /** The part whose place is open. The one that lies still is shown as if it moves (`freed`), and does so from the first change on. */
  const placing = editHinge ? (roots.find((r) => moveKey(r) === editHinge.id) ?? null) : null;
  const freed = boards && placing === fold.rootId ? letMove(fold) : null;
  const placed = freed?.setup ?? (placing && movedPart(moveKey(placing)) ? fold : null);
  const takePlaced = (next: FoldSetup) => {
    if (next === placed) return;
    onChange(next);
    if (!freed || !placing) return;
    setTab(rootsOf(next).indexOf(placing));
    // In Quick sort its chip takes the place of the one of the part that lies still now.
    setQueue((q) => q.map((x) => (x.id === moveKey(freed.to) ? { ...x, id: moveKey(placing), key: `${moveKey(placing)}#1` } : x)));
  };
  /** The step a part goes to its place in: the one of its chip while Quick sort is open. */
  const placeChip = (rootId: string) => (quick ? queue.find((x) => x.id === moveKey(rootId)) : undefined);
  const placeStep = (rootId: string) => placeChip(rootId)?.step ?? seatOf(fold, parts.find((p) => p.rootId === rootId)!).step;
  const setPlaceStep = (rootId: string, n: number) => {
    const chip = placeChip(rootId);
    if (chip) moveQueued(chip.key, n);
    else onChange(setSeatStep(fold, rootId, n));
  };
  /** Open the settings of where a part goes. */
  const openPlace = (rootId: string) => {
    setSel(null);
    setEditHinge({ id: moveKey(rootId), chip: null });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* The less used tools sit in one menu (this icon), so the bar stays clean. */}
          <DropdownMenu>
            <DropdownMenuTrigger openOnHover delay={80} closeDelay={200} render={<Button type="button" variant="dark" size="sm" aria-label="Panel and fold tools" title="Panel and fold tools" />}>
              <Menu className="size-4" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-60">
              {boards ? null : <><DropdownMenuItem disabled={stale} onClick={() => pickTool("merge")}><Merge aria-hidden /> Merge panels{tool === "merge" ? <Check className="ml-auto" aria-label="On" /> : null}</DropdownMenuItem>
              <DropdownMenuItem disabled={stale} onClick={() => pickTool("split")}><Scissors aria-hidden /> Split panel{tool === "split" ? <Check className="ml-auto" aria-label="On" /> : null}</DropdownMenuItem>
              <DropdownMenuItem disabled={stale} onClick={() => pickTool("fill")}><SquarePlus aria-hidden /> Fill empty panel{tool === "fill" ? <Check className="ml-auto" aria-label="On" /> : null}</DropdownMenuItem>
              <DropdownMenuSeparator /></>}
              <DropdownMenuItem disabled={history.past.length === 0} aria-keyshortcuts="Control+Z Meta+Z" onClick={undoEdit}><Undo2 aria-hidden /> Undo<DropdownMenuShortcut>Ctrl Z</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem disabled={history.future.length === 0} aria-keyshortcuts="Control+Y Control+Shift+Z Meta+Shift+Z" onClick={redoEdit}><Redo2 aria-hidden /> Redo<DropdownMenuShortcut>Ctrl Y</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuSeparator />
              {boards ? <DropdownMenuItem disabled={fold === boards.automatic} onClick={() => void backToAutomatic()}><Wand2 aria-hidden /> Use automatic</DropdownMenuItem> : <DropdownMenuItem onClick={() => void detectAgain()}><Wand2 aria-hidden /> Detect again</DropdownMenuItem>}
              {fold && !stale && !boards ? <DropdownMenuItem onClick={() => setSeamsOpen(true)}><Scissors aria-hidden /> Set the slits{rings.length > 0 ? <span className="ml-auto rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold text-primary-foreground" title="Circles of panels">{rings.length}</span> : null}</DropdownMenuItem> : null}
              {onEditLines ? <DropdownMenuItem onClick={onEditLines}><Pencil aria-hidden /> Edit fold lines</DropdownMenuItem> : null}
            </DropdownMenuContent>
          </DropdownMenu>
          {/* What the tool waits for, beside the menu, and a link to stop it: no need to know the Esc key (it still works). */}
          {tool ? (
            <p role="status" className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm" title={tool === "move" ? "Move parts: drag a part of the dieline to its place on the sheet. After saving it lies there everywhere, also for clients; the box itself stays the same. The arrow keys move the part you clicked by 1 mm, with Shift by 10 mm. Undo takes a move back, Esc stops." : undefined}>
              <span>
                {tool === "move"
                  ? "Move parts: drag a part of the dieline to its place on the sheet. The arrow keys move the part you clicked by 1 mm, with Shift by 10 mm."
                  : tool === "merge"
                    ? "Merge: click the fold line (the numbered dot) between two panels to join them into one."
                    : tool === "fill"
                      ? "Fill empty panel: click the empty place between panels that should be a panel. It joins the fold lines next to it."
                      : cutFrom
                      ? "Split: now click a second point. The cut runs through both points, from one edge of the panel to the other (nearly straight cuts snap to horizontal or vertical)."
                      : "Split: click a point inside the panel you want to cut."}
              </span>
              {cutFrom ? <button type="button" className={hintLink} onClick={() => { setCutFrom(null); setCutTo(null); }}>Start again</button> : null}
              <button type="button" className={hintLink} onClick={() => (tool === "move" ? toggleMove() : pickTool(tool))}>{tool === "move" ? "Done" : "Cancel"}</button>
            </p>
          ) : null}
          {pick ? (
            <p ref={pickHint} role="status" className="flex min-w-0 scroll-mt-20 flex-wrap items-baseline gap-x-2 text-sm">
              <span>Click the panel {pieceNameOf(fold, pick.rootId)} goes to, on the drawing or on the 3D box.</span>
              <button type="button" className={hintLink} onClick={() => setPick(null)}>Cancel</button>
            </p>
          ) : null}
          {boards ? <p className="text-sm text-muted-foreground">{fold === boards.automatic ? "Worked out automatically. Any change here makes it your own setup." : "Set up by hand. “Use automatic” in the menu goes back."}</p> : null}
          {onWindows ? (
            <Button type="button" variant="dark" size="sm" className="ml-auto" disabled={!geo.geo} title={geo.geo ? "Cut window holes that new projects start with" : "Set up the 3D fold first"} onClick={() => setWindowsOpen(true)}>
              <AppWindow className="size-4" aria-hidden /> Window holes{windows.length > 0 ? <span className="ml-0.5 rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold text-primary-foreground">{windows.length}</span> : null}
            </Button>
          ) : null}
        </div>
      </div>

      {windowResult && windowResult.problems.length > 0 ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {windowResult.problems.length === 1 ? "A window hole does not fit" : `${windowResult.problems.length} window holes do not fit`} the dieline: {windowResult.problems[0]!.message} Open Window holes and move or delete {windowResult.problems.length === 1 ? "it" : "them"}; saving is blocked until then.
        </p>
      ) : null}
      {stale ? <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">The lines changed after the fold was set up. Detect the panels again before saving.</p> : null}
      {problems.length ? <ul role="alert" className="list-disc rounded-lg border border-destructive/30 bg-destructive/10 py-2 pl-7 pr-3 text-sm text-destructive">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      {seamsOpen && fold ? (
        <FoldSeamsDialog
          lines={unmovePieces(fold).hinges.map((h) => ({ line: h.line, a: h.childId, b: h.parentId }))}
          rings={rings}
          slits={slits}
          panels={unmovePieces(fold).panels.map((p) => ({ id: p.id, label: p.label || p.id, polygon: p.polygon }))}
          cut={flat.cut.map((p) => ({ pts: [...p.pts], closed: p.closed }))}
          label={label}
          onClose={() => setSeamsOpen(false)}
          onApply={(seams) => detect(seams)}
        />
      ) : null}
      {warnings.length ? (
        <details className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium">{warnings.length} note{warnings.length === 1 ? "" : "s"} from the detection</summary>
          <ul className="mt-2 list-disc pl-5 text-muted-foreground">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </details>
      ) : null}

      <section aria-label="Dieline and 3D view" className="flex flex-col gap-1">
      <div ref={splitBox} style={{ "--split": `${splitPct}%`, "--section-h": `${sectionH}px` } as React.CSSProperties} className="flex flex-col gap-4 xl:flex-row xl:gap-0">
        {/* flat sheet with panels and fold lines */}
        <div className="flex min-w-0 flex-col gap-2 xl:flex-none xl:basis-(--split) xl:pr-2">
          <div className="relative rounded-xl border bg-white p-2">
            <div role="group" aria-label="Size of the panel names" className="absolute top-2 left-2 z-10 flex overflow-hidden rounded-md border bg-background/90 text-[11px] leading-none shadow-xs">
              {([["sm", "Sm", "Small panel names"], ["mid", "Mid", "Medium panel names"]] as const).map(([v, text, tip]) => (
                <button key={v} type="button" aria-pressed={labelSize === v} title={tip} onClick={() => setLabelSize(v)} className={`px-2 py-1 font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${labelSize === v ? "bg-black text-white" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>{text}</button>
              ))}
            </div>
            <div className="absolute bottom-2 left-2 z-10 flex flex-wrap items-center gap-1.5">
            <div role="group" aria-label="Zoom the sheet" className="flex items-center overflow-hidden rounded-md border bg-background/90 text-xs leading-none shadow-xs">
              <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => zoomBy(1 / 1.4)} className="px-2 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">−</button>
              <span className="min-w-10 border-x px-1.5 py-1.5 text-center tabular-nums text-muted-foreground" aria-live="polite">{Math.round((base.w / (zoomed ?? base).w) * 100)}%</span>
              <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(1.4)} className="px-2 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">+</button>
              <button type="button" aria-label="Fit the whole sheet" title="Fit the whole sheet" disabled={zoomed === null} onClick={() => setZoomed(null)} className="border-l px-2 py-1.5 font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-40">Fit</button>
            </div>
            {movable ? (
              <div role="group" aria-label="Place the parts on the sheet" className="flex items-center overflow-hidden rounded-md border bg-background/90 text-xs leading-none shadow-xs">
                <button type="button" aria-pressed={moving} title="Drag a part of the dieline to another place on the sheet" onClick={toggleMove} className={`flex items-center gap-1 px-2 py-1.5 font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${moving ? "bg-black text-white" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}><Move className="size-3" aria-hidden /> Move</button>
              </div>
            ) : null}
            </div>
            <HelpTip label="About the colours and numbers">
              {boards ? "Each part of the box has its own colour. " : "Colours show how deep a panel is from the base. "}{oneList ? <>The <span className="text-blue-600">blue</span> number on the base of a part is the step it goes to its place in. </> : null}Numbers on the fold lines are the fold steps; a line with several numbers folds in each of those steps. <span className="text-teal-700 dark:text-teal-300">Green</span> folds inward, <span className="text-orange-600">orange</span> outward. Double click a panel to see its part and its fold in the list below.
            </HelpTip>
            <svg ref={sheetSvg} viewBox={`${(zoomed ?? base).x} ${(zoomed ?? base).y} ${(zoomed ?? base).w} ${(zoomed ?? base).h}`} style={{ touchAction: "none" }} className={`h-(--section-h) w-full select-none ${tool === "split" || tool === "fill" ? "cursor-crosshair" : drag ? "cursor-move" : "cursor-grab active:cursor-grabbing"}`} role="img" aria-label="Flat sheet: panels in colour, fold lines numbered by fold step. Drag with any mouse button to move." onPointerDown={startPan} onContextMenu={(e) => e.preventDefault()} onClickCapture={(e) => { if (dragged.current) { e.stopPropagation(); dragged.current = false; } }} onClick={onSheetClick} onPointerMove={tool === "split" && cutFrom ? (e) => setCutTo(toSheet(e)) : tool === "fill" ? (e) => { const at = toSheet(e); setFillHover(at ? emptyAreaAt(fold, at).area ?? null : null); } : undefined} onPointerLeave={tool === "fill" ? () => setFillHover(null) : undefined}>
              {sheet.panels.map((p) => {
                const d = depth.get(p.id) ?? 0;
                const on = sel?.kind === "panel" && sel.id === p.id;
                const hot = (blinkMode && hoverId === p.id && !on) || (hover3d === p.id && !on);
                const litSort = sortPanel === p.id;
                const flash = flashId === p.id;
                const chosen = selHinge?.childId === p.id;
                const litMerge = mergePair?.parentId === p.id || mergePair?.childId === p.id;
                const lit3d = (hover3d === p.id || litSort || litMerge || flash) && !on;
                const [cx, cy] = centroid(p.polygon);
                // Names are 1.5x the old size (half of the earlier 3x, which was too big), never wider than their panel: a narrow panel turns its name or shrinks it.
                const xs = p.polygon.filter((_, i) => i % 2 === 0);
                const ys = p.polygon.filter((_, i) => i % 2 === 1);
                const pw = Math.max(...xs) - Math.min(...xs);
                const ph = Math.max(...ys) - Math.min(...ys);
                const nameLen = Math.max(1, p.label.length) * 0.56;
                const fsMax = (size / 40) * 1.5;
                const flatFs = Math.min(fsMax, (pw * 0.92) / nameLen, ph * 0.5);
                const turnedFs = Math.min(fsMax, (ph * 0.92) / nameLen, pw * 0.8);
                const turn = turnedFs > flatFs * 1.15;
                const nameFs = (turn ? turnedFs : flatFs) * (labelSize === "sm" ? 0.6 : 1);
                // The boards of a split template take less of the drawing than one sheet does, so the small print is larger there.
                const noteFs = boards ? Math.min(size / 60, nameFs * 0.62) : Math.min(size / 55, nameFs * 0.45);
                return (
                  <g key={p.id}>
                    <path
                      d={pathData(p.polygon, true)}
                      fill={flash ? "#fbbf24" : chosen ? "#60a5fa" : partOf ? PART_COLORS[(partOf.get(p.id) ?? 0) % PART_COLORS.length] : DEPTH_COLORS[d % DEPTH_COLORS.length]}
                      fillOpacity={on || lit3d || chosen ? 0.95 : notInBox(partOf?.get(p.id) ?? 0) ? 0.2 : 0.6}
                      stroke={on || hot || flash || chosen ? "#2563eb" : "#ffffff"}
                      strokeWidth={size / (on || lit3d || chosen ? 120 : hot ? 220 : 400)}
                      className={flash ? "cursor-pointer panel-flash" : hover3d === p.id || litSort || chosen ? "cursor-pointer animate-pulse motion-reduce:animate-none" : moving ? "cursor-move" : "cursor-pointer"}
                      onPointerEnter={() => setHoverId(p.id)}
                      onPointerLeave={() => setHoverId((cur) => (cur === p.id ? null : cur))}
                      onClick={(e) => {
                        if (tool === "split" || tool === "fill") return; // the click goes on to the sheet: it is a point of the cut, or of the empty place
                        e.stopPropagation();
                        if (tool) return;
                        if (picking) putOn(p.id);
                        else if (quick) queuePanel(p.id);
                        else clickPanel(p.id, e.detail);
                      }}
                    />
                    <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle" fontSize={nameFs} fill="#18181b" pointerEvents="none" {...(turn ? { transform: `rotate(-90 ${cx} ${cy})` } : {})}>{p.label}</text>
                    {roots.includes(p.id) ? <text x={cx} y={cy + nameFs * (turn ? 0 : 0.95)} {...(turn ? { dx: nameFs * 0.95 } : {})} textAnchor="middle" dominantBaseline="middle" fontSize={noteFs} fill="#2563eb" fontWeight="600" pointerEvents="none">{boards && p.id === fold.rootId ? "BASE (lies still)" : notInBox(partOf?.get(p.id) ?? 0) ? "not in the 3D box" : parts.length ? `BASE of ${pieceName(p.id).toLowerCase()}` : "BASE (stays flat)"}</text> : null}
                    {fold.frontId === p.id ? <text x={cx} y={cy + nameFs * (turn ? 0 : roots.includes(p.id) ? 1.5 : 0.95)} {...(turn ? { dx: nameFs * (roots.includes(p.id) ? 1.5 : 0.95) } : {})} textAnchor="middle" dominantBaseline="middle" fontSize={noteFs} fill="#2563eb" fontWeight="600" pointerEvents="none">FRONT</text> : null}
                  </g>
                );
              })}
              <g fill="none" pointerEvents="none">
                <path d={lines.cut.map((p) => pathData(p.pts, p.closed)).join("")} stroke="#e6007e" strokeWidth={size / 450} />
                <path d={lines.crease.map((p) => pathData(p.pts, p.closed)).join("")} stroke="#00a0e9" strokeWidth={size / 450} strokeDasharray={`${size / 120} ${size / 240}`} />
              </g>
              {sheet.hinges.map((h) => {
                // The step number badge: small, and a little smaller still when the sheet is zoomed in.
                const dot = size / (boards ? 78 : 120) / Math.sqrt(Math.max(1, base.w / (zoomed ?? base).w));
                // The steps this line folds in; more than one makes the badge longer ("1 3").
                const inSteps = quick ? queue.filter((x) => x.id === h.id).map((x) => x.step).sort((a, b) => a - b) : [...(h.earlier ?? []).map((f) => f.order), h.order];
                const queued = quick && inSteps.length > 0;
                const lit = sortHinge?.id === h.id;
                const on = lit || mergePair?.id === h.id || (quick ? queued : sel?.kind === "hinge" && sel.id === h.id);
                const [x1, y1, x2, y2] = h.line;
                const mx = (x1 + x2) / 2;
                const my = (y1 + y2) / 2;
                return (
                  <g key={h.id} className={moving ? "cursor-move" : "cursor-pointer"} onPointerEnter={() => tool === "merge" && setMergeHover(h.id)} onPointerLeave={() => tool === "merge" && setMergeHover((cur) => (cur === h.id ? null : cur))} onClick={(e) => { if (tool === "split") return; e.stopPropagation(); if (moving) return; if (tool === "merge") applyEdit(mergePanels(fold, h.id), "Panels joined."); else if (quick) toggleQueued(h.id); else setSel({ kind: "hinge", id: h.id }); }}>
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={size / 40} />
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={h.angleDeg < 0 ? "#ea580c" : "#0f766e"} strokeWidth={size / (on ? 90 : 170)} strokeLinecap="round" />
                    {(() => {
                      const r = dot * (queued ? 1.25 : 1);
                      const wide = Math.max(0, inSteps.join(" ").length - 2) * dot * 0.6;
                      return <rect x={mx - r - wide / 2} y={my - r} width={2 * r + wide} height={2 * r} rx={r} fill={on ? "#18181b" : quick ? "#71717a" : "#18181b"} />;
                    })()}
                    <text x={mx} y={my + dot * 0.38} textAnchor="middle" fontSize={dot * 1.05} fill="#ffffff" pointerEvents="none">{inSteps.join(" ")}</text>
                  </g>
                );
              })}
              {oneList ? parts.map((part) => {
                // The step a part goes to its place in, on its base.
                const chip = quick ? queue.find((x) => x.id === moveKey(part.rootId)) : undefined;
                const base0 = sheet.panels.find((p) => p.id === part.rootId);
                const step = quick ? chip?.step : goes(part) ? seatOf(fold, part).step : undefined;
                if (!base0 || step === undefined) return null;
                const dot = size / 72 / Math.sqrt(Math.max(1, base.w / (zoomed ?? base).w));
                const { h } = panelSize(base0.polygon);
                const [cx, cy] = centroid(base0.polygon);
                const left = Math.min(...base0.polygon.filter((_, i) => i % 2 === 0));
                const bottom = Math.max(...base0.polygon.filter((_, i) => i % 2 === 1));
                // Above the name of the panel, or under the corner of a panel that is too low for both.
                const [x, y] = h > dot * 9 ? [cx, cy - Math.min(h * 0.25, dot * 4)] : [left + dot * 1.9, bottom + dot * 1.4];
                return (
                  <g key={part.rootId} pointerEvents="none">
                    <rect x={x - dot * 1.9} y={y - dot * 1.15} width={dot * 3.8} height={dot * 2.3} rx={dot * 1.15} fill="#2563eb" />
                    <text x={x} y={y + dot * 0.42} textAnchor="middle" fontSize={dot * 1.25} fontWeight="600" fill="#ffffff">↓ {step}</text>
                  </g>
                );
              }) : null}
              {shownPiece !== null && boxes[shownPiece] ? (
                <g pointerEvents="none">
                  <rect x={boxes[shownPiece]!.x0} y={boxes[shownPiece]!.y0} width={boxes[shownPiece]!.x1 - boxes[shownPiece]!.x0} height={boxes[shownPiece]!.y1 - boxes[shownPiece]!.y0} fill="none" stroke="#2563eb" strokeWidth={size / 300} strokeDasharray={`${size / 80} ${size / 120}`} />
                  {drag?.inLine.map(([x1, y1, x2, y2], i) => <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#f59e0b" strokeWidth={size / 400} />)}
                  {pieceGaps(boxes, shownPiece).map(({ line: [x1, y1, x2, y2], mm }) => {
                    const [text, fs] = [`${Math.round(mm * 10) / 10} mm`, size / 45];
                    const [w, cx, cy] = [text.length * fs * 0.6 + fs, (x1 + x2) / 2, (y1 + y2) / 2];
                    return (
                      <g key={y1 === y2 ? "across" : "down"}>
                        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#2563eb" strokeWidth={size / 260} />
                        <rect x={cx - w / 2} y={cy - fs * 0.85} width={w} height={fs * 1.7} rx={fs * 0.4} fill="#2563eb" />
                        <text x={cx} y={cy + fs * 0.36} textAnchor="middle" fontSize={fs} fontWeight="600" fill="#ffffff">{text}</text>
                      </g>
                    );
                  })}
                </g>
              ) : null}
              {tool === "fill" && fillHover ? <rect x={fillHover.x0} y={fillHover.y0} width={fillHover.x1 - fillHover.x0} height={fillHover.y1 - fillHover.y0} fill="#2563eb" fillOpacity={0.25} stroke="#2563eb" strokeWidth={size / 260} pointerEvents="none" /> : null}
              {cutFrom ? (
                <g pointerEvents="none">
                  {chord ? <line x1={chord.p[0]} y1={chord.p[1]} x2={chord.q[0]} y2={chord.q[1]} stroke="#2563eb" strokeWidth={size / 200} strokeDasharray={`${size / 90} ${size / 180}`} /> : null}
                  <circle cx={cutFrom[0]} cy={cutFrom[1]} r={size / 120} fill="#2563eb" />
                </g>
              ) : null}
            </svg>
          </div>
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 text-sm text-muted-foreground">
              {fold.panels.length} panels, {fold.hinges.length} fold lines, {steps.length} {steps.length === 1 ? "step" : "steps"}{parts.length ? `, ${parts.length + 1} ${boards ? "parts" : "pieces"}` : ""}.
            </p>
            {/* Under the sheet, not on it, so it never covers a panel. The bar it opens comes up from the bottom of the window. */}
            <Button type="button" variant="dark" size="sm" className="shrink-0" aria-pressed={quick} onClick={() => (quick ? closeQuick() : (setTool(null), setCutFrom(null), setQuick(true), setSel(null)))}><ListOrdered className="size-4" aria-hidden /> Quick sort</Button>
          </div>
          {SHOW_GROUND_PICKER ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <label htmlFor="ground-panel" className="font-medium">Bottom (on the ground)</label>
              <InfoTip label="Bottom (on the ground)">The panel chosen here lies flat on the floor with its printed side down, like the bottom of a box. Pick the panel that is the base, and the box stands up on it.</InfoTip>
              <select id="ground-panel" className={`${field} min-w-0 flex-1 basis-40`} value={fold.groundId ?? ""} onChange={(e) => onChange(setGround(fold, e.target.value || null))}>
                <option value="">Automatic</option>
                {fold.panels.map((p) => <option key={p.id} value={p.id}>{p.label || p.id}</option>)}
              </select>
            </div>
          ) : null}
        </div>

        {/* Divider: drag it left or right to give the sheet or the 3D view more room (double click: 50 / 50). Side by side from xl up. */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Drag to resize the sheet and the 3D view (double click to reset)"
          aria-valuemin={25}
          aria-valuemax={75}
          aria-valuenow={Math.round(splitPct)}
          tabIndex={0}
          title="Drag to resize (double click: 50/50)"
          className="group relative z-10 hidden w-0 shrink-0 cursor-col-resize touch-none outline-none xl:block"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            splitDrag.current = e.pointerId;
            e.preventDefault();
          }}
          onPointerMove={(e) => {
            if (splitDrag.current !== e.pointerId) return;
            const r = splitBox.current?.getBoundingClientRect();
            if (r && r.width > 0) setSplitPct(((e.clientX - r.left) / r.width) * 100);
          }}
          onPointerUp={() => (splitDrag.current = null)}
          onPointerCancel={() => (splitDrag.current = null)}
          onDoubleClick={() => setSplitPct(50)}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 2;
            if (e.key === "ArrowLeft") setSplitPct(splitPct - step);
            else if (e.key === "ArrowRight") setSplitPct(splitPct + step);
            else if (e.key === "Home") setSplitPct(50);
            else return;
            e.preventDefault();
          }}
        >
          <span aria-hidden className="absolute inset-y-0 -left-2 w-4" />
          <span aria-hidden className="absolute inset-y-0 left-0 w-px -translate-x-1/2 bg-border transition-shadow duration-150 group-hover:shadow-[0_0_3px_rgba(59,130,246,0.35)] group-focus-visible:shadow-[0_0_3px_rgba(59,130,246,0.35)] group-active:shadow-[0_0_4px_1px_rgba(59,130,246,0.5)]" />
          <span aria-hidden className="absolute top-1/2 left-0 flex h-12 w-3 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-1 rounded-full border bg-background shadow-sm transition-shadow duration-150 group-hover:shadow-[0_0_4px_rgba(59,130,246,0.35)] group-focus-visible:shadow-[0_0_4px_rgba(59,130,246,0.35)] group-active:shadow-[0_0_5px_1px_rgba(59,130,246,0.5)]">
            <span className="size-[3px] rounded-full bg-muted-foreground/70" />
            <span className="size-[3px] rounded-full bg-muted-foreground/70" />
            <span className="size-[3px] rounded-full bg-muted-foreground/70" />
          </span>
        </div>

        {/* 3D preview */}
        <div className="flex min-w-0 flex-col gap-2 xl:min-w-0 xl:flex-1 xl:basis-0 xl:pl-2">
          <div className="relative overflow-hidden rounded-xl border bg-muted/40">
            {geo.geo ? (
              <CartonView ref={view} className="h-(--section-h) w-full" geo={shownGeo ?? geo.geo} texture={null} textureRect={null} progress={progress} onlyHinges={strictHinges} onlyParts={strictParts} outsideColor={boardColor} insideColor={boardLook.inside} thickness={boardThickness} watermark={watermark} paper={paper} boardEdge={{ color: boardLook.edge, flute: boardLook.flute, wrapped: boards !== null }} initialView={startView} autoFocus={autoFocus} onPanelHover={setHover3d} onPanelClick={onPanel3dClick} onPanelDoubleClick={onPanel3dDouble} onUserView={() => { turnedFrom.current = null; }} onReady={onViewReady} holdView={moving} />
            ) : (
              <p className="grid h-48 place-items-center px-4 text-center text-sm text-muted-foreground">{geo.error ?? "Fix the problems above to see the 3D preview."}</p>
            )}
            <div className="flex items-center gap-2 border-t bg-background px-3 py-2 text-xs">
              {geo.stops ? (
                <span role="group" aria-label="Show the box" className="flex rounded-md border p-0.5">
                  {geo.stops.map((s) => (
                    <button key={s.label} type="button" aria-pressed={isAtFold(progress, s.at)} onClick={() => foldTo(s.at)} className="rounded px-1.5 py-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none aria-pressed:bg-muted aria-pressed:text-foreground">{s.label}</button>
                  ))}
                </span>
              ) : null}
              <label className="flex flex-1 items-center gap-2">
                {boards ? null : "Open"}
                <RangeSlider min={0} max={100} step={FOLD_STEP} value={foldPercent(progress)} className="flex-1" aria-label="Fold amount: open to closed" onChange={(e) => {
                  if (anim.current) cancelAnimationFrame(anim.current); // the person takes over from the animation
                  setProgress(Number(e.target.value) / 100);
                }} />
                {boards ? null : "Closed"}
              </label>
              <button type="button" aria-label="Play the fold step by step" className="grid size-7 place-items-center rounded-md border hover:bg-muted" onClick={play}><Play className="size-3.5" /></button>
              <button type="button" aria-label="Reset camera" className="grid size-7 place-items-center rounded-md border hover:bg-muted" onClick={() => view.current?.resetView()}><RotateCcw className="size-3.5" /></button>
              <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap select-none">
                <input type="checkbox" className="size-3.5 accent-primary" checked={showLabels} onChange={(e) => labelsPref.write(e.target.checked ? "on" : "off")} />
                Show Labels
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t bg-background px-3 py-2">
              {boards ? null : <span className="flex items-center gap-1.5">
              <Toggle label="Turn while folding" on={fold.turnWhileFolding !== false} disabled={!canTurn} onChange={(on) => onChange(setTurnWhileFolding(fold, on))} hint={canTurn ? undefined : fold.groundId ? "No effect: the bottom of this box does not turn while it folds." : "No effect: no panel is set as bottom of the 3D view."} />
              <InfoTip label="Turn while folding">On: the box turns around on the floor while it folds. Off: its bottom lies still and only the other panels move. The closed box looks the same either way.</InfoTip>
              </span>}
              <span className="ml-auto flex items-center gap-1.5 text-xs">
                Height above the floor
                <Shift label="How far the box stands above the floor in the 3D view, in millimetres (negative = lower)" min={-MAX_LIFT_MM} max={MAX_LIFT_MM} value={fold.lift ?? 0} onChange={(mm) => onChange(setLift(fold, mm))} />
                <InfoTip label="Height above the floor">Moves the whole box up or down in the 3D view, in every 3D view of this template. 0 = it rests on the floor (small flaps that stick out below are not counted). Use a negative number to sink it.</InfoTip>
              </span>
            </div>
            {geo.geo ? <SceneTools viewRef={view} keepViewByDefault /> : null}
          </div>
        </div>
      </div>
      {/* Drag this bar up or down to make the sheet and the 3D view taller or shorter (double click: back to the usual height). */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Drag to change the height of the sheet and the 3D view (double click to reset)"
        aria-valuemin={SECTION_MIN_H}
        aria-valuenow={sectionH}
        tabIndex={0}
        title="Drag up or down to change the height (double click: reset)"
        className="group flex h-4 cursor-ns-resize touch-none items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          heightDrag.current = { y: e.clientY, h: sectionH };
          e.preventDefault();
        }}
        onPointerMove={(e) => heightDrag.current && resizeSection(heightDrag.current.h + (e.clientY - heightDrag.current.y))}
        onPointerUp={() => (heightDrag.current = null)}
        onPointerCancel={() => (heightDrag.current = null)}
        onDoubleClick={() => setSectionH(SECTION_H)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 100 : 24;
          if (e.key === "ArrowDown") resizeSection(sectionH + step);
          else if (e.key === "ArrowUp") resizeSection(sectionH - step);
          else if (e.key === "Home") setSectionH(SECTION_H);
          else return;
          e.preventDefault();
        }}
      >
        <span aria-hidden className="h-1.5 w-16 rounded-full bg-neutral-300 transition-colors group-hover:bg-neutral-500 group-focus-visible:bg-neutral-500 group-active:bg-neutral-600" />
      </div>
      </section>

      {/* inspector */}
      {/* Panel settings: a dialog that slides down from the top when a panel is clicked */}
      <dialog
        ref={panelDialog}
        aria-labelledby="panel-dialog-title"
        // React hands a close event of the help dialog inside this popup up to this handler: only this popup's own counts.
        onClose={(e) => { if (e.target === e.currentTarget) setSel((cur) => (cur?.kind === "panel" ? null : cur)); }}
        onClick={(e) => { if (e.target === panelDialog.current) panelDialog.current?.close(); }}
        className="drop-dialog w-[min(56rem,calc(100vw-1rem))] rounded-b-2xl border border-t-0 bg-background p-0 text-foreground shadow-2xl"
      >
        {shownPanel ? (
          <form
            onSubmit={(e) => {
              // Enter in a field: the changes are already applied as you type, so submitting just closes the panel.
              e.preventDefault();
              panelDialog.current?.close();
            }}
          >
            <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
              <h2 id="panel-dialog-title" className="min-w-0 truncate font-semibold">Panel: {shownPanel.label || shownPanel.id}</h2>
              <button type="button" aria-label="Close" className="rounded p-1 hover:bg-muted" onClick={() => panelDialog.current?.close()}><X className="size-4" /></button>
            </div>
            <div className="flex flex-wrap items-start gap-x-4 gap-y-3 p-5">
          <label className="flex w-full flex-col gap-1 text-sm font-medium sm:w-56">Name
            <input ref={panelName} className={field} value={shownPanel.label} maxLength={40} onChange={(e) => onChange(updatePanel(fold, shownPanel.id, { label: e.target.value }))} />
          </label>
          {boards ? null : <><div className="flex w-full flex-col gap-1 text-sm font-medium sm:w-64">
            <div className="flex items-center gap-1.5">
              <label htmlFor="panel-kind">Kind</label>
              <PanelKindHelp />
            </div>
            <select id="panel-kind" className={field} value={shownPanel.role} onChange={(e) => onChange(updatePanel(fold, shownPanel.id, { role: e.target.value as PanelRole }))}>
              {ROLE_OPTIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          {/* Same shape as the fields beside it (an empty label line, then a 36px row), so the checkbox sits level with the inputs. */}
          <div className="flex flex-col gap-1">
            <span aria-hidden className="h-5" />
            <label className="flex min-h-9 items-center gap-2 whitespace-nowrap text-sm">
              <input type="checkbox" className="size-4 shrink-0" checked={shownPanel.printable} onChange={(e) => onChange(updatePanel(fold, shownPanel.id, { printable: e.target.checked }))} />
              Artwork can be printed here
            </label>
          </div></>}
          <p className="basis-full text-sm text-muted-foreground">
            Size: <strong className="text-foreground tabular-nums">{panelSize(shownPanel.polygon).w.toFixed(1)} × {panelSize(shownPanel.polygon).h.toFixed(1)} mm</strong> at the imported size, {shownPanel.polygon.length / 2} corners.
          </p>
          <div className="flex basis-full flex-wrap items-center gap-2">
            {boards ? null : <Button type="button" variant="dark" size="sm" aria-pressed={fold.groundId === shownPanel.id} onClick={() => onChange(setGround(fold, fold.groundId === shownPanel.id ? null : shownPanel.id))} title="In the 3D view the box stands on this panel, with its printed side down.">{fold.groundId === shownPanel.id ? "Bottom of the 3D View ✓ (click to undo)" : "Set as bottom of the 3D View"}</Button>}
            <Button type="button" variant="dark" size="sm" aria-pressed={fold.frontId === shownPanel.id} disabled={!isFront && !canFront} onClick={() => onChange(setFront(fold, isFront ? null : shownPanel.id))} title={isFront || canFront ? "In the 3D view this panel faces the viewer when the box is closed." : "This panel faces up or down in the closed box, so it cannot be the front. Pick a side wall" + (boards ? "." : ", or set the bottom first.")}>{isFront ? "Front of the 3D View ✓ (click to undo)" : "Set as front of the 3D View"}</Button>
            <Button type="button" variant="dark" size="sm" disabled={roots.includes(shownPanel.id)} onClick={() => onChange(boards ? setBase(fold, shownPanel.id) : makeBase(fold, shownPanel.id))}>
              {roots.includes(shownPanel.id) ? "Already made as base ✓" : parts.length ? `Make this the base of its piece (${pieceName(roots[Math.max(0, pieceOf(fold, shownPanel.id))]!).toLowerCase()})` : "Make this the base (stays flat)"}
            </Button>
            {stillMoves && partOf?.get(shownPanel.id) === 0 ? <Button type="button" variant="dark" size="sm" onClick={() => openPlace(fold.rootId)}><ArrowDownToLine className="size-4" aria-hidden /> Where {pieceName(fold.rootId).toLowerCase()} lies</Button> : null}
            {boards && (partOf?.get(shownPanel.id) ?? 0) > 0 ? <Button type="button" variant="dark" size="sm" onClick={() => openPlace(roots[partOf!.get(shownPanel.id)!]!)}><ArrowDownToLine className="size-4" aria-hidden /> Where {pieceName(roots[partOf!.get(shownPanel.id)!]!).toLowerCase()} goes</Button> : null}
          </div>
            </div>
            <div className="flex justify-end border-t px-5 py-3">
              <Button type="submit" variant="dark">Done</Button>
            </div>
          </form>
        ) : null}
      </dialog>
      {editHinge && fold.hinges.some((h) => h.id === editHinge.id) ? (() => {
        const h = fold.hinges.find((x) => x.id === editHinge.id)!;
        const chips = liveQueue.filter((x) => x.id === h.id).sort((a, b) => a.step - b.step);
        const chip = chips.find((x) => x.key === editHinge.chip) ?? chips[0];
        // A chip with its own angle (the line is, or was, in several steps) is edited in the bar and used on Apply, like its step.
        // Any other chip shows what the fold setup has for the line, and changes that at once.
        const own = chip?.angleDeg !== undefined ? chip : undefined;
        return (
          <FoldRowPanel
            rowKey={own?.key ?? h.id}
            order={own ? own.step : oneList && chip ? chip.step : h.order}
            angleDeg={own ? own.angleDeg! : h.angleDeg}
            times={own && chips.length > 1 ? { at: chips.indexOf(own) + 1, of: chips.length } : null}
            name={label(h.childId)}
            parentName={label(h.parentId)}
            kinds={boards ? NO_KINDS : ROLE_OPTIONS}
            kind={fold.panels.find((p) => p.id === h.childId)?.role ?? "body"}
            onClose={() => setEditHinge(null)}
            onChange={(v) => {
              // Each change applies to this row only: its step and angle, and the kind of the panel it swings.
              if (v.kind !== undefined) onChange(updatePanel(fold, h.childId, { role: v.kind as PanelRole }));
              if (own) {
                if (v.order !== undefined) moveQueued(own.key, v.order);
                if (v.angleDeg !== undefined) setQueue((q) => q.map((x) => (x.key === own.key ? { ...x, angleDeg: v.angleDeg! } : x)));
                return;
              }
              if (v.order === undefined && v.angleDeg === undefined) return;
              if (oneList && chip) {
                // One list of steps for all the parts: the step is the one in the bar, used on Apply.
                if (v.order !== undefined) moveQueued(chip.key, v.order);
                if (v.angleDeg !== undefined) onChange(updateHinge(fold, h.id, { angleDeg: v.angleDeg }));
                return;
              }
              onChange(updateHinge(fold, h.id, { ...(v.order !== undefined ? { order: v.order } : {}), ...(v.angleDeg !== undefined ? { angleDeg: v.angleDeg } : {}) }));
              // The chip follows its new step. (The bar counts from 1, the list from the step this piece starts at.)
              if (v.order !== undefined && chip) moveQueued(chip.key, Math.max(1, v.order - stepsOf(fold, pieceOf(fold, h.childId))[0]! + 1));
            }}
          />
        );
      })() : null}
      {placed && placing ? (
        // One element for a part that moves and for the one that lies still: the first change makes the one into the other while its number is typed.
        <PartPlacePanel
          setup={placed}
          rootId={placing}
          boards={boards !== null}
          step={placeStep(freed?.to ?? placing)}
          picking={picking}
          onPicking={(on) => setPick(on ? { rootId: placing, at: "panel" } : null)}
          onStep={(n) => setPlaceStep(freed?.to ?? placing, n)}
          onChange={takePlaced}
          onMain={freed ? undefined : () => onChange((boards ? setMainPart : makeMainPiece)(fold, placing))}
          still={freed && movedBy ? { to: freed.to, moved: { by: movedBy, onMove: (by) => onChange(setStillShift(fold, by)) } } : undefined}
          onClose={() => setEditHinge(null)}
        />
      ) : null}
      {stillMoves && placing === fold.rootId && !freed ? (
        <StillPlacePanel
          setup={fold}
          picking={picking}
          stepOf={placeStep}
          onPicking={(rootId) => setPick(rootId ? { rootId, at: "panel" } : null)}
          onStep={setPlaceStep}
          onChange={onChange}
          onMain={(rootId) => onChange(setMainPart(fold, rootId))}
          onClose={() => setEditHinge(null)}
        />
      ) : null}

      <div className="flex flex-col gap-2">
        <div role="tablist" aria-label="Fold lines, piece placement and material" className="flex flex-wrap gap-1 border-b">
          {tabKinds.map((t, n) => (
            <button
              key={t.k === "piece" ? roots[t.i] : t.k}
              type="button"
              role="tab"
              id={`fold-tab-${n}`}
              aria-selected={n === tabNow}
              aria-controls="fold-tabpanel"
              tabIndex={n === tabNow ? 0 : -1}
              onClick={() => setTab(n)}
              onKeyDown={(e) => {
                const to = e.key === "ArrowRight" ? (n + 1) % tabKinds.length : e.key === "ArrowLeft" ? (n + tabKinds.length - 1) % tabKinds.length : null;
                if (to === null) return;
                e.preventDefault();
                setTab(to);
                document.getElementById(`fold-tab-${to}`)?.focus();
              }}
              className={`-mb-px rounded-t-lg border border-b-0 px-4 py-2 text-sm transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none ${n === tabNow ? "border-border bg-background font-medium" : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground"}`}
            >
              {t.k === "piece" ? (
                <>
                  {pieceName(roots[t.i]!)}
                  <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">{notInBox(t.i) ? "not in 3D" : `${sortedHinges(fold, t.i).length} ${boards && sortedHinges(fold, t.i).length === 1 ? "fold" : "folds"}`}</span>
                </>
              ) : t.k === "placement" ? "Piece placement" : t.k === "links" ? "Piece links" : "Material & Paper"}
            </button>
          ))}
        </div>
        <div role="tabpanel" id="fold-tabpanel" aria-labelledby={`fold-tab-${tabNow}`} className="flex flex-col gap-2">
          {curTab.k === "placement" ? (
            <PiecesEditor fold={fold} fits={fits} label={label} picking={pick?.at === "tab" ? pick.rootId : null} onPicking={(rootId) => { setEditHinge(null); setPick(rootId ? { rootId, at: "tab" } : null); }} onChange={onChange} />
          ) : curTab.k === "links" ? (
            stale ? <p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">Detect the panels again first: the lines changed after the fold was set up.</p> : <PieceLinksEditor fold={fold} onChange={onChange} />
          ) : curTab.k === "material" ? (
            boards ? materialTab : stale ? <p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">Detect the panels again first: the lines changed after the fold was set up.</p> : <ConstructionEditor fold={fold} onChange={onChange} onMaterial={setPickedMaterial} />
          ) : (
            <>
              {boards ? (() => {
                const root = roots[curTab.i]!;
                const part = curTab.i > 0 ? parts[curTab.i - 1]! : null;
                const seat = part ? seatOf(fold, part) : null;
                return (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                    <input key={`${root} ${pieceName(root)}`} aria-label="Name of the part" title="Name of the part" className={`${field} h-8 w-44 font-medium`} maxLength={40} defaultValue={pieceName(root)} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== pieceName(root)) onChange(part ? updatePartMeta(fold, root, { name }) : setMainName(fold, name)); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
                    <p className="mr-auto text-muted-foreground">
                      {!part || !seat ? "Lies still. The other parts go to it." : isHidden(part) ? "Not in the 3D box." : !goes(part) ? "Stays where the drawing has it." : <>Goes to <strong className="font-medium text-foreground">{label(seat.onId)}</strong> ({pieceName(roots[partOf?.get(seat.onId) ?? 0]!)}) in step {seat.step}.</>}
                    </p>
                    {part && isHidden(part) ? <Button type="button" variant="dark" size="xs" onClick={() => onChange(setLevel(fold, root, "floor"))}>Bring it in</Button> : null}
                    {(part ? !isHidden(part) : stillMoves) ? <Button type="button" variant="dark" size="xs" onClick={() => openPlace(root)}><ArrowDownToLine className="size-3.5" aria-hidden /> Change its place</Button> : null}
                    {part && !isHidden(part) ? <Button type="button" variant="dark" size="xs" title="The other parts go to the part that lies still" onClick={() => { onChange(setMainPart(fold, root)); setTab(0); }}>Let it lie still</Button> : null}
                  </div>
                );
              })() : curTab.i > 0 && goes(parts[curTab.i - 1]!) ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                  <p className="mr-auto text-muted-foreground"><GoesTo setup={fold} rootId={roots[curTab.i]!} onId={seatOf(fold, parts[curTab.i - 1]!).onId} /> in step {seatOf(fold, parts[curTab.i - 1]!).step}.</p>
                  <Button type="button" variant="dark" size="xs" onClick={() => openPlace(roots[curTab.i]!)}><ArrowDownToLine className="size-3.5" aria-hidden /> Change its place</Button>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  {pieceCount > 1 ? `${stepsOf(fold, curTab.i).length} ${stepsOf(fold, curTab.i).length === 1 ? "step" : "steps"}` : "Steps"}
                  <InfoTip label="Steps">
                    Lines with the same step number fold together{pieceCount > 1 ? ", also in another part. To fold a part after another one, let its steps go on where the other one ends (Step + moves them all)" : ""}. Drag a row by its handle (or focus it and press the up / down arrow keys) to change which fold happens first. Type a step number to fold several lines together: give them the same number. A panel that folds in several steps (add it to more than one step in Quick sort) has a row for each.{oneList ? " The steps count across all the parts of the box, and a part goes to its place in a step too." : ""}
                  </InfoTip>
                </p>
                <div className="flex items-center gap-2">
                  {sortedHinges(fold, curTab.i).length && !notInBox(curTab.i) ? (
                    <div role="group" aria-label="Move every step of this part" className="flex items-center gap-px">
                      <Button type="button" variant="dark" size="xs" className="rounded-r-none" disabled={stale || shiftPart(fold, curTab.i, -1) === fold} title="Every step of this part happens one step earlier" onClick={() => onChange(shiftPart(fold, curTab.i, -1))}><Minus className="size-3.5" aria-hidden /> Step</Button>
                      <Button type="button" variant="dark" size="xs" className="rounded-l-none" disabled={stale || shiftPart(fold, curTab.i, 1) === fold} title="Every step of this part happens one step later" onClick={() => onChange(shiftPart(fold, curTab.i, 1))}><Plus className="size-3.5" aria-hidden /> Step</Button>
                    </div>
                  ) : null}
                  {boards || sortedHinges(fold, curTab.i).length ? <Button type="button" variant="dark" size="xs" disabled={stale} aria-pressed={quick} title="Open Quick sort with the lines already grouped in their steps" onClick={sortAgain}><ListOrdered className="size-3.5" aria-hidden /> Sort again</Button> : null}
                  {curTab.i > 0 && !boards ? <Button type="button" variant="dark" size="xs" onClick={() => onChange(makeMainPiece(fold, roots[curTab.i]!))}>Make main body</Button> : null}
                </div>
              </div>
              {sortedHinges(fold, curTab.i).length && !notInBox(curTab.i) ? (
                <HingeList hinges={sortedFolds(fold, curTab.i)} label={label} selectedId={selHinge?.id ?? (quick ? picked : null)} onSelect={(id) => setSel(id === null ? null : { kind: "hinge", id })} onSetHinge={setHinge} onMove={(key, to) => onChange((oneList ? moveFoldRow : moveHinge)(fold, key, to))} kinds={boards ? NO_KINDS : ROLE_OPTIONS} kindOf={(id) => fold.panels.find((p) => p.id === id)?.role ?? "body"} onKind={(id, role) => onChange(updatePanel(fold, id, { role: role as PanelRole }))} />
              ) : (
                <p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">{notInBox(curTab.i) ? "Bring this part in to set up how it folds." : `This ${boards ? "part" : "piece"} has no fold lines.`}</p>
              )}
            </>
          )}
        </div>
      </div>
      {quick ? (
        <QuickSortBar
          bottom="0px"
          closing={quickClosing}
          parts={oneList}
          items={liveQueue.map((it) => movedPart(it.id) ? { id: it.key, line: it.id, label: hingeName(it.id), step: it.step, note: `to ${label(seatOf(fold, movedPart(it.id)!).onId)}`, move: true, part: partLook(movedPart(it.id)!.rootId) } : ({ id: it.key, line: it.id, label: hingeName(it.id), step: it.step, part: partLook(fold.hinges.find((h) => h.id === it.id)!.childId), note: it.angleDeg === undefined ? undefined : foldNote(it.angleDeg) }))}
          step={quickStep}
          total={oneList ? new Set(assemblyQueue(applyAssemblySteps(fold, liveQueue)).map((q) => q.id)).size : fold.hinges.length}
          count={stepsShown}
          onSelectStep={setQuickStep}
          onEdit={(key) => setEditHinge({ id: queue.find((x) => x.key === key)?.id ?? "", chip: key })}
          onHover={setSortHover}
          partNames={sortingParts}
          activeId={editHinge ? (liveQueue.find((x) => x.key === editHinge.chip) ?? liveQueue.find((x) => x.id === editHinge.id))?.key ?? null : null}
          lightIds={overChips}
          strict={strictSort}
          onStrictChange={setStrictSort}
          preview={previewSort}
          onPreviewChange={setPreviewSort}
          onAddStep={addQueuedStep}
          onMoveStep={moveQueuedStep}
          onSetStep={moveQueued}
          onMove={moveQueued}
          onRemoveStep={removeQueuedStep}
          onRemove={(key) => setQueue((q) => removeChip(q, key))}
          onClear={() => { setQueue([]); setQuickStep(1); setQuickCount(1); }}
          onCancel={closeQuick}
          onApply={() => { onChange((oneList ? applyAssemblySteps : applyFoldSteps)(fold, liveQueue)); closeQuick(); }}
        />
      ) : null}
      {onWindows && geo.geo ? (
        <WindowEditorModal
          open={windowsOpen}
          geo={geo.geo}
          value={windows}
          unit={windowUnit}
          onUnit={setWindowUnit}
          onCancel={() => setWindowsOpen(false)}
          onDone={(next) => {
            onWindows(next);
            setWindowsOpen(false);
          }}
          thickness={geo.thickness ?? 0}
          watermark={watermark}
        />
      ) : null}
    </div>
  );
}
