"use client";

import { isBackgroundCategory } from "@/lib/artwork-meta";
import { notify } from "@/lib/notify";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { site } from "@/config/site";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  Box,
  Circle,
  PaintBucket,
  Copy,
  Download,
  Hand,
  Group,
  Ungroup,
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  Check,
  ImagePlus,
  Loader2,
  Maximize,
  Move,
  Minus,
  Plus,
  Redo2,
  Replace,
  Slash,
  Square,
  Trash2,
  Type,
  Undo2,
  SlidersHorizontal,
} from "lucide-react";
import { applyWindows, getGenerator, type FoldSetup, type WatermarkSpec, type WindowSpec } from "@packaging/dieline-engine";
import type { FlatDielineData, SheetPiece } from "@packaging/svg-import";
import { designSheetOf } from "@/lib/design-sheet";
import { rigidBoxOf } from "@/lib/rigid-box";
import { importedGenerator } from "@/lib/split-sheet";
import { boardParam, materialsOf, sameSheet, tryDieline, withBoard, type ProjectMaterial } from "@/lib/material-choice";
import { tellProjectMaterial, useSavedMaterial } from "@/lib/project-material";
import { openingMaterial, openingPaper, type MaterialChoice } from "@/components/dielines/units";
import type { ViewSettings } from "@/lib/view-settings";
import { type Artwork, type ArtworkObject, type BoxBackground, MAX_BACKGROUNDS, backgroundsOf, facesOf } from "@packaging/schema";
import { saveArtwork, saveMaterial, saveThreeD, setFirstLayout, setLayoutsShown } from "@/app/editor/[id]/actions";
import type { LayoutItem } from "@/lib/scene-layout";
import { PreviewLinkButton, PreviewModalButton, PreviewOpenButton } from "./preview-link-button";
import { confirmAction } from "@/lib/confirm";
import { DeleteProjectButton } from "@/components/projects/delete-project-button";
import { ProjectMenu, SaveAsDialog, copyName, type SaveAs } from "@/components/app/project-menu";
import { renameProject, saveProjectAs } from "@/app/(app)/projects/actions";
import type { SaveAsOptions } from "@/server/projects";
import { Preview3D, type ThreeDSettings } from "@/components/viewer3d/preview-3d";
import type { CartonViewHandle } from "@/components/viewer3d/carton-view";
import { DEFAULT_OVERLAY, EditorController, layerName, type OverlayOptions, type Viewport } from "./editor-controller";
import { AutoSaver, type SaveState } from "@/lib/autosave";
import { checkPictures, namePasted, uploadPicture, webPicture, webPictureUrl, type UploadedPicture } from "@/lib/picture-upload";
import { controlUsesKey, isTyping } from "@/lib/shortcut-target";
import { ExportDialog } from "./export-dialog";
import { FaceColorPopup, type FaceColors } from "./face-color-popup";
import { LayerList } from "./layer-list";
import { UserMenuClient } from "@/components/app/user-menu-client";
import { EditorSkeletonOverlay } from "./editor-skeleton";
import { ArtworkPicker, canDrop, hasFiles, readDragged, type Dragged, type PickerLibraryItem, type PickerTab } from "./artwork-picker";
import { UploadNote, type UploadJob } from "./upload-status";
import { PropertiesPanel } from "./properties-panel";
import { LayoutPicker } from "./layout-picker";
import { COMPACT_W, compactPref, RAIL_W, SIDE_TABS, sidePanelPref, useCompact, useSidePanelOpen, type SideTab } from "./compact-pref";
import { CompactRail, sidePanelId, sideTabId, Still } from "./compact-rail";
import { MaterialPanel } from "./material-panel";
import { RULER_SIZE, Ruler } from "./rulers";

type Asset = { id: string; fileName: string };

/** Number of the last upload, for the keys of the loaders. */
let jobNo = 0;

/** CSS pixels per millimetre (96 px per inch). */
const PX_PER_MM_AT_100 = 96 / 25.4;

/** Editor columns (px): the side panels are fixed; the dieline and the 3D view share the rest and can be resized. */
const LEFT_W = 240;
/** The Artwork section of the left panel: its share of the height, and the least and most the divider allows. */
const SPLIT_DEFAULT = 70;
const SPLIT_MIN = 25;
const SPLIT_MAX = 85;
const RIGHT_W = 288;
const MIN_3D = 240;
const MIN_CANVAS = 320;
/** How long the 3D preview takes to slide in or out (ms). */
const THREE_MS = 360;
/** The same for the left bar of the compact layout. */
const SIDE_MS = 280;


/** `expanded`: the button opens a popup, and whether it is open. */
function ToolButton({ label, onClick, disabled, children, active, expanded }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode; active?: boolean; expanded?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      aria-haspopup={expanded === undefined ? undefined : "dialog"}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-8 min-w-8 items-center justify-center gap-1 rounded-md px-1.5 text-xs hover:bg-muted disabled:opacity-40 ${active || expanded ? "bg-muted" : ""}`}
    >
      {children}
    </button>
  );
}

/** Current width of the 3D panel that holds `el` (the divider), for keyboard resizing from the default width. */
const sectionWidth = (el: HTMLElement) => el.parentElement?.clientWidth ?? 400;

const OVERLAY_TOGGLES = [
  { key: "showGrid", label: "Grid" },
  { key: "showBleed", label: "Bleed" },
  { key: "showSafe", label: "Safe area" },
  { key: "showDimensions", label: "Dimensions" },
  { key: "softBackground", label: "Soft background" },
] as const;

/** Bottom bar over the dieline: hand and face color tools, zoom (minus, plus, percentage, fit) and what to show on the sheet (grid, bleed, safe area). */
function CanvasBar({
  viewport,
  overlay,
  onOverlay,
  onBy,
  onFit,
  panMode,
  onPan,
  faces,
  maxWidth,
}: {
  viewport: Viewport | null;
  overlay: OverlayOptions;
  onOverlay: (o: OverlayOptions) => void;
  onBy: (f: number) => void;
  onFit: () => void;
  panMode: boolean;
  onPan: () => void;
  faces: FaceColors;
  /** The width of the dieline area less a margin (px): the Face color popup is not wider. */
  maxWidth: number;
}) {
  const z = viewport?.zoom ?? 1;
  const [menuOpen, setMenuOpen] = useState(false);
  const [facesOpen, setFacesOpen] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const away = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc, true);
    };
  }, [menuOpen]);
  return (
    <div ref={barRef} className="absolute inset-x-2 bottom-3 z-10 mx-auto flex w-fit flex-wrap items-center justify-center gap-x-0.5 gap-y-0.5 rounded-lg border bg-background/95 px-1.5 py-1 shadow-md backdrop-blur" role="toolbar" aria-label="Dieline view">
      <ToolButton label="Hand tool: drag to move the view (or hold Space, or drag with the right mouse button)" active={panMode} onClick={onPan}><Hand className="size-4" /></ToolButton>
      <ToolButton label="Face color: color the whole box or one panel" expanded={facesOpen} onClick={() => setFacesOpen((o) => !o)}><PaintBucket className="size-4" /></ToolButton>
      <div className="mx-0.5 h-5 w-px bg-border" />
      <ToolButton label="Zoom out (Ctrl/Cmd+-)" onClick={() => onBy(0.8)}><Minus className="size-4" /></ToolButton>
      <span className="w-10 text-center text-xs tabular-nums" title="100% = real size on a 96 dpi screen. Mouse wheel zooms, Shift + wheel moves sideways.">{viewport ? `${Math.round((z / PX_PER_MM_AT_100) * 100)}%` : ""}</span>
      <ToolButton label="Zoom in (Ctrl/Cmd++)" onClick={() => onBy(1.25)}><Plus className="size-4" /></ToolButton>
      <ToolButton label="Fit to screen (Ctrl/Cmd+0)" onClick={onFit}><Maximize className="size-4" /></ToolButton>
      <div className="mx-0.5 h-5 w-px bg-border" />
      <div ref={menuRef} className="relative">
        <button
          type="button"
          title="View options"
          aria-label="View options"
          aria-haspopup="true"
          aria-expanded={menuOpen}
          onClick={() => {
            setFacesOpen(false); // both open over the bar
            setMenuOpen((o) => !o);
          }}
          className={`flex h-8 min-w-8 items-center justify-center rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring ${menuOpen ? "bg-muted" : ""}`}
        >
          <SlidersHorizontal className="size-4" />
        </button>
        {menuOpen ? (
          <div role="group" aria-label="View options" className="absolute bottom-full left-1/2 z-20 mb-3 flex w-40 -translate-x-1/2 flex-col rounded-xl border bg-background p-1 shadow-lg">
            {OVERLAY_TOGGLES.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                role="switch"
                aria-checked={overlay[key]}
                onClick={() => onOverlay({ ...overlay, [key]: !overlay[key] })}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${overlay[key] ? "bg-primary" : "bg-muted-foreground/30"}`} aria-hidden>
                  <span className={`absolute top-0.5 size-3 rounded-full bg-background shadow transition-[left] ${overlay[key] ? "left-[0.8125rem]" : "left-0.5"}`} />
                </span>
                <span className="whitespace-nowrap">{label}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {facesOpen ? <FaceColorPopup faces={faces} bar={barRef} maxWidth={maxWidth} onClose={() => setFacesOpen(false)} /> : null}
    </div>
  );
}

/**
 * The project's name in the menu: `name` is what the field shows, `saved` what the project is called. `keep` saves the typed
 * name; an empty one, or one the server refuses, goes back to the saved name.
 */
function useProjectName(projectId: string, given: string) {
  const [name, type] = useState(given);
  const [saved, setSaved] = useState(given);
  const [seen, setSeen] = useState(given);
  // The page was read again (after the dieline page): the name may have changed there.
  if (seen !== given) {
    setSeen(given);
    setSaved(given);
    type(given);
  }
  /** The name on its way to the server: leaving the field and closing the menu both ask for the same one. */
  const sending = useRef<string | null>(null);
  const keep = async () => {
    const next = name.trim();
    if (!next || next === saved) return type(saved);
    if (sending.current === next) return;
    sending.current = next;
    const r = await renameProject(projectId, next).catch(() => ({ ok: false as const, message: "Could not save the name. Check your connection and try again." }));
    if (sending.current === next) sending.current = null;
    if (r.ok) setSaved(next);
    else {
      notify.error(r.message, { id: "editor-name" });
      type((now) => (now.trim() === next ? saved : now));
    }
  };
  return { name, saved, type, keep: () => void keep(), cancel: () => type(saved) };
}

export function ArtworkEditor({
  projectId,
  name,
  generatorId,
  imported,
  initialView = null,
  params,
  windows = [],
  artwork: initialArtwork,
  assets: initialAssets,
  library = [],
  favoriteIds = [],
  threeD: initialThreeD,
  material = null,
  watermark = null,
  layouts = [],
  hiddenLayouts: initialHiddenLayouts = [],
  firstLayout: initialFirstLayout = null,
  previewLink = null,
  viewer = null,
  saveOptions = null,
  embedded = false,
}: {
  /** Shown inside a box of another page: no link back to the dieline page, no menu, no profile menu. */
  embedded?: boolean;
  projectId: string;
  name: string;
  generatorId: string;
  /** Imported (SVG) template: its lines, to rebuild the dieline here. */
  imported?: { templateId: string; flat: FlatDielineData; fold?: FoldSetup | null; /** Split template: its separate pieces. */ pieces?: SheetPiece[] | null; /** Its 3D as the admin set it up. */ assembly?: FoldSetup | null };
  /** Camera the 3D preview starts with (set per template by an admin). */
  initialView?: ViewSettings | null;
  params: Record<string, unknown>;
  /** Window holes cut into the box (made in the dieline page's window editor). */
  windows?: readonly WindowSpec[];
  artwork: Artwork;
  assets: Asset[];
  /** Pictures the admin keeps for everyone (the "Library" tab). */
  library?: PickerLibraryItem[];
  /** Library pictures this customer starred, newest first (the "Favorites" tab). */
  favoriteIds?: string[];
  /** The signed-in user (their profile icon is shown at the right of the top bar). */
  viewer?: { name: string; email: string; image: string | null } | null;
  /** The customer's own categories and tags to choose from in "Save as". */
  saveOptions?: SaveAsOptions | null;
  threeD: ThreeDSettings;
  /** The material saved with the project; null = read it from the thickness of the board. */
  material?: MaterialChoice | null;
  /** Put into the PNG and 3D downloads (the server adds it to the other files); null = none. */
  watermark?: WatermarkSpec | null;
  /** The layouts customers' boxes can be shown in (Sample 1, Sample 2 ...), for the 3D pictures. */
  layouts?: LayoutItem[];
  /** Ids of the layouts customers do not see on the shared page of this template. */
  hiddenLayouts?: string[];
  /** The layout that is selected first on that page, as saved; null = no choice yet (the first one shown). */
  firstLayout?: string | null;
  /** This template on the Client's shared pages (path, and whether the link is on), for the Link button; null = no button. */
  previewLink?: { path: string; active: boolean } | null;
}) {
  const gen = useMemo(() => {
    try {
      return imported ? importedGenerator(imported) : getGenerator(generatorId);
    } catch {
      return null;
    }
  }, [generatorId, imported]);
  // ------------------------------------------------------------ material
  /** A box of hard boards: its material is the paper around them. */
  const hardBoards = Boolean(imported?.pieces);
  const materialTypes = useMemo(() => (gen ? materialsOf(gen, hardBoards) : []), [gen, hardBoards]);
  /** The material the page was opened with. */
  const sentMaterial = (): ProjectMaterial => {
    const t = Number(params.thickness);
    const mm = Number.isFinite(t) && t > 0 ? t : null;
    const m = hardBoards ? openingPaper(material) : openingMaterial(material, mm ?? 0.5, materialTypes.length ? materialTypes : undefined);
    return { typeId: m.typeId, gradeId: m.gradeId, pattern: m.pattern ?? null, thickness: hardBoards ? null : mm };
  };
  const [made, setMade] = useState(sentMaterial);
  // New props (the project was saved on the dieline page), and a save on that page while this one was kept: the newest counts.
  const sentKey = JSON.stringify([material, params.thickness]);
  const [seenSent, setSeenSent] = useState(sentKey);
  if (seenSent !== sentKey) {
    setSeenSent(sentKey);
    setMade(sentMaterial());
  }
  const savedMaterial = useSavedMaterial(projectId);
  const [seenSaved, setSeenSaved] = useState<ProjectMaterial | null>(null);
  if (savedMaterial && savedMaterial !== seenSaved) {
    setSeenSaved(savedMaterial);
    setMade(savedMaterial);
  }
  // Keyed by value: a props refresh with equal params must not rebuild the editor (and lose undo history).
  const paramsKey = JSON.stringify(withBoard(params, made));
  // Background pictures have their own list in the Background panel; the Artwork Library tab shows the rest.
  const backgroundLibrary = useMemo(() => library.filter((l) => isBackgroundCategory(l.category)), [library]);
  const artworkLibrary = useMemo(() => library.filter((l) => !isBackgroundCategory(l.category)), [library]);
  const windowsKey = JSON.stringify(windows);
  const geo = useMemo(() => {
    try {
      return gen && applyWindows(gen.generate(JSON.parse(paramsKey)), JSON.parse(windowsKey) as WindowSpec[]).geo;
    } catch {
      return null;
    }
  }, [gen, paramsKey, windowsKey]);
  /** The dieline on the canvas. Another board that leaves the flat sheet as it is keeps the canvas, with its undo steps. */
  const [sheetGeo, setSheetGeo] = useState(geo);
  if (geo !== sheetGeo && !(geo && sheetGeo && sameSheet(geo, sheetGeo))) setSheetGeo(geo);
  /** The box a split template is put together to. */
  const rigid = useMemo(() => rigidBoxOf(imported, geo), [imported, geo]);
  /** Split template: only its papers are shown, with the hard boards laid on them. */
  const designSheet = useMemo(() => designSheetOf(imported, geo), [imported, geo]);
  // Imported dielines are flat: nothing to fold, so no 3D.
  const foldable = rigid !== null || (geo?.foldTree.hinges.length ?? 0) > 0;

  const canvasEl = useRef<HTMLCanvasElement>(null);
  const hostEl = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const bgFileInput = useRef<HTMLInputElement>(null);
  /** The background picture whose image the next chosen file replaces (null = the file is added as a new one). */
  const bgReplace = useRef<number | null>(null);
  /** The input for another picture in the place of a placed one, and which one that is. */
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceOf = useRef<string | null>(null);
  const ctl = useRef<EditorController | null>(null);
  /** The design as it was when the canvas was last taken down; null = the canvas was not drawn yet, so it starts from the saved one. */
  const lastArtwork = useRef<Artwork | null>(null);

  const [objects, setObjects] = useState<ArtworkObject[]>(initialArtwork.objects);
  const [backgrounds, setBackgrounds] = useState<BoxBackground[]>(() => backgroundsOf(initialArtwork));
  const [bgSelected, setBgSelected] = useState(-1);
  /** File names of the private copies made from library backgrounds (the layer list shows them). */
  const [libNames, setLibNames] = useState<Record<string, string>>({});
  const [bgEditing, setBgEditing] = useState(false);
  /** The editor is drawn: until then a skeleton of the page covers it. */
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedData, setSelectedData] = useState<ArtworkObject | null>(null);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [overlay, setOverlay] = useState<OverlayOptions>(DEFAULT_OVERLAY);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [assets, setAssets] = useState<Asset[]>(initialAssets);
  /** Pictures on their way, oldest first; the queue sends them one at a time. */
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const uploading = jobs.length > 0;
  const uploadQueue = useRef<Promise<void>>(Promise.resolve());
  const [pickerTab, setPickerTab] = useState<PickerTab>("mine");
  const [panMode, setPanMode] = useState(false);
  const [hostSize, setHostSize] = useState({ w: 800, h: 600 });
  /** Face colours: panel id -> colour. */
  const [faces, setFaces] = useState<Record<string, string>>(() => facesOf(initialArtwork));
  const [dropping, setDropping] = useState(false);
  /** Right-click menu of the selected artwork (px from the top-left of the dieline area), or null. */
  // Compact (the checkbox in the top bar, for small screens): both side bars are one on the left, with upright tabs; its panel can fold away.
  const compact = useCompact();
  /** Always Uploads when the page opens; not remembered. */
  const [sideTab, setSideTab] = useState<SideTab>("uploads");
  const sideOpen = useSidePanelOpen();
  const leftW = compact ? (sideOpen ? COMPACT_W : RAIL_W) : LEFT_W;
  const rightW = compact ? 0 : RIGHT_W;
  /** Set when the side bars are about to change size and the person has not zoomed or moved the dieline: then it is fitted to its new room. */
  const refit = useRef(false);
  const changeSides = (change: () => void) => {
    refit.current = ctl.current?.hasOwnView === false;
    change();
  };
  /** The panel is on its way in or out: the column widths move, and the panel stays in view until it is gone. */
  const [sliding, setSliding] = useState(false);
  const slideEnd = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(slideEnd.current), []);
  const openSide = (open: boolean) => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setSliding(true);
      window.clearTimeout(slideEnd.current);
      slideEnd.current = window.setTimeout(() => setSliding(false), SIDE_MS + 40);
    }
    changeSides(() => sidePanelPref.write(open ? "open" : "shut"));
  };
  const pickSide = (t: SideTab) => {
    setSideTab(t);
    if (!sideOpen) openSide(true);
  };
  /** Classes of a panel: in the compact layout only the chosen tab shows. The others stay mounted, so they keep their state. */
  const sideClass = (t: SideTab) => (!compact ? "contents" : t === sideTab ? "flex min-h-0 flex-1 flex-col" : "hidden");
  const sideRole = (t: SideTab) => (compact ? { role: "tabpanel", id: sidePanelId(t), "aria-labelledby": sideTabId(t) } : {});
  /** Width (px) of the 3D panel, set by dragging the divider; null = the default (38%). Remembered in this browser. */
  const [threeW, setThreeW] = useState<number | null>(() => {
    try {
      const v = Number(localStorage.getItem("editor.3dWidth"));
      return Number.isFinite(v) && v >= MIN_3D ? v : null;
    } catch {
      return null;
    }
  });
  const gridEl = useRef<HTMLDivElement>(null);
  /** Share (%) of the left panel height the Artwork section takes; the rest is the layer list. Set by dragging the divider, remembered in this browser. */
  const [splitPct, setSplitPct] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("editor.artworkHeight"));
      return Number.isFinite(v) && v >= SPLIT_MIN && v <= SPLIT_MAX ? v : SPLIT_DEFAULT;
    } catch {
      return SPLIT_DEFAULT;
    }
  });
  const leftEl = useRef<HTMLDivElement>(null);
  const clampSplit = (v: number) => Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, v));
  /** Keep the height (and remember it in this browser). While dragging only the CSS variable moves, see `dragSplit`. */
  const saveSplit = (v: number) => {
    const next = Math.round(clampSplit(v) * 10) / 10;
    setSplitPct(next);
    try {
      if (next === SPLIT_DEFAULT) localStorage.removeItem("editor.artworkHeight");
      else localStorage.setItem("editor.artworkHeight", String(next));
    } catch {
      /* private mode: the height just is not remembered */
    }
  };
  /** A drag in progress: where inside the grip the pointer took hold, the frame waiting to draw, and the latest height. */
  const dragSplit = useRef<{ grab: number; frame: number | null; pct: number } | null>(null);
  const draggedW = useRef<number | null>(null);
  const saveThreeW = (w: number | null) => {
    setThreeW(w);
    try {
      if (w === null) localStorage.removeItem("editor.3dWidth");
      else localStorage.setItem("editor.3dWidth", String(Math.round(w)));
    } catch {
      /* private mode: the width just is not remembered */
    }
  };
  /** Largest 3D width that still leaves the dieline MIN_CANVAS wide (the side panels are fixed). */
  const maxThreeW = () => Math.max(MIN_3D, (gridEl.current?.clientWidth ?? 1200) - leftW - rightW - MIN_CANVAS);
  const clampThreeW = (w: number) => Math.round(Math.min(maxThreeW(), Math.max(MIN_3D, w)));
  const [menu, setMenu] = useState<{ x: number; y: number; atTop: boolean; atBottom: boolean } | null>(null);
  /** What a choice in the background picture's right-click menu does. */
  const bgAction = (what: "edit" | "done" | "up" | "down" | "remove", index: number) => {
    const k = ctl.current;
    if (!k) return;
    if (what === "edit") k.setBackgroundEdit(true);
    else if (what === "done") k.setBackgroundEdit(false);
    else if (what === "up") k.moveBackground(index, 1);
    else if (what === "down") k.moveBackground(index, -1);
    else void k.removeBackground(index);
  };
  /** Right-click menu of a background picture: where, and which picture of the stack. */
  const [bgMenu, setBgMenu] = useState<{ x: number; y: number; index: number } | null>(null);
  const [show3d, setShow3d] = useState(true);
  const [showExport, setShowExport] = useState(false);
  const [threeD, setThreeD] = useState<ThreeDSettings>(initialThreeD);
  const view3d = useRef<CartonViewHandle>(null);
  /** The layout the 3D view shows (null = one box); picked in the right bar. */
  const [layoutId, setLayoutId] = useState<string | null>(null);
  /** Layouts taken off the shared page (the checkboxes on the layout cards). Saved at once; `layoutSave` is the save on its way. */
  const [hiddenLayouts, setHiddenLayouts] = useState<readonly string[]>(initialHiddenLayouts);
  const [firstLayout, setFirst] = useState(initialFirstLayout); // the star on the cards: selected first on the shared page
  const layoutSave = useRef<Promise<void>>(Promise.resolve());
  /** Also for the choices of the 3D view. One after the other: each save reads the project and writes it back. `undo` when it could not be saved. */
  const saveLayouts = (save: () => Promise<{ ok: true } | { ok: false; message: string }>, undo: () => void) => {
    const failed = (message: string) => {
      undo();
      notify.error(message, { id: "editor-layouts" });
    };
    layoutSave.current = layoutSave.current.then(async () => {
      try {
        const r = await save();
        if (!r.ok) failed(r.message);
      } catch {
        failed("Could not save. Check your connection and try again.");
      }
    });
  };
  const showLayouts = (all: string[], shown: boolean) => {
    const ids = all.filter((id) => hiddenLayouts.includes(id) === shown); // only the ones that change, so a failed save puts back just those
    if (ids.length === 0) return;
    const put = (on: boolean) => setHiddenLayouts((h) => [...h.filter((x) => !ids.includes(x)), ...(on ? [] : ids)]);
    put(shown);
    saveLayouts(() => setLayoutsShown(projectId, ids, shown), () => put(!shown));
  };
  /** A hidden layout is shown again when it becomes the first one. */
  const makeFirst = (id: string) => {
    const before = firstLayout;
    const wasHidden = hiddenLayouts.includes(id);
    if (before === id && !wasHidden) return;
    setFirst(id);
    if (wasHidden) setHiddenLayouts((h) => h.filter((x) => x !== id));
    saveLayouts(() => setFirstLayout(projectId, id), () => {
      setFirst((now) => (now === id ? before : now));
      if (wasHidden) setHiddenLayouts((h) => [...h.filter((x) => x !== id), id]);
    });
  };
  // 3D on/off is animated: the 3D column grows or shrinks (drawer-like), the dieline follows and is re-fitted on every frame.
  // `expanded` drives the column width, `animating` switches the CSS transition on (never while dragging the divider),
  // `exited` keeps the preview mounted until the closing animation is over.
  const [expanded, setExpanded] = useState(show3d);
  const [animating, setAnimating] = useState(false);
  const [exited, setExited] = useState(!show3d);
  const [gridW, setGridW] = useState(1200);
  useEffect(() => {
    const el = gridEl.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setGridW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const seen3d = useRef(show3d);
  useEffect(() => {
    if (seen3d.current === show3d) return;
    seen3d.current = show3d;
    let start = -1;
    let frame = 0;
    let id2 = 0;
    let done = 0;
    let fit = 0;
    const follow = (now: number) => {
      if (start < 0) start = now;
      ctl.current?.zoomFit();
      if (now - start < THREE_MS + 40) frame = requestAnimationFrame(follow);
    };
    // Two frames so a freshly mounted preview is painted at width 0 before it grows.
    const id1 = requestAnimationFrame(() => {
      id2 = requestAnimationFrame(() => {
        setExited(false);
        setAnimating(true);
        setExpanded(show3d);
        frame = requestAnimationFrame(follow);
        done = window.setTimeout(() => {
          setAnimating(false);
          if (!show3d) setExited(true);
        }, THREE_MS + 30);
        fit = window.setTimeout(() => ctl.current?.zoomFit(), THREE_MS + 80);
      });
    });
    return () => {
      cancelAnimationFrame(id1);
      cancelAnimationFrame(id2);
      cancelAnimationFrame(frame);
      window.clearTimeout(done);
      window.clearTimeout(fit);
    };
  }, [show3d]);
  /** Width (px) of the 3D column when it is open. A width set by hand, and any in the compact layout, still leaves room for the dieline. */
  const openW = Math.min(threeW ?? Math.max(280, Math.round(gridW * 0.38)), compact || threeW !== null ? Math.max(MIN_3D, gridW - leftW - rightW - MIN_CANVAS) : Infinity);
  const threeVisible = foldable && (show3d || !exited);
  /** The right bar as a column of the grid. */
  const right = compact ? "" : ` ${rightW}px`;
  const artworkForPreview = useMemo<Artwork>(() => {
    const list = Object.entries(faces).map(([panelId, color]) => ({ panelId, color }));
    return { objects, backgrounds, ...(list.length ? { faces: list } : {}) };
  }, [objects, backgrounds, faces]);
  const updateThreeD = (s: ThreeDSettings) => {
    setThreeD(s);
    saveLayouts(() => saveThreeD(projectId, s), () => {});
  };

  // ------------------------------------------------------------ saving
  const [saver] = useState(
    () =>
      new AutoSaver(
        (art) => saveArtwork(projectId, art),
        (state, error) => {
          setSaveState(state);
          if (error) notify.error(error, { id: "editor-save" });
          else if (state === "saved") notify.dismiss("editor-save"); // recovered after a failed save
        },
      ),
  );
  const saveNow = () => void saver.flush(ctl.current?.toArtwork());
  /** Everything is stored: an export and a 3D picture are made from the saved project. */
  const saveAll = async () => {
    await layoutSave.current;
    await saver.settle(ctl.current?.toArtwork());
  };

  /** The pattern of each board family, so going back to a material finds its pattern again. */
  const patterns = useRef<Record<string, string | null>>({});
  /** The material to save next, and the one to go back to when that fails. */
  const materialSave = useRef<{ next: ProjectMaterial; saved: ProjectMaterial } | null>(null);
  /** Show the box in another material and save that. */
  const changeMaterial = (next: ProjectMaterial) => {
    if (!gen) return;
    const box = tryDieline(gen, withBoard(params, next), windows);
    if ("problem" in box) return notify.error(box.problem, { id: "editor-material" });
    notify.dismiss("editor-material");
    materialSave.current = { next, saved: materialSave.current?.saved ?? made };
    setMade(next);
    const newest = () => materialSave.current?.next === next; // else another one was picked meanwhile (the thickness changes at every key)
    saveLayouts(
      async () => {
        if (!newest()) return { ok: true };
        if (saver.unsaved) await saver.settle(undefined, 5_000).catch(() => {}); // each save writes the whole project: not two at a time
        const r = await saveMaterial(projectId, next);
        if (!r.ok) return r;
        if (newest()) {
          materialSave.current = null;
          tellProjectMaterial(projectId, next);
        } else if (materialSave.current) materialSave.current.saved = next;
        return r;
      },
      () => {
        if (!newest()) return;
        setMade(materialSave.current!.saved);
        materialSave.current = null;
      },
    );
  };
  const pickMaterial = (typeId: string, gradeId: string) => {
    const g = materialTypes.find((t) => t.id === typeId)?.grades.find((x) => x.id === gradeId);
    if (!g) return;
    patterns.current[made.typeId] = made.pattern;
    changeMaterial({ typeId, gradeId, pattern: patterns.current[typeId] ?? null, thickness: hardBoards ? null : g.thickness });
  };
  const board = gen ? boardParam(gen) : undefined;
  const setThickness = (text: string) => {
    const mm = Number(text);
    if (board && text.trim() !== "" && mm >= board.min && mm <= board.max) changeMaterial({ ...made, thickness: mm });
  };

  // ------------------------------------------------------------ the menu: name, Save as, leaving
  const router = useRouter();
  const project = useProjectName(projectId, name);
  const saveAsDialog = useRef<HTMLDialogElement>(null);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  /** "Save as": this design is saved first, then the server copies the saved project; the copy opens here. */
  const saveAs: SaveAs = async (newName, organize) => {
    try {
      await layoutSave.current;
      await saver.settle(ctl.current?.toArtwork());
    } catch {
      return { ok: false, message: "The latest changes could not be saved. Check your connection and try again." };
    }
    const fd = new FormData();
    fd.set("projectId", projectId);
    fd.set("name", newName);
    if (organize) {
      fd.set("organized", "1");
      fd.set("categoryId", organize.categoryId ?? "");
      for (const id of organize.tagIds) fd.append("tagId", id);
    }
    const r = await saveProjectAs(fd);
    if (!r.ok || !r.id) return { ok: false, message: r.message ?? "Could not save." };
    router.push(`/editor/${r.id}`);
    return { ok: true, message: null };
  };
  /** Keep the last changes before another page opens; when that fails the person decides. */
  const beforeLeave = async () => {
    try {
      await layoutSave.current;
      if (saver.unsaved) await saver.settle(undefined, 5_000);
      return true;
    } catch {
      return confirmAction({ title: "Leave without saving?", description: "The latest changes could not be saved. They are lost when you leave this page.", confirmLabel: "Leave" });
    }
  };

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (saver.unsaved) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      saver.dispose();
    };
  }, [saver]);

  // ------------------------------------------------------------ controller
  const refreshSelection = useCallback((ids: string[]) => {
    setSelected(ids);
    setSelectedData(ids.length === 1 ? (ctl.current?.getData(ids[0]!) ?? null) : null);
  }, []);

  useEffect(() => {
    if (!sheetGeo || !canvasEl.current || !hostEl.current) return;
    const c = new EditorController(canvasEl.current, sheetGeo, {
      onChange: (art) => {
        setObjects(art.objects);
        setBackgrounds(backgroundsOf(art));
        setFaces(facesOf(art));
        saver.schedule(art);
      },
      onSelection: (ids) => {
        setMenu(null);
        setBgMenu(null);
        refreshSelection(ids);
      },
      onViewport: (v) => {
        setMenu(null);
        setBgMenu(null);
        setViewport(v);
      },
      // Keep the menu (about 150 x 90 px) inside the dieline area.
      onContextMenu: (at) => setMenu({ ...c.stackState(), x: Math.max(0, Math.min(at.x, (hostEl.current?.clientWidth ?? 0) - 190)), y: Math.max(0, Math.min(at.y, (hostEl.current?.clientHeight ?? 0) - 302)) }),
      onBackgroundContextMenu: (at) => {
        setMenu(null);
        setBgMenu({ index: at.index, x: Math.max(0, Math.min(at.x, (hostEl.current?.clientWidth ?? 0) - 230)), y: Math.max(0, Math.min(at.y, (hostEl.current?.clientHeight ?? 0) - 170)) });
      },
      onHistory: setHistory,
      onError: (text) => notify.error(text),
      onBackgroundEdit: setBgEditing,
      onBackgroundSelect: setBgSelected,
      // The pointer over a panel of the dieline blinks that panel in the 3D view.
      onPanelHover: (id) => view3d.current?.focusPanel(id),
    }, designSheet);
    ctl.current = c;
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __editor: c });
    const host = hostEl.current;
    c.resize(host.clientWidth, host.clientHeight);
    let alive = true;
    let drawn = false;
    // The page keeps its skeleton until the sheet, its pictures and the background are drawn.
    void c
      .init(lastArtwork.current ?? initialArtwork)
      .then(() => (drawn = true))
      .finally(() => alive && setLoaded(true));
    const ro = new ResizeObserver(([e]) => {
      if (!e) return;
      c.resize(Math.floor(e.contentRect.width), Math.floor(e.contentRect.height));
      // In the compact layout room is short: the dieline fills what it gets, until the person zooms or moves it.
      if (refit.current || (compactPref.read() === "on" && !c.hasOwnView)) c.zoomFit();
      refit.current = false;
      setHostSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) });
    });
    ro.observe(host);
    return () => {
      alive = false;
      ro.disconnect();
      // Next keeps a page that was left and shows it again on Back, with the props of its first visit: go on with the design as it is now.
      if (drawn) lastArtwork.current = c.toArtwork();
      c.dispose();
      ctl.current = null;
      refreshSelection([]);
    };
    // initialArtwork is only the starting state.
  }, [sheetGeo]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => ctl.current?.setOverlay(overlay), [overlay, sheetGeo]);

  // The right-click menus close on any press outside them, and on Escape.
  useEffect(() => {
    if (!menu && !bgMenu) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("[role=menu]")) {
        setMenu(null);
        setBgMenu(null);
      }
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenu(null);
      setBgMenu(null);
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", esc);
    };
  }, [menu, bgMenu]);

  // ------------------------------------------------------------ keyboard
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const c = ctl.current;
      if (!c || controlUsesKey(e)) return; // typing, or a slider moved with the arrow keys
      if (document.querySelector("dialog[open]")) return; // the keys belong to the open dialog, not to the design behind it
      const mod = e.metaKey || e.ctrlKey;
      if (e.code === "Space") {
        c.spaceDown = true;
        hostEl.current?.style.setProperty("cursor", "grab");
        e.preventDefault();
      } else if ((e.key === "Escape" || e.key === "Enter") && c.isBackgroundEditing()) {
        // Enter must not also press a focused "Done" button (that would turn the editing on again).
        if (e.key === "Enter") e.preventDefault();
        c.setBackgroundEdit(false);
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void (e.shiftKey ? c.redo() : c.undo());
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        void c.redo();
      } else if (mod && e.key.toLowerCase() === "g") {
        e.preventDefault();
        if (e.shiftKey) c.ungroup();
        else c.group();
      } else if (mod && (e.key === "]" || e.key === "}")) {
        e.preventDefault();
        c.arrange(e.shiftKey ? "front" : "forward");
      } else if (mod && (e.key === "[" || e.key === "{")) {
        e.preventDefault();
        c.arrange(e.shiftKey ? "back" : "backward");
      } else if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        void c.duplicateSelected();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveNow();
      } else if (mod && e.key === "0") {
        e.preventDefault();
        c.zoomFit();
      } else if (mod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        c.zoomBy(1.25);
      } else if (mod && e.key === "-") {
        e.preventDefault();
        c.zoomBy(0.8);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        c.removeSelected();
      } else if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const d = e.shiftKey ? 10 : 1;
        const [dx, dy] = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key] ?? [0, 0];
        c.nudge(dx!, dy!);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" && ctl.current) {
        ctl.current.spaceDown = false;
        hostEl.current?.style.removeProperty("cursor");
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------ uploads and placing
  const patchJob = (id: number, patch: Partial<UploadJob>) => setJobs((all) => all.map((j) => (j.id === id ? { ...j, ...patch } : j)));

  /**
   * Upload pictures one after another, after those already on their way. Each joins "Uploads"; `put` then puts it on the box. A loader
   * shows until that is done, and a picture that fails says why and lets the next ones go on. `list`: open the Uploads tab, where they come in.
   */
  const upload = (files: File[], { put, list = false }: { put?: (a: UploadedPicture, i: number) => Promise<unknown> | undefined; list?: boolean } = {}) => {
    const { ok, problems } = checkPictures(files);
    problems.forEach((p) => notify.error(p));
    if (ok.length === 0) return;
    if (list) {
      setPickerTab("mine");
      if (compact) pickSide("uploads");
    }
    const batch = ok.map((file, i) => ({ file, job: { id: ++jobNo, name: file.name, preview: URL.createObjectURL(file), share: 0, step: "upload", place: Boolean(put), nr: i + 1, of: ok.length } satisfies UploadJob }));
    setJobs((all) => [...all, ...batch.map((b) => b.job)]);
    uploadQueue.current = uploadQueue.current.then(async () => {
      for (const [i, { file, job }] of batch.entries()) {
        try {
          let shown = 0;
          const asset = await uploadPicture(file, projectId, (share) => {
            // In steps of 5 %: each one draws the editor again.
            const next = Math.floor(share * 20) / 20;
            if (next !== shown) patchJob(job.id, { share: (shown = next) });
          });
          setAssets((all) => [asset, ...all]);
          patchJob(job.id, { step: "place", share: 1 });
          await put?.(asset, i);
        } catch (e) {
          notify.error(`${file.name}: ${(e as Error).message}`);
        } finally {
          setJobs((all) => all.filter((j) => j.id !== job.id));
          URL.revokeObjectURL(job.preview);
        }
      }
    });
  };

  /** Delete one of the user's own uploads for good. Not while it is on this box; the server also refuses while any other project uses it. */
  const deleteAsset = async (id: string, name: string) => {
    if (objects.some((o) => o.type === "image" && o.assetId === id) || backgrounds.some((b) => b.assetId === id)) {
      notify.error(`"${name}" is used on this box. Remove it from the box first.`);
      return;
    }
    if (!(await confirmAction({ title: "Do you want to delete?" }))) return;
    try {
      const res = await fetch(`/api/assets/${encodeURIComponent(id)}`, { method: "DELETE" });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Delete failed (${res.status}).`);
      setAssets((a) => a.filter((x) => x.id !== id));
    } catch (e) {
      notify.error((e as Error).message);
    }
  };

  /** New pictures: they join "Uploads". `place`: also put each on the dieline (at `at`, mm on the sheet, each one 24 px of the screen further). */
  const uploadMany = (files: File[], { place = false, at }: { place?: boolean; at?: { x: number; y: number } } = {}) => {
    const step = 24 / (viewport?.zoom ?? 1);
    upload(files, { list: true, put: place ? (a, i) => ctl.current?.addImage(a.id, a.fileName, at && { x: at.x + i * step, y: at.y + i * step }) : undefined });
  };

  const uploadBackground = (file: File) => {
    const replace = bgReplace.current ?? undefined;
    bgReplace.current = null;
    upload([file], { put: (a) => addBackground(a.id, replace) });
  };

  /** Choose another picture for the selected image. */
  const pickReplacement = () => {
    replaceOf.current = selected[0] ?? null;
    replaceInput.current?.click();
  };
  const replacePicture = (id: string, file: File) =>
    upload([file], {
      put: (a) => {
        const now = ctl.current?.getData(id);
        const old = now?.type === "image" ? assets.find((x) => x.id === now.assetId) : undefined;
        // The layer is called after its picture, unless the person gave it a name.
        const renamed = old && now?.name !== layerName(old.fileName);
        return ctl.current?.replaceImage(id, a.id, renamed ? undefined : layerName(a.fileName));
      },
    });

  const withNames = (files: File[]) => namePasted(files, [...assets.map((a) => a.fileName), ...jobs.map((j) => j.name)]);

  /** A picture pasted anywhere on the page: uploaded and put on the dieline. Text pasted into a field stays with the field, and an open dialog keeps its keys. */
  const onPaste = useEffectEvent((e: ClipboardEvent) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (!loaded || files.length === 0 || document.querySelector("dialog[open]")) return;
    if (isTyping(e.target) && e.clipboardData?.getData("text/plain")) return;
    e.preventDefault();
    uploadMany(withNames(files), { place: true });
  });
  useEffect(() => {
    // Keys held down paste again and again: only the first one counts.
    let repeating = false;
    const key = (e: KeyboardEvent) => (repeating = e.type === "keydown" && e.repeat);
    const paste = (e: ClipboardEvent) => {
      if (!repeating) onPaste(e);
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", key, true);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      window.removeEventListener("paste", paste);
    };
  }, []);

  /** Put a picture on the dieline: an upload directly, a library picture after its private copy is made. */
  const place = async (d: Dragged, at?: { x: number; y: number }) => {
    try {
      if (d.kind === "asset") return void (await ctl.current?.addImage(d.id, d.name, at));
      const res = await fetch("/api/assets/from-library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ artworkId: d.id, projectId }) });
      const json = (await res.json().catch(() => ({}))) as { asset?: Asset; error?: string };
      if (!res.ok || !json.asset) throw new Error(json.error ?? `Could not use this picture (${res.status}).`);
      await ctl.current?.addImage(json.asset.id, d.name, at);
    } catch (e) {
      notify.error((e as Error).message);
    }
  };

  /** Put a picture on top of the background stack. The first one fills the box; later ones start smaller (fit inside, 60 %) so the ones below still show. */
  const addBackground = async (assetId: string, replace?: number) => {
    // Replace: only the image changes; fit, size, place, repeat and opacity of that background stay.
    if (replace !== undefined) {
      await ctl.current?.patchBackground(replace, { assetId });
      ctl.current?.selectBackground(replace);
      ctl.current?.setBackgroundEdit(true);
      return;
    }
    const first = backgrounds.length === 0;
    await ctl.current?.addBackground({ assetId, fit: first ? "cover" : "contain", scale: first ? 1 : 0.6, dx: 0, dy: 0, opacity: 1 });
  };

  /** A ready-made background picture: its private copy is made first, like for any library picture, then it joins the stack. */
  const pickLibraryBackground = async (pictureId: string, replace?: number) => {
    try {
      const res = await fetch("/api/assets/from-library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ artworkId: pictureId, projectId }) });
      const json = (await res.json().catch(() => ({}))) as { asset?: Asset; error?: string };
      if (!res.ok || !json.asset) throw new Error(json.error ?? `Could not use this picture (${res.status}).`);
      const copy = json.asset;
      setLibNames((n) => ({ ...n, [copy.id]: copy.fileName }));
      await addBackground(copy.id, replace);
    } catch (e) {
      notify.error((e as Error).message);
    }
  };

  const dropOnCanvas = (e: React.DragEvent) => {
    e.preventDefault();
    setDropping(false);
    const rect = e.currentTarget.getBoundingClientRect();
    // The place on the sheet, taken now: the dieline can move under the pointer before the picture is there (the Uploads panel opens, a zoom).
    const at = ctl.current?.sceneAt(e.clientX - rect.left, e.clientY - rect.top);
    if (!at) return;
    const d = readDragged(e.dataTransfer);
    if (d) return void place(d, at);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) return uploadMany(withNames(files), { place: true, at });
    const url = webPictureUrl(e.dataTransfer.getData("text/html"));
    if (url) void dropWebPicture(url, at);
  };

  /** A picture dragged from another website, when the browser gives only its address. */
  const dropWebPicture = async (url: string, at: { x: number; y: number }) => {
    const id = ++jobNo;
    setJobs((all) => [...all, { id, name: "picture", preview: url, share: 0, step: "upload", place: true, nr: 1, of: 1 }]);
    try {
      uploadMany(withNames([await webPicture(url)]), { place: true, at });
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      setJobs((all) => all.filter((j) => j.id !== id));
    }
  };

  // Files let go beside the dieline: the browser would leave this page and open them. Nothing happens instead.
  useEffect(() => {
    const guard = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer || !hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", guard);
    window.addEventListener("drop", guard);
    return () => {
      window.removeEventListener("dragover", guard);
      window.removeEventListener("drop", guard);
    };
  }, []);

  const togglePan = () => {
    const next = !panMode;
    setPanMode(next);
    ctl.current?.setPanMode(next);
  };

  if (!geo) {
    return <p className="p-8 text-destructive">This project&apos;s box parameters no longer produce a valid dieline. Open the project settings and fix them first.</p>;
  }

  const c = ctl.current;
  const faceColors: FaceColors = {
    panels: geo.foldTree.panels,
    colors: faces,
    covered: backgrounds.length > 0,
    onPick: (ids, color) => ctl.current?.setFaces(ids, color),
    onTarget: (id) => ctl.current?.chooseFace(id),
  };
  const layers = [...objects].reverse(); // top first
  // Grouping, from the saved data of the chosen objects: groupable when they are not already exactly one group.
  const chosen = objects.filter((o) => selected.includes(o.id));
  const canGroup = chosen.length > 1 && new Set(chosen.map((o) => o.groupId ?? `single:${o.id}`)).size > 1;
  const canUngroup = chosen.some((o) => o.groupId);
  // Nothing is said when all is saved; only unsaved, saving and failed states show a note.
  const saveLabel = { saved: "", dirty: "Unsaved changes", saving: "Saving…", error: "Not saved" }[saveState];

  /** The layouts of the boxes in the 3D view: under the properties, or a tab of its own in the compact layout. */
  const layoutList = (onPick: (id: string | null) => void) => <LayoutPicker layouts={layouts} layoutId={layoutId} onPick={onPick} hidden={hiddenLayouts} first={firstLayout} onShown={embedded ? undefined : showLayouts} onFirst={makeFirst} />;
  const hasLayouts = foldable && layouts.length > 0;
  /** What the box is made of: under the properties, or a tab of its own in the compact layout. */
  const materialPanel = materialTypes.length > 0 ? <MaterialPanel types={materialTypes} value={made} board={board} split={hardBoards} onPick={pickMaterial} onThickness={setThickness} onPattern={(pattern) => changeMaterial({ ...made, pattern })} /> : null;
  /** What is selected and its settings, and the box background: the right bar, or a tab on the left in the compact layout. */
  const properties = (
    <PropertiesPanel
      fill={compact}
      add={{ count: objects.length, uploading, onAdd: (kind) => void c?.add(kind), onAddPicture: () => fileInput.current?.click() }}
      object={selectedData}
      selectionCount={selected.length}
      onPatch={(p) => selected[0] && void c?.update(selected[0], p)}
      onPreviewOpacity={(v) => selected[0] && c?.previewOpacity({ id: selected[0] }, v)}
      onAlign={(m) => c?.align(m)}
      multi={{
        count: selected.length,
        canGroup,
        canUngroup,
        onGroup: () => c?.group(),
        onUngroup: () => c?.ungroup(),
        onAlign: (m, to) => c?.align(m, to),
        onDistribute: (axis) => c?.distribute(axis),
        onScale: (f) => c?.scaleSelection(f),
        onRotate: (d) => c?.rotateSelection(d),
      }}
      onLock={(locked) => selected[0] && c?.setLocked(selected[0], locked)}
      onReplacePicture={pickReplacement}
      uploading={uploading}
      background={{
        layers: backgrounds,
        selected: bgSelected,
        max: MAX_BACKGROUNDS,
        onSelect: (i) => c?.selectBackground(i),
        onRemove: (i) => void c?.removeBackground(i),
        onMove: (i, d) => c?.moveBackground(i, d),
        assets,
        names: { ...Object.fromEntries(assets.map((a) => [a.id, a.fileName])), ...libNames },
        library: backgroundLibrary,
        uploading,
        onPatch: (i, p) => void c?.patchBackground(i, p),
        onPreviewOpacity: (i, v) => c?.previewOpacity({ background: i }, v),
        onPick: (assetId, replace) => addBackground(assetId, replace),
        onPickLibrary: (id, _name, replace) => pickLibraryBackground(id, replace),
        editing: bgEditing,
        soft: overlay.softBackground,
        onToggleEdit: () => ctl.current?.setBackgroundEdit(!ctl.current.isBackgroundEditing()),
        onUpload: (replace) => {
          bgReplace.current = replace ?? null;
          bgFileInput.current?.click();
        },
        onDeleteAsset: (id, name) => void deleteAsset(id, name),
      }}
    />
  );

  return (
    <div className={`grid h-screen grid-rows-[48px_1fr] overflow-hidden bg-background ${compact ? "grid-cols-[minmax(0,1fr)]" : ""}`}>
      <EditorSkeletonOverlay show={!loaded} />
      {/* Top bar */}
      <header data-compact={compact || undefined} className="group/bar flex items-center gap-1 border-b px-2">
        {embedded ? null : (
          <>
        <Link href="/" aria-label={`${site.name} home`} className="mr-1 grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground group-data-compact/bar:max-lg:hidden">
          <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden><path d="M12 3 3 7.5v9L12 21l9-4.5v-9L12 3Z" /><path d="M3 7.5 12 12l9-4.5M12 12v9" /></svg>
        </Link>
        <Link href={`/projects/${projectId}`} title={`Back to the dieline page of ${project.saved}`} className="rounded-md px-2 py-1 text-sm hover:bg-muted">
          ← <span className="font-medium group-data-compact/bar:max-xl:sr-only">Back to dieline page</span>
        </Link>
        <ProjectMenu
          compact
          name={project.name}
          onName={project.type}
          onNameDone={project.keep}
          onNameCancel={project.cancel}
          projectId={projectId}
          canSave
          saving={saveState === "saving"}
          save={saveNow}
          onSaveAs={() => {
            setSaveAsOpen(true);
            saveAsDialog.current?.showModal();
          }}
          beforeLeave={beforeLeave}
          beforeDelete={() => saver.dispose()}
        />
        <SaveAsDialog dlg={saveAsDialog} open={saveAsOpen} onOpenChange={setSaveAsOpen} name={copyName(project.saved)} options={saveOptions} note="Makes a copy of this design as a new template and opens it. The template you are in keeps its design too." onSaveAs={saveAs} />
          </>
        )}
        <div className="mx-1 h-5 w-px bg-border group-data-compact/bar:max-[56rem]:hidden" />
        <ToolButton label="Add text" onClick={() => void c?.add("text")}><Type className="size-4" /></ToolButton>
        <ToolButton label="Add rectangle" onClick={() => void c?.add("rect")}><Square className="size-4" /></ToolButton>
        <ToolButton label="Add ellipse" onClick={() => void c?.add("ellipse")}><Circle className="size-4" /></ToolButton>
        <ToolButton label="Add line" onClick={() => void c?.add("line")}><Slash className="size-4" /></ToolButton>
        <ToolButton label="Upload pictures (PNG or JPEG, max 10 MB each), or paste one with Ctrl/Cmd+V" disabled={uploading} onClick={() => fileInput.current?.click()}>
          {uploading ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
        </ToolButton>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept="image/png,image/jpeg"
          className="hidden"
          onChange={(e) => {
            const f = Array.from(e.target.files ?? []);
            e.target.value = "";
            // One picture goes straight onto the dieline; several are added to Uploads to be dragged from there.
            if (f.length) uploadMany(f, { place: f.length === 1 });
          }}
        />
        <input
          ref={bgFileInput}
          type="file"
          accept="image/png,image/jpeg"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) uploadBackground(f);
          }}
        />
        <input
          ref={replaceInput}
          type="file"
          accept="image/png,image/jpeg"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f && replaceOf.current) replacePicture(replaceOf.current, f);
          }}
        />
        <div className="mx-1 h-5 w-px bg-border group-data-compact/bar:max-[56rem]:hidden" />
        <ToolButton label="Undo (Ctrl/Cmd+Z)" disabled={!history.canUndo} onClick={() => void c?.undo()}><Undo2 className="size-4" /></ToolButton>
        <ToolButton label="Redo (Shift+Ctrl/Cmd+Z)" disabled={!history.canRedo} onClick={() => void c?.redo()}><Redo2 className="size-4" /></ToolButton>
        <ToolButton label="Duplicate (Ctrl/Cmd+D)" disabled={!selected.length} onClick={() => void c?.duplicateSelected()}><Copy className="size-4" /></ToolButton>
        <ToolButton label="Delete (Del)" disabled={!selected.length} onClick={() => c?.removeSelected()}><Trash2 className="size-4" /></ToolButton>
        <div className="mx-1 h-5 w-px bg-border group-data-compact/bar:max-[56rem]:hidden" />
        {foldable ? (
          <ToolButton label={show3d ? "Hide 3D preview" : "Show 3D preview"} active={show3d} onClick={() => setShow3d((v) => !v)}>
            <Box className="size-4" /> 3D
          </ToolButton>
        ) : null}
        <label title="For small screens: uploads, artwork, background and layers in one bar on the left" className="ml-2 flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs select-none hover:bg-muted">
          <input
            type="checkbox"
            className="size-3.5 cursor-pointer accent-foreground"
            checked={compact}
            onChange={(e) => {
              const on = e.target.checked;
              changeSides(() => compactPref.write(on ? "on" : "off"));
            }}
          />{" "}
          Compact
        </label>
        <div className="ml-auto flex items-center gap-2 group-data-compact/bar:max-[56rem]:gap-1">
          {/* On a narrow screen in the compact layout these two make room for the rest: the menu has Delete, the preview box has Open. */}
          {embedded ? null : (
            <span className="contents group-data-compact/bar:max-[56rem]:hidden">
              <DeleteProjectButton projectId={projectId} name={project.saved} beforeDelete={() => saver.dispose()} />
            </span>
          )}
          {previewLink ? (
            <>
              <PreviewModalButton path={previewLink.path} active={previewLink.active} beforeOpen={async () => { await layoutSave.current; await saver.settle(ctl.current?.toArtwork()).catch(() => undefined); }} />
              <PreviewLinkButton path={previewLink.path} active={previewLink.active} />
              <span className="contents group-data-compact/bar:max-[56rem]:hidden">
                <PreviewOpenButton path={previewLink.path} active={previewLink.active} />
              </span>
            </>
          ) : null}
          <button type="button" onClick={() => setShowExport(true)} className="flex h-8 items-center gap-1 rounded-md border px-3 text-xs font-medium group-data-compact/bar:max-lg:px-2 hover:bg-muted">
            <Download className="size-3.5" /> <span className="group-data-compact/bar:max-xl:sr-only">Export</span>
          </button>
          {/* Empty when all is saved: then it is out of the row (sr-only), so Export, Save and the profile icon keep the same gaps. */}
          {/* The state is said on the button itself (Save / Saving…); screen readers still hear it here. A failed save also shows an error message. */}
          <span className="sr-only" aria-live="polite">{saveLabel}</span>
          <button type="button" onClick={saveNow} disabled={saveState === "saving"} className="h-8 min-w-[4.5rem] rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/80 disabled:cursor-wait disabled:opacity-80">{saveState === "saving" ? "Saving…" : "Save"}</button>
          {viewer && !embedded ? <UserMenuClient name={viewer.name} email={viewer.email} image={viewer.image} /> : null}
        </div>
      </header>

      <div
        ref={gridEl}
        className="grid min-h-0"
        style={{
          gridTemplateColumns: threeVisible ? `${leftW}px minmax(0,1fr) ${expanded && show3d ? openW : 0}px${right}` : `${leftW}px minmax(0,1fr)${right}`,
          transition: animating || sliding ? `grid-template-columns ${animating ? THREE_MS : SIDE_MS}ms cubic-bezier(0.22, 1, 0.36, 1)` : undefined,
        }}
      >
        {/* Left: layers + uploads; in the compact layout the properties too, one at a time */}
        <aside className={`grid min-h-0 grid-rows-[minmax(0,1fr)] border-r ${compact ? "overflow-hidden" : ""}`} style={{ gridTemplateColumns: compact ? `${RAIL_W - 1}px minmax(0,1fr)` : "minmax(0,1fr)" }}>
          {compact ? <CompactRail tabs={SIDE_TABS.filter((t) => (t !== "layouts" || hasLayouts) && (t !== "material" || materialPanel !== null))} tab={sideTab} open={sideOpen} selected={selected.length} onPick={pickSide} onOpen={openSide} /> : null}
          {/* Compact: always as wide as when it is open and held at the right edge, so it slides out under the tabs instead of being squeezed. */}
          <div ref={leftEl} className={`flex min-h-0 min-w-0 flex-col ${compact ? "justify-self-end border-l" : ""} ${compact && !sideOpen && !sliding ? "invisible" : ""}`} style={{ "--artwork-h": `${splitPct}%`, width: compact ? COMPACT_W - RAIL_W : undefined } as React.CSSProperties}>
            <div className={sideClass("layers")} {...sideRole("layers")}>
              {compact ? null : <h2 className="border-b px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Layers</h2>}
              <Still still={sliding}>
                <LayerList
                  layers={layers}
                  selected={selected}
                  onSelect={(id) => c?.select([id])}
                  onVisible={(id, visible) => void c?.update(id, { visible })}
                  onLock={(id, locked) => c?.setLocked(id, locked)}
                  onStep={(id, delta) => c?.reorder(id, delta)}
                  onMoveTo={(id, index) => c?.moveTo(id, index)}
                  onRename={(id, name) => c?.rename(id, name)}
                />
              </Still>
            </div>
            {/* Drag this edge to give the layers or the artwork list more room (arrow keys too; double-click resets). */}
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize the layers and the artwork list"
              aria-valuemin={SPLIT_MIN}
              aria-valuemax={SPLIT_MAX}
              aria-valuenow={splitPct}
              tabIndex={0}
              className={`group relative z-10 h-0 shrink-0 outline-none ${compact ? "hidden" : ""}`}
              onKeyDown={(e) => {
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                saveSplit(splitPct + (e.key === "ArrowUp" ? 3 : -3));
              }}
            >
              <div
                className="absolute inset-x-0 -top-1.5 h-3 cursor-row-resize touch-none"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const r = e.currentTarget.getBoundingClientRect();
                  dragSplit.current = { grab: r.top + r.height / 2 - e.clientY, frame: null, pct: splitPct };
                }}
                onPointerMove={(e) => {
                  const d = dragSplit.current;
                  const box = leftEl.current?.getBoundingClientRect();
                  if (!d || !box || box.height <= 0 || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  // Smooth: no rounding and no React render while dragging; the height is a CSS variable set once per frame.
                  d.pct = clampSplit(((box.bottom - (e.clientY + d.grab)) / box.height) * 100);
                  if (d.frame === null) {
                    d.frame = requestAnimationFrame(() => {
                      d.frame = null;
                      leftEl.current?.style.setProperty("--artwork-h", `${d.pct}%`);
                    });
                  }
                }}
                onPointerUp={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
                  const d = dragSplit.current;
                  dragSplit.current = null;
                  if (!d) return;
                  if (d.frame !== null) cancelAnimationFrame(d.frame);
                  leftEl.current?.style.setProperty("--artwork-h", `${d.pct}%`);
                  saveSplit(d.pct);
                }}
                onPointerCancel={() => {
                  const d = dragSplit.current;
                  dragSplit.current = null;
                  if (d?.frame != null) cancelAnimationFrame(d.frame);
                  leftEl.current?.style.setProperty("--artwork-h", `${splitPct}%`);
                }}
                onDoubleClick={() => saveSplit(SPLIT_DEFAULT)}
              >
                <span aria-hidden className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border transition-shadow duration-150 group-hover:shadow-[0_0_3px_rgba(59,130,246,0.35)] group-focus-visible:shadow-[0_0_3px_rgba(59,130,246,0.35)] group-active:shadow-[0_0_4px_1px_rgba(59,130,246,0.5)]" />
                <span aria-hidden className="absolute top-1/2 left-1/2 flex h-3 w-12 -translate-x-1/2 -translate-y-1/2 flex-row items-center justify-center gap-1 rounded-full border bg-background shadow-sm group-hover:shadow-[0_0_4px_rgba(59,130,246,0.35)] group-focus-visible:shadow-[0_0_4px_rgba(59,130,246,0.35)]">
                  <span className="size-[3px] rounded-full bg-muted-foreground/70" />
                  <span className="size-[3px] rounded-full bg-muted-foreground/70" />
                  <span className="size-[3px] rounded-full bg-muted-foreground/70" />
                </span>
              </div>
            </div>
            <div className={sideClass("uploads")} {...sideRole("uploads")}>
              <Still still={sliding}>
                <ArtworkPicker fill={compact} assets={assets} library={artworkLibrary} favoriteIds={favoriteIds} tab={pickerTab} onTab={setPickerTab} jobs={jobs} onUploadFiles={(f) => uploadMany(f)} onPlace={(d) => void place(d)} onDelete={(id, name) => void deleteAsset(id, name)} />
              </Still>
            </div>
            {compact ? (
              <div className={sideTab === "properties" ? "min-h-0 flex-1 overflow-auto" : "hidden"} {...sideRole("properties")}>
                <Still still={sliding}>{properties}</Still>
              </div>
            ) : null}
            {compact && materialPanel ? (
              <div className={sideTab === "material" ? "min-h-0 flex-1 overflow-auto [&>section]:border-t-0" : "hidden"} {...sideRole("material")}>
                <Still still={sliding}>{materialPanel}</Still>
              </div>
            ) : null}
            {compact && hasLayouts ? (
              <div className={sideTab === "layouts" ? "min-h-0 flex-1 overflow-auto [&>section]:border-t-0" : "hidden"} {...sideRole("layouts")}>
                {/* A layout is only seen in the 3D view, so picking one opens it. */}
                {layoutList((id) => {
                  setLayoutId(id);
                  setShow3d(true);
                })}
              </div>
            ) : null}
          </div>
        </aside>

        {/* Centre: rulers + canvas */}
        <div className="grid min-h-0 min-w-0" style={{ gridTemplateColumns: `${RULER_SIZE}px 1fr`, gridTemplateRows: `${RULER_SIZE}px 1fr` }}>
          <div className="border-b border-r bg-[#f6f6f4]" />
          <div className="min-w-0 border-b"><Ruler orientation="horizontal" viewport={viewport} zero={designSheet?.zero.x} /></div>
          <div className="min-h-0 border-r"><Ruler orientation="vertical" viewport={viewport} zero={designSheet?.zero.y} /></div>
          <div
            ref={hostEl}
            className={`relative min-h-0 min-w-0 overflow-hidden ${dropping ? "ring-2 ring-inset ring-primary" : ""}`}
            data-testid="editor-canvas-host"
            onDragOver={(e) => { if (canDrop(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setDropping(true); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false); }}
            onDrop={dropOnCanvas}
          >
            <canvas ref={canvasEl} />
            {menu && selected.length ? (
              <div
                role="menu"
                aria-label="Artwork options"
                className="absolute z-20 min-w-36 rounded-lg border bg-background p-1 text-sm shadow-lg"
                style={{ left: menu.x, top: menu.y }}
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => { if (e.key === "Escape") setMenu(null); }}
              >
                {(
                  [
                    ["Bring to front", "Ctrl/Cmd+Shift+]", ArrowUpToLine, "front", menu.atTop],
                    ["Bring forward", "Ctrl/Cmd+]", ChevronUp, "forward", menu.atTop],
                    ["Send backward", "Ctrl/Cmd+[", ChevronDown, "backward", menu.atBottom],
                    ["Send to back", "Ctrl/Cmd+Shift+[", ArrowDownToLine, "back", menu.atBottom],
                  ] as const
                ).map(([label, keys, Icon, mode, off], i) => (
                  <button key={mode} type="button" role="menuitem" autoFocus={i === 0 && !off} disabled={off} title={`${label} (${keys})`} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-40 disabled:hover:bg-transparent" onClick={() => { setMenu(null); c?.arrange(mode); }}>
                    <Icon className="size-4" aria-hidden /> {label}
                  </button>
                ))}
                <div role="separator" className="my-1 h-px bg-border" />
                {selectedData?.type === "image" ? (
                  <button type="button" role="menuitem" disabled={selectedData.locked || uploading} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-40 disabled:hover:bg-transparent" onClick={() => { setMenu(null); pickReplacement(); }}>
                    <Replace className="size-4" aria-hidden /> Replace picture
                  </button>
                ) : null}
                {canGroup ? (
                  <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none" onClick={() => { setMenu(null); c?.group(); }}>
                    <Group className="size-4" aria-hidden /> Group
                  </button>
                ) : null}
                {canUngroup ? (
                  <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none" onClick={() => { setMenu(null); c?.ungroup(); }}>
                    <Ungroup className="size-4" aria-hidden /> Ungroup
                  </button>
                ) : null}
                <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none" onClick={() => { setMenu(null); void c?.duplicateSelected(); }}>
                  <Copy className="size-4" aria-hidden /> Duplicate
                </button>
                <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10 focus-visible:outline-none" onClick={() => { setMenu(null); c?.removeSelected(); }}>
                  <Trash2 className="size-4" aria-hidden /> Remove
                </button>
              </div>
            ) : null}
            {bgMenu && backgrounds[bgMenu.index] ? (
              <div
                role="menu"
                aria-label="Background picture options"
                className="absolute z-20 min-w-48 whitespace-nowrap rounded-lg border bg-background p-1 text-sm shadow-lg"
                style={{ left: bgMenu.x, top: bgMenu.y }}
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => { if (e.key === "Escape") setBgMenu(null); }}
              >
                {(
                  [
                    // While the picture is being moved and resized, "Done" comes first (it ends that); otherwise the way in.
                    bgEditing ? (["Done", Check, false, "done"] as const) : (["Move and resize", Move, false, "edit"] as const),
                    ["Bring forward", ChevronUp, bgMenu.index >= backgrounds.length - 1, "up"],
                    ["Send backward", ChevronDown, bgMenu.index <= 0, "down"],
                  ] as const
                ).map(([label, Icon, off, what], i) => (
                  <button key={label} type="button" role="menuitem" autoFocus={i === 0} disabled={off} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-40 disabled:hover:bg-transparent" onClick={() => { setBgMenu(null); bgAction(what, bgMenu.index); }}>
                    <Icon className="size-4" aria-hidden /> {label}
                  </button>
                ))}
                <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10 focus-visible:outline-none" onClick={() => { setBgMenu(null); bgAction("remove", bgMenu.index); }}>
                  <Trash2 className="size-4" aria-hidden /> Remove background image
                </button>
              </div>
            ) : null}
            <UploadNote jobs={jobs} />
            <CanvasBar viewport={viewport} overlay={overlay} onOverlay={setOverlay} onBy={(f) => c?.zoomBy(f)} onFit={() => c?.zoomFit()} panMode={panMode} onPan={togglePan} faces={faceColors} maxWidth={hostSize.w - 16} />
          </div>
        </div>

        {threeVisible ? (
          <section className="relative min-h-0 min-w-0" aria-label="3D preview" aria-hidden={!show3d}>
            {/* Drag this edge to give the dieline or the 3D view more room (arrow keys too; double-click resets). */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the dieline and 3D view"
              aria-valuemin={MIN_3D}
              aria-valuenow={threeW ?? undefined}
              tabIndex={0}
              className={`group absolute inset-y-0 -left-1.5 z-20 w-3 cursor-col-resize touch-none outline-none ${show3d && expanded && !animating ? "" : "pointer-events-none invisible"}`}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const box = gridEl.current?.getBoundingClientRect();
                if (!box) return;
                draggedW.current = clampThreeW(box.right - rightW - e.clientX);
                setThreeW(draggedW.current);
              }}
              onPointerUp={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
                if (draggedW.current !== null) saveThreeW(draggedW.current);
                draggedW.current = null;
              }}
              onDoubleClick={() => saveThreeW(null)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const now = threeW ?? sectionWidth(e.currentTarget);
                saveThreeW(clampThreeW(now + (e.key === "ArrowLeft" ? 24 : -24)));
              }}
            >
              {/* Always visible and always the same shape: hover, keyboard focus and dragging only add a soft blue glow. */}
              <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border transition-shadow duration-150 group-hover:shadow-[0_0_3px_rgba(59,130,246,0.35)] group-focus-visible:shadow-[0_0_3px_rgba(59,130,246,0.35)] group-active:shadow-[0_0_4px_1px_rgba(59,130,246,0.5)]" />
              <span aria-hidden className="absolute top-1/2 left-1/2 flex h-12 w-3 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-1 rounded-full border bg-background shadow-sm transition-shadow duration-150 group-hover:shadow-[0_0_4px_rgba(59,130,246,0.35)] group-focus-visible:shadow-[0_0_4px_rgba(59,130,246,0.35)] group-active:shadow-[0_0_5px_1px_rgba(59,130,246,0.5)]">
                <span className="size-[3px] rounded-full bg-muted-foreground/70" />
                <span className="size-[3px] rounded-full bg-muted-foreground/70" />
                <span className="size-[3px] rounded-full bg-muted-foreground/70" />
              </span>
            </div>
            {/* Clipped drawer: the preview keeps its full width while the column grows, so it slides in instead of being squeezed (no re-layout of the 3D canvas per frame). */}
            <div className={`absolute inset-0 overflow-hidden border-l transition-opacity motion-reduce:transition-none ${animating ? "duration-300" : "duration-0"} ${show3d && expanded ? "opacity-100" : "opacity-0"}`}>
              <div className="absolute inset-y-0 right-0" style={{ width: openW }}>
                <Preview3D initialView={initialView} geo={geo} rigid={rigid} artwork={artworkForPreview} material={made.typeId} pattern={made.pattern} settings={threeD} onSettings={updateThreeD} viewRef={view3d} watermark={watermark} projectId={projectId} layouts={layouts} layoutId={layoutId} onLayoutId={setLayoutId} hasSharedPage={!embedded} beforeCapture={() => saveAll().catch(() => undefined)} onPanelHover={(id) => ctl.current?.setHighlight(id)} />
              </div>
            </div>
          </section>
        ) : null}

        {/* Right: artwork settings and background (in the compact layout they are a tab on the left) */}
        {compact ? null : (
          <aside aria-label="Artwork and background" className="min-h-0 overflow-auto border-l">
            {properties}
            {materialPanel}
            {threeVisible && hasLayouts ? layoutList(setLayoutId) : null}
          </aside>
        )}
      </div>
      {showExport ? (
        <ExportDialog
          overlay={overlay}
          projectId={projectId}
          name={project.saved}
          geo={geo}
          getArtwork={() => ctl.current?.toArtwork() ?? { objects, backgrounds }}
          boardColor={threeD.outsideColor ?? "#ffffff"}
          flushSave={saveAll}
          watermark={watermark}
          getGlb={async () => {
            if (!view3d.current) {
              setShow3d(true);
              for (let i = 0; i < 40 && !view3d.current; i++) await new Promise((r) => setTimeout(r, 100));
              await new Promise((r) => setTimeout(r, 800)); // let the artwork texture render
            }
            if (!view3d.current) throw new Error("The 3D preview could not be opened.");
            return view3d.current.exportGlb(watermark);
          }}
          onClose={() => setShowExport(false)}
        />
      ) : null}
    </div>
  );
}
