"use client";

import { useActionState, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Box, CircleAlert, CircleEllipsis, Ruler, type LucideIcon } from "lucide-react";
import { ParamValidationError, applyWindows, type WatermarkSpec, type WindowSpec, creaseSizesOf, scaleImportedPaths, getGenerator, type DielineGeometry, type FlatDieline, type FoldSetup, type ParamDescriptor, type ParamGroup } from "@packaging/dieline-engine";
import type { FlatDielineData, SheetPiece } from "@packaging/svg-import";
import { STYLE, dielineViewBox, outlinePathD, renderDielineSvg } from "@packaging/render-svg";
import { notify } from "@/lib/notify";
import type { ViewSettings } from "@/lib/view-settings";
import { svgDataUrl } from "@/lib/dieline-preview";
import { pathData } from "@/lib/template-import";
import { createProject, createProjectDraft, listProjectsOfTemplate, saveProjectAs, updateProject, type DesignState, type SavedOfTemplate } from "@/app/(app)/projects/actions";
import { SaveChoiceDialog } from "./save-choice-dialog";
import type { CartonViewHandle } from "@/components/viewer3d/carton-view";
import { panelAt, panelShapes } from "@/lib/panel-hit";
import { computeParamPanels, type ParamPanels } from "@/lib/param-panels";
import { MERGED_VIEW, withViewTab, type ViewTab } from "@/lib/view-tab";
import { rigidBoxOf, rigidStops } from "@/lib/rigid-box";
import { PIECE_LOOK, linesPath, sheetDrawings } from "@/lib/split-view";
import { importedGenerator, splitSheet, splitSizes } from "@/lib/split-sheet";
import type { ProjectMaterial } from "@/lib/material-choice";
import { tellProjectMaterial, useSavedMaterial } from "@/lib/project-material";
import { DielineInfo } from "./dieline-info";
import { boxSizes, dielineStats, fmtSize } from "./info-math";
import { DielineTopBar } from "./dieline-top-bar";
import { WindowEditor } from "./window-editor";
import { SWAP_EASE, SWAP_MS, SkeletonOverlay, SwapIn, ViewSkeleton, useViewSwitch } from "./view-switch";
import { MiniSheet } from "./mini-sheet";
import { MergedView, PieceList } from "./split-views";
import { DEFAULT_WATERMARK } from "./sheet-watermark";
import type { AdminTemplateLinks } from "@/server/admin";
import type { SaveAsOptions } from "@/server/projects";
import { TemplatePicker } from "./template-picker";
import { MaterialInfoButton } from "./material-info";
import { MaterialPicker, ParamField, ThicknessField } from "./settings-fields";
import { DIELINE_TOGGLES, SheetCanvas, type ViewToggles } from "./sheet-canvas";
import { DOWNLOAD_FORMATS, FormatCard, FoldPreview, type DownloadFormat } from "./side-cards";
import { PatternPicker } from "./pattern-picker";
import { materialsFor, openingMaterial, openingPaper, readMaterial, toDisplay, withUnitLabels, WRAP_PAPERS, type MaterialChoice, type Unit } from "./units";

type Values = Record<string, string>;
type Mode = { kind: "create"; presetId: string } | { kind: "edit"; projectId: string };

interface Props {
  mode: Mode;
  generatorId: string;
  /** For an imported (SVG) template: its lines, so the generator can be rebuilt here. */
  imported?: { templateId: string; flat: FlatDielineData; fold?: FoldSetup | null; /** Split template: its separate pieces. */ pieces?: SheetPiece[] | null; /** Its 3D as the admin set it up. */ assembly?: FoldSetup | null };
  /** Camera and fold amount the 3D preview starts with (set per template by an admin). */
  initialView?: ViewSettings | null;
  /** The tab to open (from the `?view=` query, so a reload keeps it). */
  initialTab?: ViewTab;
  /** Split templates: open the Merged view. */
  initialMerged?: boolean;
  title: string;
  description: string;
  initialName: string;
  initialParams: Record<string, unknown>;
  /** Template-starting dimension values. They remain active while their empty fields show as defaults. */
  initialSizeDefaults?: Record<string, unknown>;
  /** The board a saved project was made with (absent: read from its thickness). */
  initialMaterial?: MaterialChoice | null;
  /** Template id shown as "Model ID" in the info tab. */
  modelId: string;
  /** The watermark on the sheet and in downloads; null = none. Absent = the default look on screen only. */
  watermark?: WatermarkSpec | null;
  /** The signed-in visitor (profile icon in the header); null/absent = signed out. */
  viewer?: { name: string; email: string; image: string | null } | null;
  /** The visitor's own categories and tags for "Save as" (absent or empty lists = nothing to choose). */
  saveOptions?: SaveAsOptions | null;
  /** The edit page of the template and the page it came from. The server gives them to super admins only. */
  adminLinks?: AdminTemplateLinks | null;
  /** Window holes the project already has. */
  initialWindows?: readonly WindowSpec[];
}

type TabId = "dielines" | "basic" | "info" | "more";

const IDLE: DesignState = { ok: false, message: null, issues: [] };

/** Turn form strings into engine input: empty optional numbers are omitted (engine default). */
function toInput(params: readonly ParamDescriptor[], values: Values): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const p of params) {
    if (p.showWhen && values[p.showWhen.key] !== p.showWhen.equals) continue;
    const raw = (values[p.key] ?? "").trim();
    if (raw === "") continue;
    out[p.key] = p.kind === "number" ? Number(raw) : raw;
  }
  return out;
}

/** Save over a project, and tell its online design page (kept, or open in another tab) what it is made of now. */
async function saveOver(prev: DesignState, fd: FormData): Promise<DesignState> {
  const r = await updateProject(prev, fd);
  const material = readMaterial(String(fd.get("material") ?? ""));
  if (r.ok && material) {
    const paper = WRAP_PAPERS.some((t) => t.grades.some((g) => g.id === material.gradeId));
    const { thickness } = JSON.parse(String(fd.get("params"))) as { thickness?: unknown };
    tellProjectMaterial(String(fd.get("projectId")), { typeId: material.typeId, gradeId: material.gradeId, pattern: String(fd.get("pattern") ?? "") || null, thickness: !paper && typeof thickness === "number" ? thickness : null });
  }
  return r;
}

type Result = { geo: DielineGeometry; issues: null; error: null } | { geo: null; issues: { path: string; message: string }[]; error: string | null };

const fileBase = (name: string) => name.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 80) || "dieline";

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** How long the sidebars take to close or open (Split tab); the slow views are built after it, so the motion is not interrupted. Matches `duration-500` on the grid. */
const SIDEBAR_MS = 520;

export function DielineWorkspace({ mode, generatorId, imported, initialView = null, initialTab = "dieline", initialMerged = false, title, description, initialName, initialParams, initialSizeDefaults, initialMaterial = null, modelId, watermark, viewer = null, saveOptions = null, adminLinks = null, initialWindows = [] }: Props) {
  const router = useRouter();
  const gen = useMemo(() => (imported ? importedGenerator(imported) : getGenerator(generatorId)), [generatorId, imported]);
  const [values, setValues] = useState<Values>(() =>
    Object.fromEntries(
      gen.params.map((p) => {
        const initial = initialParams[p.key];
        const defaultValue = initialSizeDefaults?.[p.key];
        // On a fresh template, dimensions begin as empty inputs with their template values shown as placeholders.
        const isTemplateDefault = mode.kind === "create" && p.group === "Dimensions" && p.kind === "number" && initial !== undefined && initial === defaultValue;
        // Boxes in separate pieces have no size mode of their own to start with.
        if (initial === undefined && p.kind === "enum" && imported?.pieces) return [p.key, p.options[0]!.value];
        return [p.key, initial === undefined || isTemplateDefault ? "" : String(initial)];
      }),
    ),
  );
  const [name, setName] = useState(initialName);
  const [unit, setUnit] = useState<Unit>("mm");
  const [tab, setTab] = useState<TabId>("basic");
  const [toggles, setToggles] = useState<ViewToggles>({ bleed: true, safe: false, glue: true, dimensions: true, partSizes: true, labels: Boolean(imported?.pieces), reference: false });
  const [progress, setProgress] = useState(initialView?.progress ?? 1);
  const thickness = gen.params.find((p): p is ParamDescriptor & { kind: "number" } => p.key === "thickness" && p.kind === "number");
  // The material of a box in separate pieces is the paper around it; its hard board has a thickness of its own.
  const materialTypes = useMemo(() => (imported?.pieces ? WRAP_PAPERS : thickness ? materialsFor(thickness.min, thickness.max) : []), [thickness, imported]);
  const board = gen.params.find((p): p is ParamDescriptor & { kind: "number" } => p.key === "board" && p.kind === "number");
  const [material, setMaterial] = useState(() => {
    if (imported?.pieces) return openingPaper(initialMaterial);
    const t = Number(initialParams.thickness);
    return openingMaterial(initialMaterial, Number.isFinite(t) && t > 0 ? t : 0.5, materialTypes.length ? materialTypes : undefined);
  });
  /** The paper pattern picked for each board family, so going back to a material finds its pattern again. Only the one of the chosen material is saved. */
  const [patterns, setPatterns] = useState<Readonly<Record<string, string>>>(() => (initialMaterial?.pattern ? { [initialMaterial.typeId]: initialMaterial.pattern } : {}));
  // The online design page can change the material too, also while this page is kept or open in another tab: go on with what was saved there.
  const savedMaterial = useSavedMaterial(mode.kind === "edit" ? mode.projectId : null);
  const [seenMaterial, setSeenMaterial] = useState<ProjectMaterial | null>(null);
  if (savedMaterial && savedMaterial !== seenMaterial) {
    setSeenMaterial(savedMaterial);
    const { typeId, gradeId, pattern: paper, thickness: mm } = savedMaterial;
    setMaterial({ typeId, gradeId });
    if (paper) setPatterns((all) => ({ ...all, [typeId]: paper }));
    if (mm !== null) setValues((v) => ({ ...v, thickness: String(mm) }));
  }
  const [format, setFormat] = useState<DownloadFormat>("pdf");
  const [profile, setProfile] = useState("cc");
  const [busy, setBusy] = useState(false);
  const [dl, setDl] = useState<{ ok: boolean; title: string; notes: string[] } | null>(null);
  const viewRef = useRef<CartonViewHandle>(null);
  const deferred = useDeferredValue(values);

  const input = useMemo(() => {
    const next = toInput(gen.params, deferred);
    // Empty Customer Size fields use the template's starting values, so the visual placeholder and live dieline agree.
    for (const p of gen.params) {
      if (p.group !== "Dimensions" || p.kind !== "number" || deferred[p.key]?.trim() !== "") continue;
      const fallback = initialSizeDefaults?.[p.key];
      if (typeof fallback === "number") next[p.key] = fallback;
    }
    return next;
  }, [gen.params, deferred, initialSizeDefaults]);
  const result: Result = useMemo(() => {
    try {
      return { geo: gen.generate(input), issues: null, error: null };
    } catch (e) {
      if (e instanceof ParamValidationError) return { geo: null, issues: [...e.issues], error: null };
      return { geo: null, issues: [], error: e instanceof Error ? e.message : String(e) };
    }
  }, [gen, input]);

  // Keep the last good sheet on screen while the user is mid-edit.
  const [lastGood, setLastGood] = useState<DielineGeometry | null>(null);
  if (result.geo && result.geo !== lastGood) setLastGood(result.geo);
  const base = result.geo ?? lastGood;
  // Window holes the customer placed (see the window editor): cut into the box, so the sheet, the 3D box and the downloads show them.
  const [windows, setWindows] = useState<WindowSpec[]>(() => [...initialWindows]);
  // The window editor slides over the page and slides away again: "open" and "closing" are the two animated moments.
  const [windowsView, setWindowsView] = useState<"closed" | "open" | "closing">("closed");
  const [bodyHidden, setBodyHidden] = useState(false); // the page behind it is only hidden once the editor has settled
  const editingWindows = windowsView === "open";
  const openWindows = () => setWindowsView("open");
  const closeWindows = () => {
    setBodyHidden(false);
    setWindowsView("closing");
  };
  useEffect(() => {
    if (windowsView === "open") {
      const t = window.setTimeout(() => setBodyHidden(true), 420);
      return () => window.clearTimeout(t);
    }
    if (windowsView === "closing") {
      const t = window.setTimeout(() => setWindowsView("closed"), 320);
      return () => window.clearTimeout(t);
    }
  }, [windowsView]);
  const windowResult = useMemo(() => (base ? applyWindows(base, windows) : null), [base, windows]);
  const shown = windowResult?.geo ?? base;
  // Split template: separate pieces next to each other (Pieces), laid on each other (Merged), or put together (3D, lib/rigid-box.ts).
  const split = imported?.pieces ?? null;
  const sheetWidth = (shown?.params as { width?: number } | undefined)?.width;
  const splitNow = useMemo(() => {
    if (!imported?.pieces || !shown || typeof sheetWidth !== "number") return null;
    const { flat, pieces: areas, arrows, thickness: boards } = splitSheet(imported, shown.params as Record<string, unknown>);
    const spots = arrows ? scaleImportedPaths(flat as FlatDieline, sheetWidth, [arrows.length, arrows.width, arrows.height].map((pts) => ({ closed: false, pts }))) : [];
    return { pieces: sheetDrawings(flat, areas, sheetWidth), boards, spots, sizes: splitSizes(imported, shown.params as Record<string, unknown>) };
  }, [imported, shown, sheetWidth]);
  const pieces = useMemo(() => splitNow?.pieces ?? [], [splitNow]);
  const boards = splitNow?.boards;
  const [merged, setMerged] = useState(initialMerged);
  const [litPiece, setLitPiece] = useState<number | null>(null);
  const showMerged = split !== null && merged;
  const rigid = useMemo(() => rigidBoxOf(imported, shown), [imported, shown]);
  /** What folds in the 3D view: the dieline, or the boards of a split template. */
  const boxGeo = split ? (rigid?.geo ?? null) : shown;
  /** Dielines with a 3D fold have the Dieline | 3D | Split tabs; others only show the sheet (a `?view=` for them is ignored). */
  const foldable = (boxGeo?.foldTree.hinges.length ?? 0) > 0;

  const hasReference = Boolean(imported?.flat.reference?.length);
  const watermarkShown = (watermark === undefined ? DEFAULT_WATERMARK : watermark?.text ?? "").trim() !== "";
  const src = useMemo(
    () => {
      if (!shown) return null;
      // All the pieces on one sheet make it a metre wide: lines of the usual thickness would hardly show.
      const heavier = split ? Math.max(1, (shown.cutBounds.max.x - shown.cutBounds.min.x) / 280, (shown.cutBounds.max.y - shown.cutBounds.min.y) / 280) : 1;
      let svg = renderDielineSvg(withUnitLabels(shown, unit), {
        strokeScale: heavier,
        showBleed: toggles.bleed && !split,
        showSafe: toggles.safe,
        showGlue: toggles.glue,
        showAnnotations: toggles.dimensions && !split,
        showPanelLabels: toggles.labels && !split,
        ...(toggles.partSizes && !split ? { showPartSizes: unit } : {}),
        // The watermark is laid UNDER the picture on screen, so the lines and the size labels are drawn over it.
        ...(watermarkShown ? { transparent: true } : {}),
      });
      // Reference lines (ignored in the file, kept by the admin): faint, scaled with the sheet, drawn only on request.
      const ref = imported?.flat.reference;
      const width = (shown.params as { width?: number }).width;
      if (toggles.reference && ref?.length && typeof width === "number") {
        const d = scaleImportedPaths(imported!.flat as FlatDieline, width, ref, imported!.fold ?? null, creaseSizesOf(shown.params)).map((p) => pathData(p.pts, p.closed)).join("");
        const layer = `<g id="reference" fill="none" stroke="#6b7280" stroke-width="0.3" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"><path d="${d}"/></g>`;
        svg = svg.replace(/<\/svg>\s*$/, () => `${layer}\n</svg>\n`); // after the white background, so it shows
      }
      // Every paper has its own bleed, as drawn; the one of the sheet would go around all the pieces.
      if (split && toggles.bleed) {
        const s = STYLE.bleed;
        const d = pieces.map((p) => `<path transform="translate(${p.x} ${p.y})" d="${linesPath(p.bleed)}"/>`).join("");
        svg = svg.replace(/<\/svg>\s*$/, () => `<g id="piece-bleed" fill="none" stroke="${s.stroke}" stroke-width="${s.width * heavier}" stroke-dasharray="${3 * s.width * heavier}">${d}</g>\n</svg>\n`);
      }
      return svgDataUrl(svg);
    },
    [shown, unit, toggles, imported, watermarkShown, split, pieces],
  );

  // Dieline | 3D. The tab changes at once; the slow view is built behind a placeholder, and the tabs wait until it is drawn.
  const sw = useViewSwitch<ViewTab>(initialTab, (from, to) => (from === "split" || to === "split" ? SIDEBAR_MS : 0), (from, to) => from !== "split" && to !== "split");
  // A split template always has Split (Pieces next to Merged), also when its box cannot be put together.
  const canShow = (t: ViewTab) => foldable || (split !== null && t === "split");
  const centre = canShow(sw.mounted) ? sw.mounted : "dieline";
  /** The Split tab is chosen (at once, before its views are built): the sidebars start to close. */
  const splitTab = canShow("split") && sw.tab === "split";
  // Split: sheet and 3D box side by side, both sidebars hidden. Blinking is always on, in every tab: the panel under the mouse on the sheet (or on the small dieline in the 3D tab) blinks on the 3D box.
  const [hoverPanel, setHoverPanel] = useState<string | null>(null);
  /** Split: share (%) of the width the sheet takes; the divider between the two halves is dragged with the mouse. */
  const [splitPct, setSplitPct] = useState(50);
  const splitBox = useRef<HTMLDivElement>(null);
  const splitDrag = useRef<number | null>(null);
  const setSplitFrom = (clientX: number) => {
    const r = splitBox.current?.getBoundingClientRect();
    if (r && r.width > 0) setSplitPct(Math.min(80, Math.max(20, ((clientX - r.left) / r.width) * 100)));
  };
  const shapes = useMemo(() => (shown ? panelShapes(shown) : []), [shown]);
  // Settings <-> panels. Which panels a setting changes is found by trying it (lib/param-panels.ts), once, a moment after the dieline is first drawn.
  // Pointing at a panel (on the sheet or on the 3D box) lights the settings that change it; being on a setting (mouse or keyboard) makes the panels it changes blink on the sheet.
  const relRef = useRef<{ gen: typeof gen; rel: ParamPanels } | null>(null);
  const relations = (): ParamPanels | null => {
    if (!result.geo || split) return null;
    if (relRef.current?.gen !== gen) relRef.current = { gen, rel: computeParamPanels((p) => gen.generate(p), input, gen.params, result.geo.params as Record<string, unknown>) };
    return relRef.current.rel;
  };
  const hasGeo = Boolean(result.geo);
  useEffect(() => {
    if (!hasGeo || split) return;
    const t = window.setTimeout(() => relations(), 500);
    return () => window.clearTimeout(t);
    // The relations only depend on the template; they are worked out again if it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gen, hasGeo]);
  const [lit, setLit] = useState<{ panels: string[]; fields: string[] }>({ panels: [], fields: [] });
  const setLight = (panels: string[], fields: string[]) =>
    setLit((cur) => (cur.panels.join() === panels.join() && cur.fields.join() === fields.join() ? cur : { panels, fields }));
  /** A panel is pointed at (null = none): it is lit on the sheet, and so are the settings that change it. */
  const lightPanel = (id: string | null) => setLight(id ? [id] : [], id ? [...(relations()?.byPanel.get(id) ?? [])] : []);
  /** The mouse or the keyboard is on a setting: the panels it changes are lit on the sheet. */
  const lightField = (key: string, on: boolean) => setLight(on ? [...(relations()?.byParam.get(key) ?? [])] : [], on ? [key] : []);
  const litPolys = shapes.filter((q) => lit.panels.includes(q.id)).map((q) => q.poly);
  const pieceAt = (pt: { x: number; y: number } | null) => {
    const i = pt ? pieces.findIndex((p) => pt.x >= p.x && pt.x <= p.x + p.w && pt.y >= p.y && pt.y <= p.y + p.h) : -1;
    setLitPiece(i < 0 ? null : i);
  };
  const hoverAt = (pt: { x: number; y: number } | null) => {
    if (split) return pieceAt(pt);
    const id = pt ? (panelAt(shapes, pt)?.id ?? null) : null;
    setHoverPanel((cur) => (cur === id ? cur : id));
    lightPanel(id);
  };
  /** The board under the mouse on the 3D box of a split template: its piece is lit in the list (and only there: the box must not turn under the mouse). */
  const [litBoard, setLitBoard] = useState<number | null>(null);
  const lightBoard = (id: string | null) => setLitBoard(id ? Number.parseInt(id, 10) - 1 : null);
  const blinkId = split ? (litPiece === null ? null : (rigid?.panelOf.get(litPiece) ?? null)) : hoverPanel;
  useEffect(() => {
    viewRef.current?.focusPanel(blinkId);
  }, [blinkId, centre, boxGeo]);
  const action = mode.kind === "create" ? createProject : saveOver;
  const [state, formAction, pending] = useActionState<DesignState, FormData>(action, IDLE);

  // Tell the user how Save went (the inline banner stays for screen readers and long messages).
  useEffect(() => {
    if (!state.message) return;
    if (!state.ok) notify.error(state.message, { id: "project-save" });
  }, [state]);

  const issueFor = (key: string) => [...(result.issues ?? []), ...state.issues].find((i) => i.path === key || i.path.startsWith(`${key}.`))?.message;
  const otherIssues = (result.issues ?? []).filter((i) => !gen.params.some((p) => i.path === p.key));
  const resolved = (shown?.params ?? {}) as Record<string, unknown>;
  const sheet = shown ? { w: shown.cutBounds.max.x - shown.cutBounds.min.x, h: shown.cutBounds.max.y - shown.cutBounds.min.y } : null;
  const hasThickness = thickness !== undefined && materialTypes.length > 0;

  const materialType = materialTypes.find((t) => t.id === material.typeId) ?? materialTypes[0];
  const materialGrade = materialType?.grades.find((g) => g.id === material.gradeId) ?? materialType?.grades[0];
  const setThickness = (mm: number) => setValues((s) => ({ ...s, thickness: String(mm) }));
  const pickMaterial = (typeId: string, gradeId: string) => {
    const g = materialTypes.find((x) => x.id === typeId)?.grades.find((x) => x.id === gradeId);
    if (!g) return;
    setMaterial({ typeId, gradeId });
    if (!split) setThickness(g.thickness);
  };
  const boardColor = materialType?.color ?? "#c9a574";
  const pattern = (materialType && patterns[materialType.id]) ?? null;
  /** Sent with a save, so the design page and the shared pages show the same board. */
  const materialField = (split || hasThickness) && materialType && materialGrade ? `${materialType.id}/${materialGrade.id}` : "";

  const formData = (projectId?: string) => {
    const fd = new FormData();
    if (mode.kind === "create") fd.set("presetId", mode.presetId);
    if (projectId) fd.set("projectId", projectId);
    fd.set("name", name);
    fd.set("params", JSON.stringify(input));
    fd.set("material", materialField);
    fd.set("pattern", pattern ?? "");
    fd.set("windows", windows.length > 0 ? JSON.stringify(windows) : "");
    return fd;
  };

  /** "Save as": the current values become a new project, which then opens. */
  const saveAs = async (newName: string, organize?: { categoryId: string | null; tagIds: string[] }): Promise<{ ok: boolean; message: string | null }> => {
    const fd = formData(mode.kind === "edit" ? mode.projectId : undefined);
    fd.set("name", newName);
    fd.set("strict", "1");
    if (organize) {
      fd.set("organized", "1");
      fd.set("categoryId", organize.categoryId ?? "");
      for (const id of organize.tagIds) fd.append("tagId", id);
    }
    const r = await saveProjectAs(fd);
    if (r.ok && r.id) {
      router.push(`/projects/${r.id}`);
      return { ok: true, message: null };
    }
    return { ok: false, message: r.message ?? "Could not save." };
  };

  // Save on a template page: when the Client already saved projects from this template, ask first (overwrite one, or save new).
  const projectForm = useRef<HTMLFormElement>(null);
  const skipCheck = useRef(false);
  const [saved, setSaved] = useState<SavedOfTemplate[] | null>(null);
  /** The "Design Online" button when it started this save: the editor opens afterwards instead of the project page. */
  const designButton = useRef<HTMLButtonElement | null>(null);
  const pageAfterSave = (id: string) => (designButton.current ? `/editor/${id}` : `/projects/${id}`);
  const checkThenSave = async () => {
    let list: SavedOfTemplate[] = [];
    if (mode.kind === "create") {
      try {
        list = await listProjectsOfTemplate(mode.presetId);
      } catch {
        list = []; // cannot tell: save as before
      }
    }
    if (list.length > 0) {
      setSaved(list);
      return;
    }
    skipCheck.current = true;
    projectForm.current?.requestSubmit(designButton.current); // with the button, so its "next" value is sent along
    skipCheck.current = false;
  };
  /** Overwrite one of the saved projects with the values on screen (its own name and slug stay). */
  const overwrite = async (p: SavedOfTemplate): Promise<{ ok: boolean; message: string | null }> => {
    const fd = formData(p.id);
    fd.set("name", p.name);
    const r = await saveOver(IDLE, fd);
    if (!r.ok) return { ok: false, message: r.message };
    router.push(pageAfterSave(p.id));
    return { ok: true, message: null };
  };
  const saveNew = async (newName: string, slug: string): Promise<{ ok: boolean; message: string | null }> => {
    const fd = formData();
    fd.set("name", newName);
    fd.set("slug", slug);
    fd.set("strict", "1");
    const r = await createProjectDraft(fd);
    if (!r.ok || !r.id) return { ok: false, message: r.message ?? "Could not save." };
    router.push(pageAfterSave(r.id));
    return { ok: true, message: null };
  };

  /**
   * Template page, "Design Online" arrow: create the project and open its artwork editor in a new tab. The tab is opened at once
   * (a browser only allows that straight after the click), then sent to the editor when the project exists. This page moves on
   * to the new project, so a later Save does not make another copy.
   */
  const designInNewTab = async () => {
    const tab = window.open("", "_blank");
    const r = await createProjectDraft(formData()).catch(() => ({ ok: false, message: "Could not save. Please try again.", issues: [], id: null as string | null }));
    if (!r.ok || !r.id) {
      tab?.close();
      notify.error(r.message ?? "Could not create the project.");
      return;
    }
    if (tab) {
      tab.opener = null;
      tab.location.href = `/editor/${r.id}`;
    } else {
      notify.info("Your browser blocked the new tab.", { description: "Open it from My projects." });
    }
    router.replace(`/projects/${r.id}`);
  };

  const download = async () => {
    setBusy(true);
    setDl(null);
    try {
      if (!result.geo) throw new Error("Fix the highlighted values first.");
      if (format === "glb") {
        const glb = await viewRef.current?.exportGlb(watermark ?? null);
        if (!glb) throw new Error("The 3D preview is not ready yet.");
        saveBlob(glb, `${fileBase(name)}.glb`);
        setDl({ ok: true, title: "Downloaded .glb", notes: [`${split ? "" : "Panels have zero thickness. "}The model shows the ${split ? "box" : "carton"} at the current fold amount.`] });
        notify.info("Downloaded .glb", split ? {} : { description: "Panels have zero thickness." });
        return;
      }
      // Server exports use the saved project, so save the current values first.
      let projectId: string;
      if (mode.kind === "edit") {
        const r = await saveOver(IDLE, formData(mode.projectId));
        if (!r.ok) throw new Error(r.message ?? "Could not save the project.");
        projectId = mode.projectId;
      } else {
        const r = await createProjectDraft(formData());
        if (!r.ok || !r.id) throw new Error(r.message ?? "Could not save the project.");
        projectId = r.id;
      }
      const q = new URLSearchParams({
        format,
        profile,
        artwork: "0",
        dieline: "1",
        bleed: toggles.bleed && !split ? "1" : "0",
        safe: toggles.safe ? "1" : "0",
        glue: toggles.glue ? "1" : "0",
        dimensions: toggles.dimensions && !split ? "1" : "0",
      });
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/export?${q}`);
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? `Download failed (${res.status}).`);
      }
      const report = JSON.parse(decodeURIComponent(res.headers.get("x-export-report") ?? "%7B%7D")) as { losses?: string[] };
      saveBlob(await res.blob(), `${fileBase(name)}.${format}`);
      setDl({ ok: true, title: `Downloaded .${format}`, notes: report.losses ?? [] });
      if (report.losses?.length) notify.warning(`Downloaded .${format} with ${report.losses.length} limitation${report.losses.length === 1 ? "" : "s"}`, { description: report.losses[0] });
      if (mode.kind === "create") router.replace(`/projects/${projectId}`);
    } catch (e) {
      setDl({ ok: false, title: "Download failed", notes: [(e as Error).message] });
      notify.error("Download failed", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  // Imported dielines are flat: no glue areas or panels to show, and no 3D.
  const toggleDefs = split
    ? [...(pieces.some((p) => p.bleed.length > 0) ? [{ key: "bleed" as const, label: "Bleed" }] : []), { key: "labels" as const, label: "Names" }, ...(splitNow?.spots.length ? [{ key: "dimensions" as const, label: "Box size" }] : []), ...(hasReference ? [{ key: "reference" as const, label: "Reference" }] : [])]
    : imported
    ? [...DIELINE_TOGGLES.filter((t) => t.key === "partSizes" || t.key === "dimensions" || t.key === "bleed" || (t.key === "safe" && (shown?.safeAreas.length ?? 0) > 0)), ...(hasReference ? [{ key: "reference" as const, label: "Reference" }] : [])]
    : DIELINE_TOGGLES;
  const formats = foldable ? DOWNLOAD_FORMATS : DOWNLOAD_FORMATS.filter((f) => f.value !== "glb");

  const legend = [
    { label: "Cut", color: STYLE.cut.stroke },
    { label: "Crease", color: STYLE.crease.stroke, dashed: true },
    ...(toggles.glue && !imported ? [{ label: "Glue area", color: STYLE.glue.fill }] : []),
    ...(toggles.reference && hasReference ? [{ label: "Reference", color: "#6b7280" }] : []),
    ...(toggles.bleed ? [{ label: "Bleed", color: STYLE.bleed.stroke, dashed: true }] : []),
    ...(toggles.safe ? [{ label: "Safe area", color: STYLE.safe.stroke, dashed: true }] : []),
  ];

  const fields = (group: ParamGroup, only?: (p: ParamDescriptor) => boolean) =>
    gen.params
      .filter((p) => p.group === group && (only?.(p) ?? true) && (!p.showWhen || values[p.showWhen.key] === p.showWhen.equals) && !(group === "Material" && hasThickness && p.key === "thickness"))
      .map((p) => (
        <ParamField
          key={p.key}
          p={p}
          value={values[p.key] ?? ""}
          unit={unit}
          {...(p.kind === "number" && typeof resolved[p.key] === "number" ? { placeholderMm: resolved[p.key] as number } : {})}
          lit={lit.fields.includes(p.key)}
          onActive={(on) => lightField(p.key, on)}
          {...(issueFor(p.key) ? { error: issueFor(p.key)! } : {})}
          {...(p.group === "Dimensions" && p.kind === "number" ? { onUsePlaceholder: (mm: number) => setValues((s) => ({ ...s, [p.key]: String(mm) })) } : {})}
          onChange={(v) => setValues((s) => ({ ...s, [p.key]: v }))}
        />
      ));

  const sizeFields = fields("Dimensions", (p) => p.kind === "number" && p.key !== "sizeMode");
  // "Size mode" sits under the thickness (it decides whether the thickness changes the sheet).
  const sizeModeGroup = gen.params.find((p) => p.key === "sizeMode")?.group;
  const sizeMode = sizeModeGroup ? fields(sizeModeGroup, (p) => p.key === "sizeMode") : [];
  const extraGroups: { group: ParamGroup; title: string; open: boolean }[] = split ? [] : [
    { group: "Structure", title: "Structure", open: true },
    { group: "Print", title: "Print", open: true },
    { group: "Flaps (advanced)", title: "Flaps (advanced)", open: false },
  ];

  // Dieline <-> 3D swap. One 3D box ("stage") stays mounted and glides between its two places: the small card in the right
  // sidebar (Dieline tab) and the centre (3D tab). The dieline is the other way round: it shrinks into the card / grows into the centre.
  const stageHost = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const asideTarget = useRef<HTMLDivElement>(null);
  const centreTarget = useRef<HTMLDivElement>(null);
  const asideSlot = useRef<HTMLDivElement>(null);
  const mainBox = useRef<HTMLElement>(null);
  const swapFrom = useRef<{ aside: DOMRect | null; centre: DOMRect | null } | null>(null);
  const swapNext = useRef(false);
  const stageUntil = useRef(0);
  const stageOn = Boolean(shown && foldable && centre !== "split");
  const placeStage = useCallback(
    (animate: boolean) => {
      const el = stage.current;
      const host = stageHost.current;
      if (!el || !host) return;
      const now = performance.now();
      if (!animate && now < stageUntil.current) return; // a swap is moving it right now
      const target = (centre === "3d" ? centreTarget : asideTarget).current;
      const r = target?.getBoundingClientRect();
      // Split was chosen while the 3D box fills the centre: hide it at once, so it does not sit over the Split placeholder.
      if (!r || r.width < 1 || r.height < 1 || bodyHidden || (splitTab && centre === "3d")) {
        el.style.visibility = "hidden";
        return;
      }
      const h = host.getBoundingClientRect();
      const move = animate && el.dataset.placed === "1";
      el.style.transition = move ? ["left", "top", "width", "height"].map((k) => `${k} ${SWAP_MS}ms ${SWAP_EASE}`).join(", ") : "none";
      if (move) stageUntil.current = now + SWAP_MS + 60;
      el.style.left = `${r.left - h.left}px`;
      el.style.top = `${r.top - h.top}px`;
      el.style.width = `${r.width}px`;
      el.style.height = `${r.height}px`;
      el.style.visibility = "visible";
      el.dataset.placed = "1";
    },
    [centre, bodyHidden, splitTab],
  );
  useLayoutEffect(() => {
    if (!stageOn) return;
    const animate = swapNext.current;
    swapNext.current = false;
    placeStage(animate);
  }, [stageOn, centre, placeStage]);
  useEffect(() => {
    if (!stageOn) return;
    const host = stageHost.current;
    if (!host) return;
    const again = () => placeStage(false);
    const ro = new ResizeObserver(again);
    ro.observe(host);
    const target = (centre === "3d" ? centreTarget : asideTarget).current;
    if (target) ro.observe(target);
    window.addEventListener("resize", again);
    host.addEventListener("scroll", again, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", again);
      host.removeEventListener("scroll", again, true);
    };
  }, [stageOn, centre, placeStage]);
  // While the sidebars slide (Split), the stage's card slides with them.
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const tick = () => {
      placeStage(false);
      if (performance.now() - t0 < SIDEBAR_MS + 120) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [splitTab, placeStage]);
  /** Choose a tab. Between Dieline and 3D the old places are noted first, so the views can glide from them. */
  const pickTab = (id: "dieline" | "3d" | "split") => {
    setHoverPanel(null);
    if (id === "split") splitFlags.current = { sheet: false, box: false };
    if (id !== sw.tab && id !== "split" && sw.tab !== "split" && !sw.switching) {
      swapFrom.current = { aside: asideSlot.current?.getBoundingClientRect() ?? null, centre: mainBox.current?.getBoundingClientRect() ?? null };
      swapNext.current = true;
    } else swapFrom.current = null;
    if (id !== sw.tab && !sw.switching) window.history.replaceState(window.history.state, "", withViewTab(window.location.href, id)); // a reload opens the same tab
    sw.select(id);
  };
  const quickPair = sw.tab !== "split" && sw.mounted !== "split";
  // Split has two halves that load at different times: the placeholder goes only when both are drawn (then fades as one).
  const splitFlags = useRef({ sheet: false, box: false });
  const splitDone = (half: "sheet" | "box") => {
    splitFlags.current[half] = true;
    if (splitFlags.current.sheet && splitFlags.current.box) sw.markReady();
  };
  // Dieline | 3D | Split: what the centre shows. In the header's middle on wide screens, over the canvas on small ones.
  const viewTabs = (
    <div role="tablist" aria-label="What to show" aria-busy={sw.switching} className="flex rounded-lg border bg-background/90 p-0.5 text-xs shadow-xs backdrop-blur">
      {([["dieline", "Dieline"], ["3d", "3D"], ["split", "Split"]] as const).map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={sw.tab === id}
          disabled={sw.switching}
          onClick={() => pickTab(id)}
          className={`rounded-md px-3 py-1 font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none ${sw.tab === id ? "bg-primary text-primary-foreground disabled:text-primary-foreground" : "text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground disabled:text-muted-foreground"} ${sw.switching ? "cursor-wait" : ""}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
  // Pieces | Merged | Split | 3D: the same place, for a split template. 3D only when the box is of a kind that can be put together.
  const pieceTab = splitTab ? "split" : foldable && sw.tab === "3d" ? "3d" : merged ? MERGED_VIEW : "dieline";
  const pieceTabs = (
    <div role="tablist" aria-label="What to show" aria-busy={sw.switching} className="flex rounded-lg border bg-background/90 p-0.5 text-xs shadow-xs backdrop-blur">
      {([["dieline", "Pieces"], [MERGED_VIEW, "Merged"], ["split", "Split"], ...(foldable ? [["3d", "3D"] as const] : [])] as const).map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={pieceTab === id}
          disabled={sw.switching && !quickPair}
          onClick={() => {
            if (id === "dieline" || id === MERGED_VIEW) setMerged(id === MERGED_VIEW);
            setLitPiece(null);
            pickTab(id === "3d" || id === "split" ? id : "dieline");
            window.history.replaceState(window.history.state, "", withViewTab(window.location.href, id));
          }}
          className={`rounded-md px-3 py-1 font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none ${pieceTab === id ? "bg-primary text-primary-foreground" : "text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground"} ${sw.switching && !quickPair ? "cursor-wait" : ""}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
  const stageBox = split && rigid
    ? { geo: rigid.geo, thickness: rigid.thickness, wrapped: true, stops: rigidStops(rigid), onPanelHover: lightBoard }
    : null;
  /** A split template: the name over every piece, and the piece under the mouse (on the sheet or in the list) lit. */
  const pieceMarks = split
    ? {
        clearBottom: 56,
        labels: toggles.labels ? pieces.map((p, i) => ({ x: p.area.x, y: p.area.y, w: p.area.w, text: `${i + 1}. ${p.name}`, color: PIECE_LOOK[p.kind].color, lit: litPiece === i })) : [],
        arrows: toggles.dimensions ? (splitNow?.spots ?? []).map(({ pts }, i) => ({ x1: pts[0]!, y1: pts[1]!, x2: pts[2]!, y2: pts[3]!, text: `${"LWH"[i]} ${toDisplay(String(splitNow?.sizes?.manufacture[i] ?? 0), unit)}` })) : [],
        highlights: pieces.flatMap((p, i) => (i === litPiece ? [[{ x: p.x, y: p.y }, { x: p.x + p.w, y: p.y }, { x: p.x + p.w, y: p.y + p.h }, { x: p.x, y: p.y + p.h }]] : [])),
      }
    : { highlights: litPolys };
  const issueText = result.error ?? (otherIssues.length ? otherIssues.map((i) => `${i.path}: ${i.message}`).join("; ") : state.message);
  const issueOk = state.ok && !result.error && !otherIssues.length;
  const num = (k: string) => (typeof resolved[k] === "number" ? (resolved[k] as number) : null);
  // The factor the customer typed (only used in Inner mode), else the engine's default of 1.
  const typedAllowance = Number(values.allowanceFactor);
  const allowance = (values.allowanceFactor ?? "").trim() !== "" && Number.isFinite(typedAllowance) ? typedAllowance : 1;
  const [bw, bd, bh, bt] = [num("width"), num("depth"), num("height"), num("thickness")];
  const patternPicker = materialType ? <PatternPicker family={materialType.id} picked={pattern} color={boardColor} thickness={bt ?? 0} onPick={(id) => setPatterns((all) => ({ ...all, [materialType.id]: id }))} /> : null;
  const boxDims =
    bw !== null && bd !== null && bh !== null && bt !== null
      ? boxSizes([bw, bd, bh], typeof resolved.sizeMode === "string" ? resolved.sizeMode : "manufacture", bt, allowance)
      : null;
  const hasMore = extraGroups.some(({ group }) => fields(group, (p) => p.key !== "sizeMode").length > 0);
  const railTabs: { id: TabId; label: string; icon: LucideIcon }[] = [
    { id: "dielines", label: "Dielines", icon: Box },
    { id: "basic", label: "Basic", icon: Ruler },
    { id: "info", label: "Info", icon: CircleAlert },
    ...(hasMore ? [{ id: "more" as const, label: "More", icon: CircleEllipsis }] : []),
  ];
  const activeTab: TabId = railTabs.some((t) => t.id === tab) ? tab : "basic";

  const unitSwitch = (
    <div role="radiogroup" aria-label="Units" className="flex rounded-lg border p-0.5 text-xs">
      {(["mm", "in"] as const).map((u) => (
        <button
          key={u}
          type="button"
          role="radio"
          aria-checked={unit === u}
          onClick={() => setUnit(u)}
          className={`rounded-md px-2.5 py-1 ${unit === u ? "bg-primary/10 font-medium text-primary" : "hover:bg-muted"}`}
        >
          {u}
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex min-h-dvh flex-col bg-background lg:h-dvh">
      <form
        ref={projectForm}
        id="project-form"
        action={formAction}
        onSubmit={(e) => {
          if (mode.kind !== "create" || skipCheck.current) return;
          e.preventDefault();
          const by = (e.nativeEvent as SubmitEvent).submitter;
          designButton.current = by instanceof HTMLButtonElement && by.name === "next" ? by : null;
          void checkThenSave();
        }}
      >
        {mode.kind === "create" ? <input type="hidden" name="presetId" value={mode.presetId} /> : <input type="hidden" name="projectId" value={mode.projectId} />}
        <input type="hidden" name="name" value={name} />
        <input type="hidden" name="params" value={JSON.stringify(input)} />
        <input type="hidden" name="material" value={materialField} />
        <input type="hidden" name="pattern" value={pattern ?? ""} />
        <input type="hidden" name="windows" value={windows.length > 0 ? JSON.stringify(windows) : ""} />
      </form>

      <SaveChoiceDialog existing={saved} name={name} onClose={() => setSaved(null)} onOverwrite={overwrite} onSaveNew={saveNew} />

      <DielineTopBar
        title={title}
        name={name}
        onName={setName}
        mode={mode.kind}
        projectId={mode.kind === "edit" ? mode.projectId : null}
        saving={pending}
        canSave={Boolean(result.geo) && name.trim().length > 0}
        downloading={busy}
        canDownload={Boolean(result.geo)}
        downloadLabel="Download the dieline"
        onDownload={() => void download()}
        onSaveAs={saveAs}
        onDesignNewTab={designInNewTab}
        saveOptions={saveOptions}
        viewer={viewer}
        adminLinks={adminLinks}
        {...(shown && !editingWindows && (foldable || split) ? { centre: split ? pieceTabs : viewTabs } : {})}
      />

      {issueText ? (
        <div role={issueOk ? "status" : "alert"} className={`border-b px-4 py-2 text-sm ${issueOk ? "text-green-700" : "bg-destructive/10 text-destructive"}`}>
          {issueText}
        </div>
      ) : null}

      <div ref={stageHost} className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {stageOn && boxGeo ? (
        <div ref={stage} style={{ position: "absolute", visibility: "hidden", left: 0, top: 0, width: 0, height: 0 }} className="z-20 flex flex-col" inert={windowsView === "open"}>
          <FoldPreview large unit={unit} onPanelHover={lightPanel} onReady={sw.markReady} materialId={materialType?.id} pattern={pattern} thickness={bt ?? 0} watermark={watermark ?? null} initialView={initialView} geo={boxGeo} progress={progress} onProgress={setProgress} color={boardColor} viewRef={viewRef} {...(stageBox ?? {})} />
        </div>
      ) : null}
      <div
        inert={windowsView === "open"}
        // Wide screens: the side columns shrink to nothing when "Split" is chosen and grow back when it is left (the sidebars stay mounted, clipped).
        style={{ "--col-l": splitTab ? "0px" : "372px", "--col-r": splitTab ? "0px" : "340px" } as React.CSSProperties}
        className={`flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[var(--col-l)_minmax(0,1fr)_var(--col-r)] lg:transition-[grid-template-columns] lg:duration-500 lg:ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${bodyHidden ? "hidden" : ""}`}
      >
        {/* Left: vertical menu (Dielines, Basic, Info, More) and the panel of the chosen one */}
        <aside inert={splitTab} className={`min-h-0 min-w-0 overflow-hidden lg:flex lg:justify-end ${splitTab ? "max-lg:hidden" : ""}`}>
          {/* Anchored to the right edge of its column: as the column closes, the sidebar slides out to the left. */}
          <div className={`flex h-full min-h-0 flex-col border-b transition-opacity duration-300 lg:w-[372px] lg:shrink-0 lg:flex-row lg:border-r lg:border-b-0 ${splitTab ? "opacity-0" : ""}`}>
          <div role="tablist" aria-label="Settings sections" aria-orientation="vertical" className="flex shrink-0 gap-1 overflow-x-auto border-b p-2 lg:w-[76px] lg:flex-col lg:overflow-visible lg:border-r lg:border-b-0">
            {railTabs.map((t, i) => (
              <div key={t.id} className="contents">
                {t.id === "more" && i > 0 ? <span aria-hidden className="mx-1 my-1 hidden h-px bg-border lg:block" /> : null}
                <button
                  type="button"
                  role="tab"
                  id={`tab-${t.id}`}
                  aria-selected={activeTab === t.id}
                  aria-controls="settings-panel"
                  onClick={() => setTab(t.id)}
                  className={`flex min-w-16 flex-col items-center gap-1.5 rounded-xl px-2 py-3 text-xs transition-colors ${activeTab === t.id ? "bg-primary/10 font-medium text-primary" : "text-foreground/80 hover:bg-muted"}`}
                >
                  <t.icon className="size-6" aria-hidden />
                  {t.label}
                </button>
              </div>
            ))}
          </div>

          <div id="settings-panel" role="tabpanel" aria-labelledby={`tab-${activeTab}`} className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
            {activeTab === "dielines" ? (
              <TemplatePicker currentId={mode.kind === "create" ? mode.presetId : ""} currentProjectId={mode.kind === "edit" ? mode.projectId : null} mode={mode.kind} />
            ) : activeTab === "basic" && split ? (
              <>
                {board ? (
                  <section aria-labelledby="sec-size" className="flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <h2 id="sec-size" className="font-semibold">Custom size</h2>
                      {unitSwitch}
                    </div>
                    <div className="grid grid-cols-2 gap-3">{sizeFields}</div>
                    <ThicknessField
                      p={board}
                      value={values.board || (typeof resolved.board === "number" ? String(resolved.board) : "")}
                      unit={unit}
                      grade={{ id: "hard-board", name: "Hard board", thickness: boards ?? 2, fixed: false, suggest: [board.min, board.max] }}
                      step={board.step}
                      help="The hard board the box is made of. The cover, the lid and all the papers follow it."
                      {...(issueFor("board") ? { error: issueFor("board")! } : {})}
                      onChange={(v) => setValues((s) => ({ ...s, board: v }))}
                    />
                    {sizeMode}
                    {splitNow?.sizes ? (
                      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                        <dt>Inside</dt>
                        <dd>{fmtSize(splitNow.sizes.inner, unit)}</dd>
                        <dt>Outside</dt>
                        <dd>{fmtSize(splitNow.sizes.outer, unit)}</dd>
                      </dl>
                    ) : null}
                  </section>
                ) : null}
                <section aria-labelledby="sec-material" className={`flex flex-col gap-3 ${board ? "border-t pt-5" : ""}`}>
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <h2 id="sec-material" className="font-semibold">Choose material</h2>
                      <MaterialInfoButton />
                    </div>
                    {board ? null : unitSwitch}
                  </div>
                  <MaterialPicker types={materialTypes} typeId={material.typeId} gradeId={material.gradeId} unit={unit} onPick={pickMaterial} />
                  {patternPicker}
                  <p className="text-xs text-muted-foreground">The paper that is glued around the hard boards.</p>
                </section>
                <section aria-labelledby="sec-pieces" className="flex flex-col gap-3 border-t pt-5">
                  <h2 id="sec-pieces" className="font-semibold">{pieces.length} pieces</h2>
                  <p className="text-xs text-muted-foreground">Every piece is cut on its own. The papers are then glued on the hard boards by hand.{board ? "" : " This box is made in one size."}</p>
                  <PieceList pieces={pieces} unit={unit} lit={litPiece ?? litBoard} onLit={setLitPiece} />
                </section>
              </>
            ) : activeTab === "basic" ? (
              <>
                <section aria-labelledby="sec-size" className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <h2 id="sec-size" className="font-semibold">Custom size</h2>
                    {unitSwitch}
                  </div>
                  <div className="grid grid-cols-2 gap-3">{sizeFields}</div>
                  {!(hasThickness && thickness) ? sizeMode : null}
                  {sheet ? <p className="text-xs text-muted-foreground">Flat sheet {(unit === "mm" ? sheet.w : sheet.w / 25.4).toFixed(unit === "mm" ? 1 : 2)} × {(unit === "mm" ? sheet.h : sheet.h / 25.4).toFixed(unit === "mm" ? 1 : 2)} {unit}, without bleed.</p> : null}
                </section>

                {hasThickness && thickness ? (
                  <section aria-labelledby="sec-material" className="flex flex-col gap-3 border-t pt-5">
                    <div className="flex items-center gap-1.5">
                      <h2 id="sec-material" className="font-semibold">Choose material</h2>
                      <MaterialInfoButton />
                    </div>
                    <MaterialPicker types={materialTypes} typeId={material.typeId} gradeId={material.gradeId} unit={unit} onPick={pickMaterial} />
                    {patternPicker}
                    <ThicknessField
                      p={thickness}
                      value={values.thickness || (typeof resolved.thickness === "number" ? String(resolved.thickness) : "")}
                      unit={unit}
                      grade={materialGrade}
                      sizeMode={typeof resolved.sizeMode === "string" ? resolved.sizeMode : "manufacture"}
                      {...(issueFor("thickness") ? { error: issueFor("thickness")! } : {})}
                      onChange={(v) => setValues((s) => ({ ...s, thickness: v }))}
                    />
                    {sizeMode}
                    {fields("Material")}
                  </section>
                ) : null}
              </>
            ) : activeTab === "info" ? (
              <DielineInfo
                description={description}
                modelId={modelId}
                unit={unit}
                stats={shown ? dielineStats(shown) : null}
                sizes={boxDims ?? (splitNow?.sizes ? { manufacturing: splitNow.sizes.manufacture, inner: splitNow.sizes.inner, outer: splitNow.sizes.outer } : null)}
                overall={sheet}
                pieces={split ? pieces.length : 0}
                checks={split ? [] : (shown?.checks ?? [])}
                unverified={shown?.unverifiedDefaultsUsed ?? []}
              />
            ) : (
              <>
                {extraGroups.map(({ group, title: groupTitle, open }, i) => {
                  const list = fields(group, (p) => p.key !== "sizeMode");
                  if (list.length === 0) return null;
                  return (
                    <details key={group} open={open} className={`group ${i > 0 ? "border-t pt-4" : ""}`}>
                      <summary className="flex cursor-pointer list-none items-center justify-between font-semibold [&::-webkit-details-marker]:hidden">
                        {groupTitle}
                        <span aria-hidden className="text-base leading-none text-muted-foreground transition-transform group-open:rotate-180">⌄</span>
                      </summary>
                      <div className="mt-3 flex flex-col gap-3">{list}</div>
                    </details>
                  );
                })}
              </>
            )}
          </div>
          </div>
        </aside>

        {/* Centre: the sheet, or the 3D box filling the same space. The tabs sit in the top right corner. */}
        <main ref={mainBox} className="relative flex min-h-[55vh] min-w-0 flex-col lg:min-h-0">
          {/* Small screens: the tabs stay here; from lg up they are in the middle of the header. */}
          {shown && (foldable || split) ? <div className="absolute top-3 right-4 z-20 lg:hidden">{split ? pieceTabs : viewTabs}</div> : null}
          {shown && centre === "split" ? (
            <div ref={splitBox} style={{ "--split": `${splitPct}%` } as React.CSSProperties} className="flex min-h-0 flex-1 flex-col max-lg:pt-14 lg:flex-row">
              <div className="relative flex min-h-[40vh] min-w-0 flex-1 basis-0 flex-col lg:min-h-0 lg:flex-none lg:basis-(--split)">
                {src ? (
                  <SheetCanvas onReady={() => splitDone("sheet")} {...(split ? {} : { onWindows: openWindows, windowCount: windows.length })} {...(watermark === undefined ? {} : { watermark: watermark?.text ?? "" })} {...(watermark ? { watermarkStyle: watermark } : {})} bounds={dielineViewBox(shown, 22)} watermarkClip={shown.cutLoops.map(outlinePathD).join(" ")} src={src} toggles={toggles} toggleDefs={toggleDefs} onToggles={setToggles} legend={legend} onHoverMm={hoverAt} {...pieceMarks} />
                ) : null}
              </div>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={`Drag to resize the ${split ? "pieces and the merged view" : "dieline and the 3D view"} (double click to reset)`}
                aria-valuemin={20}
                aria-valuemax={80}
                aria-valuenow={Math.round(splitPct)}
                tabIndex={0}
                title="Drag to resize (double click: 50/50)"
                className="group relative z-10 hidden w-0 shrink-0 cursor-col-resize touch-none outline-none lg:block"
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  splitDrag.current = e.pointerId;
                  e.preventDefault();
                }}
                onPointerMove={(e) => {
                  if (splitDrag.current === e.pointerId) setSplitFrom(e.clientX);
                }}
                onPointerUp={() => (splitDrag.current = null)}
                onPointerCancel={() => (splitDrag.current = null)}
                onDoubleClick={() => setSplitPct(50)}
                onKeyDown={(e) => {
                  const step = e.shiftKey ? 10 : 2;
                  if (e.key === "ArrowLeft") setSplitPct((v) => Math.max(20, v - step));
                  else if (e.key === "ArrowRight") setSplitPct((v) => Math.min(80, v + step));
                  else if (e.key === "Home") setSplitPct(50);
                  else return;
                  e.preventDefault();
                }}
              >
                {/* A wide invisible grab area around the line. Same look as the divider in the artwork editor: always visible, always the same shape; hover, focus and dragging only add a soft blue glow. */}
                <span aria-hidden className="absolute inset-y-0 -left-2 w-4" />
                <span aria-hidden className="absolute inset-y-0 left-0 w-px -translate-x-1/2 bg-border transition-shadow duration-150 group-hover:shadow-[0_0_3px_rgba(59,130,246,0.35)] group-focus-visible:shadow-[0_0_3px_rgba(59,130,246,0.35)] group-active:shadow-[0_0_4px_1px_rgba(59,130,246,0.5)]" />
                <span aria-hidden className="absolute top-1/2 left-0 flex h-12 w-3 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-1 rounded-full border bg-background shadow-sm transition-shadow duration-150 group-hover:shadow-[0_0_4px_rgba(59,130,246,0.35)] group-focus-visible:shadow-[0_0_4px_rgba(59,130,246,0.35)] group-active:shadow-[0_0_5px_1px_rgba(59,130,246,0.5)]">
                  <span className="size-[3px] rounded-full bg-muted-foreground/70" />
                  <span className="size-[3px] rounded-full bg-muted-foreground/70" />
                  <span className="size-[3px] rounded-full bg-muted-foreground/70" />
                </span>
              </div>
              {split ? (
                <div className="flex min-h-[40vh] min-w-0 flex-1 basis-0 flex-col lg:min-h-0">
                  <MergedView pieces={pieces} {...(boards === undefined ? {} : { thickness: boards })} lit={litPiece} onLit={setLitPiece} onReady={() => splitDone("box")} {...(watermark === undefined ? {} : { watermark })} />
                </div>
              ) : (
              <div className="flex min-h-[40vh] min-w-0 flex-1 basis-0 flex-col gap-2 p-4 lg:min-h-0">
                <FoldPreview large unit={unit} onPanelHover={lightPanel} onReady={() => splitDone("box")} materialId={materialType?.id} pattern={pattern} thickness={bt ?? 0} watermark={watermark ?? null} initialView={initialView} geo={shown} progress={progress} onProgress={setProgress} color={boardColor} viewRef={viewRef} />
              </div>
              )}
            </div>
          ) : shown && foldable && centre === "3d" ? (
            <div className="flex min-h-0 flex-1 flex-col p-4 max-lg:pt-16">
              <div ref={centreTarget} className="min-h-0 flex-1" />
            </div>
          ) : shown && showMerged ? (
            <MergedView pieces={pieces} {...(boards === undefined ? {} : { thickness: boards })} lit={litPiece} onLit={setLitPiece} {...(watermark === undefined ? {} : { watermark })} />
          ) : shown && src ? (
            <SwapIn className="flex min-h-0 flex-1 flex-col" getFrom={() => swapFrom.current?.aside}>
              <SheetCanvas {...(split ? {} : { onWindows: openWindows, windowCount: windows.length })} {...(watermark === undefined ? {} : { watermark: watermark?.text ?? "" })} {...(watermark ? { watermarkStyle: watermark } : {})} bounds={dielineViewBox(shown, 22)} watermarkClip={shown.cutLoops.map(outlinePathD).join(" ")} src={src} toggles={toggles} toggleDefs={toggleDefs} onToggles={setToggles} legend={legend} onHoverMm={hoverAt} {...pieceMarks} />
            </SwapIn>
          ) : (
            <p className="p-6 text-sm text-muted-foreground">Enter valid dimensions to see the dieline.</p>
          )}
          {!result.geo && shown ? <p role="status" className="border-t px-4 py-1.5 text-xs text-destructive">Showing the last valid shape.</p> : null}
          <SkeletonOverlay show={sw.switching && !quickPair} tab={sw.tab} pct={splitPct} {...(split ? { right: "sheet" as const } : {})} />
        </main>

        {/* Right: 3D + file formats */}
        <aside inert={splitTab} className={`min-h-0 min-w-0 overflow-hidden ${splitTab ? "max-lg:hidden" : ""}`}>
          {/* Anchored to the left edge of its column: as the column closes, the sidebar slides out to the right. */}
          <div className={`flex h-full min-h-0 flex-col gap-4 overflow-y-auto border-t p-4 transition-opacity duration-300 lg:w-[340px] lg:border-t-0 lg:border-l ${splitTab ? "opacity-0" : ""}`}>
          {shown && foldable ? (
            // Dieline tab: the small 3D card. 3D tab: the dieline takes its place here as a picture only: clicking it does not change the tab (hovering a panel blinks it on the box).
            <div ref={asideSlot} className="relative shrink-0 rounded-2xl">
              {centre === "dieline" ? <div ref={asideTarget} className="h-[17rem]" /> : src ? (
                <SwapIn getFrom={() => swapFrom.current?.centre}>
                  <MiniSheet box={dielineViewBox(shown, 22)} src={src} onHoverMm={hoverAt} highlights={litPolys} />
                </SwapIn>
              ) : <div className="h-80" aria-hidden />}
              {sw.switching && !quickPair && sw.tab === "dieline" ? <ViewSkeleton kind="box" label="Loading the 3D preview" /> : null}
            </div>
          ) : null}
          {shown && !foldable && !split ? (
            <section aria-label="Imported dieline" className="shrink-0 rounded-2xl border p-4 text-sm">
              <h2 className="font-semibold">Imported dieline</h2>
              <p className="mt-1 text-xs text-muted-foreground">The shape is fixed: you can change its overall size, bleed and artwork. The 3D fold preview is not available for it.</p>
            </section>
          ) : null}
          <FormatCard
            formats={formats}
            pieces={split ? pieces.length : 0}
            format={format}
            onFormat={(f) => {
              setFormat(f);
              setDl(null);
            }}
            profile={profile}
            onProfile={setProfile}
            checks={{ pass: shown?.checks.filter((c) => c.pass).length ?? 0, total: shown?.checks.length ?? 0 }}
            unverified={shown?.unverifiedDefaultsUsed ?? []}
            result={dl}
          />
          </div>
        </aside>
      </div>
      {windowsView !== "closed" && base ? (
        <div className={`absolute inset-0 z-30 flex flex-col bg-background ${windowsView === "closing" ? "wh-exit" : "wh-enter"}`}>
          <WindowEditor
            geo={base}
            value={windows}
            unit={unit}
            onUnit={setUnit}
            onCancel={closeWindows}
            onDone={(next) => {
              setWindows(next);
              closeWindows();
            }}
            materialId={materialType?.id}
            pattern={pattern}
            boardColor={boardColor}
            thickness={bt ?? 0}
            watermark={watermark ?? null}
          />
        </div>
      ) : null}
      </div>
    </div>
  );
}
