"use client";

import { SPLIT_CATEGORY } from "@/lib/category-data";
import { templateNameFromFile } from "@/lib/template-name";
import { createPref } from "@/lib/local-pref";
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { flushSync } from "react-dom";
import { Check, ChevronLeft, ChevronRight, ExternalLink, FileUp, ImagePlus, RotateCcw, Trash2, Wand2 } from "lucide-react";
import { applyWindows, createImportedGenerator, generateDieline, getPreset, validateFoldSetup, type DielineGeometry, type FlatDieline, type FoldSetup, type WindowSpec, type WatermarkSpec } from "@packaging/dieline-engine";
import { SvgImportError, applyLineEdits, excludePaths, findPieces, importSvg, looksSplit, sheetPieces, stripAppLayers, suggestRoles, toFlatDieline, type DielinePiece, type ImportedDieline, type Role } from "@packaging/svg-import";
import { Button } from "@/components/ui/button";
import { saveTemplate } from "@/app/doraadmin/template-actions";
import { notify } from "@/lib/notify";
import { isHttpUrl } from "@/lib/http-url";
import { isValidSlug, slugify } from "@/lib/slug";
import { MAX_SVG_CHARS, MAX_SVG_FILE_BYTES, ROLE_COLOR, ROLE_HINTS, ROLE_LABELS, ROLE_ORDER } from "@/lib/template-import";
import { DefaultMaterialField } from "./default-material-field";
import { HelpTip, InfoTip } from "./help-tip";
import { SectionFold, sectionBar } from "./section-fold";
import { ImportedPreview } from "./imported-preview";
import { RoleSampleButton } from "./role-sample";
import { SvgPreviewButton } from "./svg-preview";
import { FoldSetupEditor } from "./fold-setup-editor";
import { SplitFoldEditor } from "./split-fold-editor";
import { SplitPiecesEditor } from "./split-pieces-editor";
import { FoldLinesDialog } from "./fold-lines-dialog";
import { ViewSettingsInline } from "./view-settings-dialog";
import { TemplateWindowsField } from "./template-windows-field";
import type { BoxMaterial } from "@/lib/box-material";
import { importedStartParams } from "@/lib/imported-start";
import { PageHeader } from "@/components/admin/page-header";
import { CleanupEditor } from "./cleanup-editor";
import { linesKey } from "@/lib/fold-edit";
import { keepOpenTab, readOpenTab } from "@/lib/open-tab";
import { placedSheet } from "@/lib/piece-drag";
import { drawnBoxOf, setupFits } from "@/lib/rigid-box";
import { splitSource } from "@/lib/split-sheet";
import { colorRoles, type SvgColorSettings } from "@/lib/svg-colors";
import type { ViewSettings } from "@/lib/view-settings";
import { TEMPLATE_STATUSES, isPublicStatus, type TemplateStatus } from "@/lib/template-status";

/** Whether the section menu of the wizard is hidden, kept in this browser. */
const navPref = createPref<"open" | "shut">("template-wizard-nav", "open", (v): v is "open" | "shut" => v === "open" || v === "shut");

type Unit = "auto" | "mm" | "cm" | "in" | "pt" | "px";
interface Options {
  unit: Unit;
  scale: number;
  pxPerInch: number;
}

export interface WizardInitial {
  slug: string;
  name: string;
  description: string;
  /** Page the drawing came from ("" = none). For admins only. */
  sourceUrl: string;
  status: TemplateStatus;
  sortOrder: number;
  /** URL of the current box background picture, or null. */
  backgroundUrl: string | null;
  categoryIds: string[];
  source: "builtin" | "svg" | null;
  /** The dieline as imported (before anything was left out in the clean-up step). */
  dieline: ImportedDieline | null;
  /** Ids of the paths left out in the clean-up step. */
  excluded: number[];
  roles: Record<string, Role>;
  options: Options;
  /** How the template folds in 3D (imported templates), or null for flat only. */
  fold: FoldSetup | null;
  /** Ignored line styles kept as an optional "Reference" picture for clients. */
  referenceStyles: string[];
  /** The separate pieces of a split template, or null for an ordinary one. */
  pieces: DielinePiece[] | null;
  /** Split template: how its boards go together in 3D, set up by the admin; null = worked out by the system. */
  assembly: FoldSetup | null;
  /** Split template: the paper and the board it starts with; null = the usual ones. */
  boxMaterial: BoxMaterial | null;
  /** Built-in templates with a board thickness: the generator's limits (mm) and the saved default (null = the template's own). */
  material: { min: number; max: number; value: number | null } | null;
  /** The saved starting 3D view (null = standard). The fold preview starts from it and follows it when it is saved. */
  view: ViewSettings | null;
  /** Window holes new projects start with. */
  windows: WindowSpec[];
}

export interface WizardCategory {
  id: string;
  kind: "use" | "model";
  slug: string;
  name: string;
}

type Parsed = { ok: true; dieline: ImportedDieline } | { ok: false; error: string };

function tryImport(text: string, o: Options): Parsed {
  try {
    return { ok: true, dieline: importSvg(text, { unit: o.unit, scale: o.scale, pxPerInch: o.pxPerInch }) };
  } catch (e) {
    return { ok: false, error: e instanceof SvgImportError ? e.message : "This file could not be read as an SVG." };
  }
}

const field = "h-10 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive";
const mmToIn = (mm: number) => (mm / 25.4).toFixed(2);

interface WizardProps {
  mode: "create" | "edit";
  categories: WizardCategory[];
  initial: WizardInitial;
  svgColors: SvgColorSettings;
  /** The watermark of the admin settings, shown on every 3D box of this page; null = switched off. */
  watermark?: WatermarkSpec | null;
  /** Called once a new template is saved, so the page can start the next one with an empty form. */
  onCreated?: () => void;
  /** Edit page: which of the FOLDED sections are open. */
  openSections?: readonly string[];
  onOpenSections?: (ids: readonly string[]) => void;
}

const NONE: readonly string[] = [];
/** The sections of the edit page that start closed. */
const FOLDED: readonly string[] = ["sec-details", "sec-categories", "sec-lines"];

/**
 * The edit page of a template. `version` changes with every save, and the wizard then starts again from the saved data; the sections
 * that were opened are kept here, so they stay open.
 */
export function TemplateEditor({ version, ...props }: Pick<WizardProps, "categories" | "initial" | "svgColors" | "watermark"> & { version: number }) {
  const [open, setOpen] = useState(NONE);
  return <TemplateWizard key={version} mode="edit" {...props} openSections={open} onOpenSections={setOpen} />;
}

/**
 * Add or edit a template in steps: categories, SVG file, customise, details.
 * Built-in (parametric) templates only have categories and details to edit.
 */
export function TemplateWizard({ mode, categories, initial, svgColors, watermark = null, onCreated, openSections = NONE, onOpenSections }: WizardProps) {
  const router = useRouter();
  const builtin = initial.source === "builtin";
  const [step, setStep] = useState(0);
  const [categoryIds, setCategoryIds] = useState<string[]>(initial.categoryIds);
  const [text, setText] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [opts, setOpts] = useState<Options>(initial.options);
  // Only three units are offered. A template saved earlier with another choice (auto, cm, pt) shows as pixels, the old fallback.
  const shownUnit: "mm" | "in" | "px" = opts.unit === "mm" || opts.unit === "in" ? opts.unit : "px";
  const [overrides, setOverrides] = useState<Record<string, Role>>(initial.roles);
  const [showBleed, setShowBleed] = useState(true);
  const [showGuides, setShowGuides] = useState(true);
  const [replay, setReplay] = useState(0);
  const [name, setName] = useState(initial.name);
  const [slug, setSlug] = useState(initial.slug);
  const [slugTouched, setSlugTouched] = useState(mode === "edit");
  const [description, setDescription] = useState(initial.description);
  const [sourceUrl, setSourceUrl] = useState(initial.sourceUrl);
  const [status, setStatus] = useState<TemplateStatus>(initial.status);
  const [sortOrder, setSortOrder] = useState(initial.sortOrder);
  // The starting 3D view: the fold preview below shows it, and changes to it (saved in its own section) show at once.
  const [startView, setStartView] = useState<ViewSettings | null>(initial.view);
  const [windows, setWindows] = useState<WindowSpec[]>(() => [...initial.windows]);
  const [defaultThickness, setDefaultThickness] = useState<number | null>(initial.material?.value ?? null);
  const [bgFile, setBgFile] = useState<File | null>(null);
  const [bgRemoved, setBgRemoved] = useState(false);
  const [saving, setSaving] = useState(false);
  // While Quick sort is open it takes the very bottom of the window, so the save bar (Back to list, Open public page, Save changes) steps aside.
  const [quickOpen, setQuickOpen] = useState(false);
  /** Bumped after each successful save so the always-open Starting 3D view editor reloads the saved template (new lines, fold, holes). */
  const [savedCount, setSavedCount] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const bgInput = useRef<HTMLInputElement>(null);
  // Preview of a newly chosen picture; revoked when replaced or on unmount.
  const bgPreview = useMemo(() => (bgFile ? URL.createObjectURL(bgFile) : null), [bgFile]);
  useEffect(() => () => { if (bgPreview) URL.revokeObjectURL(bgPreview); }, [bgPreview]);
  const bgShown = bgPreview ?? (bgRemoved ? null : initial.backgroundUrl);

  const parsed = useMemo<Parsed | null>(() => (text ? tryImport(text, opts) : null), [text, opts]);
  // The drawing as imported ("full"), then without what the admin left out in the clean-up step ("dieline", used everywhere else).
  const [excluded, setExcluded] = useState<number[]>(initial.excluded);
  const fullBase: ImportedDieline | null = parsed?.ok ? parsed.dieline : parsed ? null : initial.dieline;
  // Fold lines the admin made longer or shorter by hand ("Edit fold lines"): new points by the line's id, on top of the drawing.
  const [lineEdits, setLineEdits] = useState<Record<number, number[]>>({});
  const [linesOpen, setLinesOpen] = useState(false);
  const full = useMemo<ImportedDieline | null>(() => {
    const edits = Object.entries(lineEdits).map(([id, pts]) => ({ id: Number(id), pts }));
    if (!fullBase || edits.length === 0) return fullBase;
    try {
      return applyLineEdits(fullBase, edits);
    } catch {
      return fullBase;
    }
  }, [fullBase, lineEdits]);
  const cleaned = useMemo<{ d: ImportedDieline | null; error: string | null }>(() => {
    if (!full) return { d: null, error: null };
    try {
      return { d: excludePaths(full, excluded), error: null };
    } catch (e) {
      return { d: full, error: e instanceof SvgImportError ? e.message : "These lines cannot be left out." };
    }
  }, [full, excluded]);
  const dieline = cleaned.d;
  const canClean = full !== null && full.paths.every((p) => p.id !== undefined);
  const [initialFinal] = useState<ImportedDieline | null>(() => {
    if (!initial.dieline) return null;
    try {
      return excludePaths(initial.dieline, initial.excluded);
    } catch {
      return initial.dieline;
    }
  });
  // The importer's guess, with the admin's colour rules (Settings > SVG Dieline Color) on top.
  const suggested = useMemo(() => (dieline ? { ...suggestRoles(dieline.styles), ...colorRoles(dieline.styles, svgColors) } : {}), [dieline, svgColors]);
  const roles = useMemo(() => {
    const r: Record<string, Role> = {};
    for (const st of dieline?.styles ?? []) r[st.key] = overrides[st.key] ?? suggested[st.key] ?? st.suggestedRole;
    return r;
  }, [dieline, overrides, suggested]);
  const previewRoles = useMemo(() => {
    const r = { ...roles };
    for (const st of dieline?.styles ?? []) {
      if (!showBleed && r[st.key] === "bleed") r[st.key] = "ignore";
      if (!showGuides && r[st.key] === "guide") r[st.key] = "ignore";
    }
    return r;
  }, [roles, dieline, showBleed, showGuides]);

  // 3D fold: the lines it was set up for are remembered, so a change to them is noticed.
  const flat = useMemo(() => (dieline ? toFlatDieline(dieline, roles) : null), [dieline, roles]);
  const flatKey = flat ? linesKey(flat) : "";
  // "Show as reference" is on by default for every ignored style: remember the ones the admin switched OFF.
  // (A template saved before this default keeps exactly what it had: its ignored styles not listed are off.)
  const [noRef, setNoRef] = useState<string[]>(() => Object.keys(initial.roles).filter((k) => initial.roles[k] === "ignore" && !initial.referenceStyles.includes(k)));
  const refStyles = useMemo(() => Object.keys(roles).filter((k) => roles[k] === "ignore" && !noRef.includes(k)), [roles, noRef]);
  const [fold, setFold] = useState<FoldSetup | null>(initial.fold);
  const [foldKey, setFoldKey] = useState(() => (initialFinal && initial.fold ? linesKey(toFlatDieline(initialFinal, initial.roles)) : ""));
  const foldStale = fold !== null && foldKey !== flatKey;
  const foldProblems = fold && !foldStale ? validateFoldSetup(fold) : [];

  // Split template: the file names two or more pieces that are cut on their own. On by itself for a new file with boards and papers;
  // a saved template keeps what was saved. Kind and part come from the names and can be changed.
  const found = useMemo(() => (dieline ? findPieces(dieline, roles) : []), [dieline, roles]);
  const [splitChoice, setSplitChoice] = useState<boolean | null>(initial.dieline ? initial.pieces !== null : null);
  const [pieceEdits, setPieceEdits] = useState<Record<number, Partial<Pick<DielinePiece, "kind" | "group">>>>(() => Object.fromEntries((initial.pieces ?? []).map((p) => [p.from, { kind: p.kind, group: p.group }])));
  const namedPieces = useMemo(() => found.map((p) => ({ ...p, ...pieceEdits[p.from] })), [found, pieceEdits]);
  const split = namedPieces.length > 0 && (splitChoice ?? looksSplit(found));
  const pieces = split ? namedPieces : null;
  const piecesOk = !pieces || pieces.every((p) => p.group.trim() !== "");
  // The 3D of a split template. What the admin set up must still be for the boards of this drawing.
  const [assembly, setAssembly] = useState<FoldSetup | null>(initial.assembly);
  const [boxMaterial, setBoxMaterial] = useState<BoxMaterial | null>(initial.boxMaterial);
  const splitParts = useMemo(() => {
    if (!split || !dieline || !full) return null;
    const s = splitSource(dieline, full, roles, namedPieces, refStyles);
    return s.pieces ? { flat: s.flat, pieces: s.pieces } : null;
  }, [split, dieline, full, roles, namedPieces, refStyles]);
  const assemblyOk = useMemo(() => {
    if (!split || !assembly) return true;
    const plan = splitParts ? drawnBoxOf(splitParts).plan : null;
    return plan !== null && setupFits(assembly, plan.setup) && validateFoldSetup(assembly).length === 0;
  }, [split, assembly, splitParts]);
  const steps = builtin ? ["Categories", "Details"] : ["Categories", "SVG file", "Clean up", "Customize", ...(found.length > 0 ? ["Pieces"] : []), split ? "3D setup" : "3D fold", "Details & publish"];
  const foldOk = split || (!foldStale && foldProblems.length === 0);
  // The drawing as clients get it: with its pieces where the Move tool of the 3D fold editor put them.
  const sheet = useMemo(() => (dieline ? placedSheet(dieline, foldOk && !split ? fold : null) : null), [dieline, fold, foldOk, split]);

  // The dieline at the size new projects start with: window holes are placed on it (they need panels, so a built-in template or a 3D fold).
  const windowGeo = useMemo<{ geo: DielineGeometry | null; thickness: number }>(() => {
    try {
      if (builtin) {
        const preset = getPreset(initial.slug);
        if (!preset) return { geo: null, thickness: 0 };
        const params = { ...preset.defaults, ...(defaultThickness ? { thickness: defaultThickness } : {}) } as Record<string, unknown>;
        return { geo: generateDieline(preset.generatorId, params), thickness: typeof params.thickness === "number" ? params.thickness : 0 };
      }
      if (!flat || !fold || !foldOk || split) return { geo: null, thickness: 0 };
      const params = importedStartParams(flat, fold);
      return { geo: createImportedGenerator("template", flat as FlatDieline, fold).generate(params), thickness: params.thickness };
    } catch {
      return { geo: null, thickness: 0 };
    }
  }, [builtin, initial.slug, defaultThickness, flat, fold, foldOk, split]);
  const windowProblems = windowGeo.geo && windows.length > 0 ? applyWindows(windowGeo.geo, windows).problems : [];

  // Edit mode: has anything changed since the page loaded? (Compared as plain data.)
  const sortedRoles = (r: Record<string, Role>) => Object.fromEntries(Object.entries(r).sort(([a], [b]) => a.localeCompare(b)));
  // The database gives the fields of a stored piece back in another order.
  const plainPieces = (list: readonly DielinePiece[] | null) => list?.map((p) => [p.name, p.kind, p.group, p.from, p.to]) ?? null;
  const plainMaterial = (m: BoxMaterial | null) => [m?.paper?.typeId, m?.paper?.gradeId, m?.board];
  const snapshot = JSON.stringify({
    name: name.trim(), slug, description: description.trim(), src: sourceUrl.trim(), status, sortOrder,
    cats: [...categoryIds].sort(), roles: sortedRoles(roles), opts, dt: defaultThickness, win: windows,
    newSvg: text !== null, ex: [...excluded].sort((a, b) => a - b), bg: bgFile ? "new" : bgRemoved ? "removed" : "same", fold, refs: [...refStyles].sort(), le: lineEdits, pcs: plainPieces(pieces), asm: split ? assembly : null, box: plainMaterial(split ? boxMaterial : null),
  });
  const [baseline] = useState(() =>
    JSON.stringify({
      name: initial.name.trim(), slug: initial.slug, description: initial.description.trim(), src: initial.sourceUrl.trim(), status: initial.status, sortOrder: initial.sortOrder,
      cats: [...initial.categoryIds].sort(), roles: sortedRoles(initial.roles), opts: initial.options, dt: initial.material?.value ?? null, win: initial.windows,
      newSvg: false, ex: [...initial.excluded].sort((a, b) => a - b), bg: "same", fold: initial.fold, refs: [...initial.referenceStyles].sort(), le: {}, pcs: plainPieces(initial.pieces), asm: initial.assembly, box: plainMaterial(initial.boxMaterial),
    }),
  );
  const dirty = mode === "create" || snapshot !== baseline;

  const [activeSection, setActiveSection] = useState("sec-details");
  // The section menu on the left can fold into a thin strip (wide screens).
  // The section menu on the left stays hidden (or shown) the way it was left, also on the next template or visit.
  const navShut = useSyncExternalStore(navPref.subscribe, navPref.read, () => navPref.fallback) === "shut";
  const toggleNav = () => navPref.write(navShut ? "open" : "shut");
  useEffect(() => {
    if (mode !== "edit") return;
    const ids = ["sec-details", "sec-categories", "sec-lines", "sec-pieces", "sec-3d", "sec-fold", "sec-windows", "sec-view"];
    const els = ids.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => e !== null);
    // The section crossing the upper third of the screen is the current one.
    const io = new IntersectionObserver(
      (entries) => {
        const hit = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (hit) setActiveSection(hit.target.id);
      },
      { rootMargin: "-15% 0px -65% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [mode, builtin, dieline !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasCut = Object.values(roles).includes("cut");
  // Clients get a resizable sheet from the Cut lines, so some Cut shape must be closed.
  const hasClosedCut = !dieline || dieline.paths.some((p) => p.closed && roles[p.style] === "cut");
  const slugOk = isValidSlug(slug);
  const nameOk = name.trim().length >= 2;
  const sourceOk = sourceUrl.trim() === "" || isHttpUrl(sourceUrl.trim());
  const stepName = steps[step]!;

  const canNext =
    stepName === "Categories" ? categoryIds.length > 0 :
    stepName === "SVG file" ? dieline !== null :
    stepName === "Clean up" ? dieline !== null && cleaned.error === null :
    stepName === "Customize" ? dieline !== null && cleaned.error === null && hasCut && hasClosedCut :
    stepName === "Pieces" ? piecesOk :
    stepName === "3D fold" ? foldOk && windowProblems.length === 0 :
    stepName === "3D setup" ? assemblyOk :
    true;
  const blocker =
    stepName === "Categories" && categoryIds.length === 0 ? "Choose at least one category." :
    stepName === "SVG file" && dieline === null ? "Upload an SVG file to continue." :
    stepName === "Clean up" && cleaned.error ? cleaned.error :
    stepName === "Customize" && !hasCut ? "Mark at least one line style as Cut." :
    stepName === "Customize" && !hasClosedCut ? "The Cut lines must include a closed outline." :
    stepName === "Pieces" && !piecesOk ? "Name the part of the box for every piece." :
    stepName === "3D setup" && !assemblyOk ? "The 3D setup is not for these boards. Use the automatic 3D again." :
    stepName === "3D fold" && windowProblems.length > 0 ? "A window hole does not fit the dieline. Open Window holes and fix it." :
    stepName === "3D fold" && !foldOk ? (foldStale ? "Detect the panels again, or make the template flat only." : "Fix the problems in the 3D fold.") : null;

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (!/\.svg$/i.test(file.name) && file.type !== "image/svg+xml") return notify.error("Please choose an .svg file");
    // An SVG exported by this app carries a watermark layer that can be many MB; it is left out before the size check.
    if (file.size > MAX_SVG_FILE_BYTES) return notify.error("That file is too large", { description: "SVG files up to 3 MB are accepted." });
    const t = stripAppLayers(await file.text());
    if (t.length > MAX_SVG_CHARS) return notify.error("That file is too large", { description: "SVG files up to 3 MB are accepted." });
    setText(t);
    setFileName(file.name);
    setOverrides({});
    setNoRef([]);
    setExcluded([]);
    setLineEdits({});
    setSplitChoice(null);
    setPieceEdits({});
    // A box of several pieces always goes to one category, whatever was chosen before the file.
    const read = tryImport(t, opts);
    const splitCategory = categories.find((c) => c.kind === SPLIT_CATEGORY.kind && c.slug === SPLIT_CATEGORY.slug);
    if (read.ok && splitCategory && looksSplit(findPieces(read.dieline, { ...suggestRoles(read.dieline.styles), ...colorRoles(read.dieline.styles, svgColors) }))) {
      setCategoryIds([splitCategory.id]);
      notify.info(`Split template: category set to ${splitCategory.name}`);
    }
    if (!name.trim() && mode === "create") {
      const guess = templateNameFromFile(file.name);
      setName(guess);
      if (!slugTouched) setSlug(slugify(guess));
    }
  }

  function onBgFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) return notify.error("That image is too large", { description: "Images up to 10 MB are accepted." });
    if (file.type !== "image/png" && file.type !== "image/jpeg") return notify.error("Please choose a PNG or JPEG image");
    setBgFile(file);
    setBgRemoved(false);
  }

  /** The picture goes up after the template is saved (it needs the final address). Returns false if it failed. */
  async function syncBackground(finalSlug: string): Promise<boolean> {
    try {
      if (bgFile) {
        const body = new FormData();
        body.set("slug", finalSlug);
        body.set("file", bgFile);
        const res = await fetch("/api/doraadmin/template-background", { method: "POST", body });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Upload failed (${res.status}).`);
      } else if (bgRemoved && initial.backgroundUrl) {
        const res = await fetch(`/api/doraadmin/template-background?slug=${encodeURIComponent(finalSlug)}`, { method: "DELETE" });
        if (!res.ok) throw new Error("Could not remove the background image.");
      }
      return true;
    } catch (e) {
      notify.error((e as Error).message, { description: "The template was saved. Edit it to try the background image again." });
      return false;
    }
  }

  async function save() {
    if (!nameOk || !slugOk || !sourceOk) return;
    setSaving(true);
    try {
      const r = await saveTemplate({
        mode, slug, name, description, sourceUrl, status, categoryIds, sortOrder,
        ...(initial.material ? { defaultThickness } : {}),
        ...(mode === "edit" ? { originalSlug: initial.slug } : {}),
        ...(text ? { svg: text } : {}),
        unit: opts.unit, scale: opts.scale, pxPerInch: opts.pxPerInch,
        excluded,
        lineEdits: Object.entries(lineEdits).map(([id, pts]) => ({ id: Number(id), pts })),
        roles,
        fold: foldOk && !split ? fold : null,
        pieces,
        assembly: split ? assembly : null,
        boxMaterial: split ? boxMaterial : null,
        referenceStyles: refStyles,
        // Without a usable dieline (no 3D fold yet) there is nothing to send: the server keeps or clears them itself.
        ...(windowGeo.geo || windows.length === 0 ? { windows } : {}),
      });
      if (r.ok) {
        const finalSlug = r.slug ?? slug;
        const bgOk = await syncBackground(finalSlug);
        if (bgOk) notify.success(r.message);
        if (mode === "create") {
          onCreated?.();
          // On a failed picture upload go to the edit page of the saved template so it can be retried.
          router.push(bgOk ? "/doraadmin/templates" : `/doraadmin/templates/${finalSlug}/edit`);
        } else if (finalSlug !== initial.slug) {
          keepOpenTab(finalSlug, readOpenTab(initial.slug));
          router.replace(`/doraadmin/templates/${finalSlug}/edit`); // renamed: the page address changes
        }
        setLineEdits({}); // saved with the template now
        setSavedCount((n) => n + 1);
        router.refresh(); // edit stays here; the page remounts with the saved data
      } else notify.error(r.message);
    } catch {
      notify.error("Could not save the template. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const saveShortcut = useEffectEvent(() => {
    if (!saving && dirty && nameOk && slugOk && sourceOk && categoryIds.length > 0 && (builtin || (hasCut && hasClosedCut && foldOk && piecesOk && assemblyOk))) void save();
  });
  useEffect(() => {
    if (mode !== "edit") return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveShortcut();
      }
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [mode, dirty]);

  const toggleCategory = (id: string) => setCategoryIds((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  const toggleSection = (id: string) => onOpenSections?.(openSections.includes(id) ? openSections.filter((x) => x !== id) : [...openSections, id]);

  // ---- the pieces, shared by the create stepper and the edit page
  const categoriesOpened = mode === "create" || openSections.includes("sec-categories");
  const categoriesTip = <InfoTip label="Categories">A template can be in several: for example Food (by use) and Tuck End Boxes (by model). Pick at least one.</InfoTip>;
  const categoriesSection = (
        <section aria-labelledby="s-cat" className="flex flex-col gap-5">
          {mode === "edit" ? (
            <SectionFold id="s-cat" title="Categories" controls="categories-body" open={categoriesOpened} onToggle={() => toggleSection("sec-categories")} summary={categories.filter((c) => categoryIds.includes(c.id)).map((c) => c.name).join(", ")} problem={categoryIds.length === 0 ? "Choose at least one category." : null} tip={categoriesTip} />
          ) : (
            <div className="flex items-center gap-1.5">
              <h2 id="s-cat" className="text-lg font-semibold">Choose categories</h2>
              {categoriesTip}
            </div>
          )}
          {categoriesOpened ? (
            <div id="categories-body" className="flex flex-col divide-y">
              {(["use", "model"] as const).map((k) => {
                const group = categories.filter((c) => c.kind === k);
                const picked = group.filter((c) => categoryIds.includes(c.id)).length;
                return (
                  <fieldset key={k} className="flex flex-col gap-3 py-5 first:pt-0 last:pb-0">
                    <legend className="float-left flex w-full items-center gap-2 text-sm font-medium">
                      {k === "use" ? "By uses" : "By models"}
                      <span className={`rounded-full px-2 py-0.5 text-xs font-normal ${picked ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>
                        {picked ? `${picked} of ${group.length} selected` : `${group.length} options`}
                      </span>
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {group.map((c) => {
                        const on = categoryIds.includes(c.id);
                        return (
                          <label
                            key={c.id}
                            className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 ${on ? "border-primary bg-primary text-primary-foreground shadow-xs" : "bg-background hover:border-primary/50 hover:bg-primary/5"}`}
                          >
                            <input type="checkbox" className="sr-only" checked={on} onChange={() => toggleCategory(c.id)} />
                            {on ? <Check className="size-3.5" strokeWidth={3} aria-hidden /> : null}
                            {c.name}
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              })}
            </div>
          ) : null}
        </section>
  );
  const svgSection = (
        <section aria-labelledby="s-svg" className="flex flex-col gap-5">
          <div>
            <div className="flex items-center gap-1.5">
              <h2 id="s-svg" className="text-lg font-semibold">{mode === "create" ? "Upload the dieline SVG" : "Dieline file"}</h2>
              <InfoTip label="Dieline file">
                {mode === "create"
                  ? "Any dieline drawn as lines and shapes (Illustrator, Inkscape, Figma, a cutting-table export). Text, images and effects are ignored. Use only files you have the right to publish."
                  : "Optional. The saved dieline is kept as it is. Upload an SVG only to replace it (the line roles, clean-up and 3D fold are then set up again). Use only files you have the right to publish."}
              </InfoTip>
            </div>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void onFile(e.dataTransfer.files[0]);
            }}
            className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed p-8 text-center"
          >
            <FileUp className="size-8 text-muted-foreground" aria-hidden />
            <p className="text-sm">{fileName ? <>Loaded <strong>{fileName}</strong></> : initial.dieline && !text ? "Current geometry is kept unless you upload a new file." : "Drop an SVG here, or"}</p>
            <input ref={fileInput} type="file" accept=".svg,image/svg+xml" className="sr-only" aria-label="Choose SVG file" onChange={(e) => void onFile(e.target.files?.[0])} />
            <Button type="button" variant="outline" onClick={() => fileInput.current?.click()}>Choose file</Button>
          </div>

          {/* Units and scale only apply to a file you are uploading now; a saved dieline is already in millimetres. */}
          {mode === "create" || text ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Units in the file
              <select className={field} value={shownUnit} onChange={(e) => setOpts({ ...opts, unit: e.target.value as Unit })}>
                <option value="mm">Millimeters</option>
                <option value="in">Inches</option>
                <option value="px">Pixels</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Scale (×)
              <input className={field} type="number" min={0.001} max={1000} step="any" value={opts.scale} onChange={(e) => setOpts({ ...opts, scale: Number(e.target.value) || 1 })} />
            </label>
            {shownUnit === "px" ? (
              <label className="flex flex-col gap-1 text-sm font-medium">
                Pixels per inch
                <input className={field} type="number" min={1} max={2400} value={opts.pxPerInch} onChange={(e) => setOpts({ ...opts, pxPerInch: Number(e.target.value) || 96 })} />
              </label>
            ) : null}
          </div>
          ) : null}

          {parsed && !parsed.ok ? <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{parsed.error}</p> : null}

          {dieline ? (
            <div className="rounded-xl border p-4 text-sm">
              <p className="font-medium">
                Sheet size {dieline.widthMm.toFixed(1)} × {dieline.heightMm.toFixed(1)} mm ({mmToIn(dieline.widthMm)} × {mmToIn(dieline.heightMm)} in)
              </p>
              <p className="text-muted-foreground">
                {dieline.paths.length} lines and shapes in {dieline.styles.length} {dieline.styles.length === 1 ? "style" : "styles"}.
                {text ? ` Units: ${dieline.report.unit} (${dieline.report.unitSource === "svg-size" ? "from the file" : dieline.report.unitSource === "option" ? "your choice" : "assumed"}).` : ""}
              </p>
              {text && dieline.report.warnings.length ? (
                <ul className="mt-2 list-disc space-y-0.5 pl-5 text-amber-800 dark:text-amber-300">
                  {dieline.report.warnings.map((w) => <li key={w}>{w}</li>)}
                </ul>
              ) : null}
              {mode === "create" || text ? <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">Check the size <InfoTip label="Check the size">Check the size against the real box. If it is wrong, change the units or scale above.</InfoTip></p> : null}
            </div>
          ) : null}
        </section>
  );
  const cleanupSection = full ? (
    <section aria-labelledby="s-clean" className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-1.5">
          <h2 id="s-clean" className="text-lg font-semibold">Leave out parts of the drawing</h2>
          <InfoTip label="Leave out parts of the drawing">Files often carry more than the box: a colour key, dimension notes, a second layout. Approve our suggestions or leave anything out yourself. Skip this step if the drawing is clean.</InfoTip>
        </div>
      </div>
      {canClean ? (
        <CleanupEditor full={full} excluded={excluded} onChange={setExcluded} error={cleaned.error} />
      ) : (
        <p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">This template was saved before the clean-up tool existed, so its lines cannot be left out here. Create the template again from its SVG file to use clean-up.</p>
      )}
    </section>
  ) : null;
  const linesOpened = mode === "create" || openSections.includes("sec-lines");
  const linesTip = <InfoTip label="Line roles">Tell us what each kind of line means. We guessed from colour and dashes; change anything that is wrong.</InfoTip>;
  const linesActions = dieline ? (
    <>
      <SvgPreviewButton rawSvg={text} dieline={dieline} roles={roles} onRole={(key, role) => setOverrides((o) => ({ ...o, [key]: role }))} />
      <RoleSampleButton svgColors={svgColors} />
    </>
  ) : null;
  const customizeSection = dieline && sheet ? (
        <section aria-labelledby="s-cust" className="flex flex-col gap-4">
          {mode === "edit" ? (
            <SectionFold id="s-cust" title="Line roles and preview" controls="lines-body" open={linesOpened} onToggle={() => toggleSection("sec-lines")} summary={`${dieline.styles.length} ${dieline.styles.length === 1 ? "line style" : "line styles"}, ${sheet.widthMm.toFixed(1)} × ${sheet.heightMm.toFixed(1)} mm`} problem={!hasCut ? "Mark at least one line style as Cut." : !hasClosedCut ? "The Cut lines must include a closed outline." : null} tip={linesTip} actions={linesActions} />
          ) : (
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <h2 id="s-cust" className="text-lg font-semibold">Customize the dieline</h2>
                {linesTip}
              </div>
              <div className="flex flex-wrap gap-2">{linesActions}</div>
            </div>
          )}
          {linesOpened ? (
            <div id="lines-body" className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
              <div className="flex flex-col gap-3">
                <ul className="flex flex-col gap-2">
                  {dieline.styles.map((st) => (
                    <li key={st.key} className="flex flex-wrap items-center gap-3 rounded-lg border p-2.5">
                      <svg width="34" height="14" aria-hidden className="shrink-0">
                        <line x1="1" y1="7" x2="33" y2="7" stroke={st.stroke ?? "#000"} strokeWidth="3" strokeDasharray={st.dashed ? "6 3" : undefined} />
                      </svg>
                      <div className="min-w-0 flex-1 text-xs">
                        <p className="font-medium">{st.stroke ?? "no colour"}{st.dashed ? ", dashed" : ", solid"}</p>
                        <p className="text-muted-foreground">{st.count} {st.count === 1 ? "line" : "lines"}, {st.strokeWidthMm.toFixed(2)} mm</p>
                      </div>
                      <select
                        aria-label={`Role of ${st.stroke ?? "no colour"}${st.dashed ? " dashed" : " solid"} lines`}
                        className="h-9 rounded-lg border border-input bg-background px-2 text-sm"
                        value={roles[st.key]}
                        onChange={(e) => setOverrides({ ...overrides, [st.key]: e.target.value as Role })}
                        style={{ borderLeft: `4px solid ${ROLE_COLOR[roles[st.key] ?? "ignore"]}` }}
                      >
                        {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                      </select>
                    {roles[st.key] === "ignore" ? (
                        <label className="flex basis-full items-center gap-1.5 pl-[46px] text-xs text-muted-foreground" title="Clients get an optional 'Reference' switch that draws these lines faint behind the dieline">
                          <input type="checkbox" checked={!noRef.includes(st.key)} onChange={(e) => setNoRef((r) => (e.target.checked ? r.filter((k) => k !== st.key) : [...r, st.key]))} />
                          Show as reference
                        </label>
                      ) : null}
                      </li>
                  ))}
                </ul>
                {!hasCut ? <p role="alert" className="text-sm text-destructive">Mark at least one style as Cut.</p> : !hasClosedCut ? <p role="alert" className="text-sm text-destructive">The Cut lines must include a closed outline (the outer shape of the box).</p> : null}
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {ROLE_ORDER.map((r) => (
                    <div key={r} className="contents">
                      <dt className="font-medium text-foreground">{ROLE_LABELS[r]}</dt>
                      <dd>{ROLE_HINTS[r]}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="flex min-w-0 flex-col gap-3">
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <Button type="button" variant="outline" onClick={() => setOverrides({})}><Wand2 className="size-4" aria-hidden /> Auto-detect again</Button>
                  <Button type="button" variant="outline" onClick={() => setReplay((n) => n + 1)}><RotateCcw className="size-4" aria-hidden /> Replay animation</Button>
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={showBleed} onChange={(e) => setShowBleed(e.target.checked)} /> Bleed</label>
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={showGuides} onChange={(e) => setShowGuides(e.target.checked)} /> Guides</label>
                  <span className="ml-auto text-xs text-muted-foreground">{sheet.widthMm.toFixed(1)} × {sheet.heightMm.toFixed(1)} mm</span>
                </div>
                <div className="relative rounded-xl border bg-white p-3">
                  <HelpTip label="About this sheet">Clients can resize this sheet, add artwork, and export it. The 3D fold is set up in its own step (create) or section (edit).</HelpTip>
                  <ImportedPreview dieline={sheet} roles={previewRoles} animate replayKey={replay} className="mx-auto max-h-[60vh] w-full" />
                </div>
              </div>
            </div>
          ) : null}
        </section>
  ) : null;
  const piecesSection = flat && dieline && found.length > 0 ? (
    <section aria-labelledby="s-pieces" className="flex flex-col gap-4">
      <h2 id="s-pieces" className={`text-lg font-semibold ${mode === "edit" ? sectionBar : ""}`}>Pieces</h2>
      <SplitPiecesEditor
        on={split}
        onToggle={setSplitChoice}
        pieces={namedPieces}
        sheet={sheetPieces(dieline, roles, namedPieces)}
        flat={flat}
        onChange={(from, change) => setPieceEdits((cur) => ({ ...cur, [from]: { ...cur[from], ...change } }))}
        watermark={watermark}
      />
    </section>
  ) : null;
  const assemblySection = split && splitParts ? (
    <section aria-labelledby="s-3d" className="flex flex-col gap-4">
      <div className={`flex items-center gap-1.5 ${mode === "edit" ? sectionBar : ""}`}>
        <h2 id="s-3d" className="text-lg font-semibold">3D setup</h2>
        <InfoTip label="3D setup">How the boards of this box fold and go together, step by step. Clients see it in 3D at every size of the box.</InfoTip>
      </div>
      <SplitFoldEditor source={splitParts} assembly={assembly} onChange={setAssembly} material={boxMaterial} onMaterial={setBoxMaterial} onQuickChange={setQuickOpen} startView={startView} watermark={watermark} {...(mode === "edit" ? { memoryKey: initial.slug } : {})} />
    </section>
  ) : null;
  const foldSection = flat && !split ? (
    <section aria-label="3D fold" className="flex flex-col gap-4">
      <FoldSetupEditor flat={flat} fold={fold} stale={foldStale} startView={startView} watermark={watermark} windows={windows} onWindows={setWindows} {...(mode === "edit" ? { memoryKey: initial.slug } : {})} onQuickChange={setQuickOpen} {...(canClean ? { onEditLines: () => setLinesOpen(true) } : {})} onChange={(f) => { setFold(f); setFoldKey(flatKey); }} />
      {linesOpen && dieline ? (
        <FoldLinesDialog
          lines={dieline.paths.filter((p) => !p.closed && p.id !== undefined && roles[p.style] === "crease").map((p) => ({ id: p.id!, pts: p.pts }))}
          cut={dieline.paths.filter((p) => roles[p.style] === "cut").map((p) => ({ pts: p.pts, closed: p.closed }))}
          widthMm={dieline.widthMm}
          heightMm={dieline.heightMm}
          onClose={() => setLinesOpen(false)}
          onApply={(changes) => setLineEdits((cur) => ({ ...cur, ...Object.fromEntries(changes.map((c) => [c.id, c.pts])) }))}
        />
      ) : null}
    </section>
  ) : null;
  const windowsSection = (
    <section aria-labelledby="s-win" className="flex flex-col gap-4">
      <div className={`flex items-center gap-1.5 ${sectionBar}`}>
        <h2 id="s-win" className="text-lg font-semibold">Window holes</h2>
        <InfoTip label="Window holes">Optional. Cut-outs in a panel that every new project starts with, for example a window on a food box. Clients can change them.</InfoTip>
      </div>
      <TemplateWindowsField
        watermark={watermark}
        geo={windowGeo.geo}
        unavailable={builtin ? "This template has no dieline to place windows on." : "Set up the 3D fold first: window holes are placed on its panels."}
        value={windows}
        onChange={setWindows}
        thickness={windowGeo.thickness}
      />
    </section>
  );
  const statusTip = <InfoTip label="Status">Draft and Hide keep the template off the public site. Every other status shows it.</InfoTip>;
  /** In the details, and on the edit page in the save bar too. */
  const statusSelect = (
    <select className={`${field} w-48`} value={status} onChange={(e) => setStatus(e.target.value as TemplateStatus)}>
      {TEMPLATE_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
    </select>
  );
  const detailsFields = (
    <>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Name
              <input
                className={field}
                value={name}
                maxLength={120}
                aria-invalid={!nameOk}
                onChange={(e) => {
                  setName(e.target.value);
                  if (!slugTouched) setSlug(slugify(e.target.value));
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              <span className="flex items-center gap-1">
                Slug (public address)
                <InfoTip label="Slug">{mode === "edit" && builtin ? "A built-in template keeps its address." : `Lowercase letters, digits and single dashes, 2 to 80 characters. Page: /template/dieline/${slug}`}</InfoTip>
              </span>
              <input
                className={`${field} font-mono`}
                value={slug}
                maxLength={80}
                disabled={mode === "edit" && builtin}
                aria-invalid={!slugOk}
                aria-describedby={!slugOk || (mode === "edit" && !builtin && slug !== initial.slug) ? "slug-hint" : undefined}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value.toLowerCase());
                }}
              />
              {!slugOk || (mode === "edit" && !builtin && slug !== initial.slug) ? (
                <span id="slug-hint" className="text-xs font-normal text-muted-foreground">
                  {!slugOk ? "Lowercase letters, digits and single dashes, 2 to 80 characters." : `New page: /template/dieline/${slug}. The old address will stop working.`}
                </span>
              ) : null}
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Description
              <textarea className={`${field} h-24 py-2`} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <div className="flex flex-col gap-1 text-sm font-medium">
              <span className="flex items-center gap-1">
                <label htmlFor="template-source-url">Source URL</label>
                <InfoTip label="Source URL">Optional. The page this drawing came from. Open it to compare the original with this template. Clients never see it.</InfoTip>
              </span>
              <div className="flex gap-2">
                <input
                  id="template-source-url"
                  type="url"
                  className={`${field} min-w-0 flex-1`}
                  value={sourceUrl}
                  maxLength={500}
                  placeholder="https://"
                  aria-invalid={!sourceOk}
                  aria-describedby={sourceOk ? undefined : "source-url-hint"}
                  onChange={(e) => setSourceUrl(e.target.value)}
                />
                {sourceOk && sourceUrl.trim() ? (
                  <a href={sourceUrl.trim()} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm hover:bg-muted">
                    <ExternalLink className="size-4" aria-hidden /> Open
                  </a>
                ) : null}
              </div>
              {sourceOk ? null : <span id="source-url-hint" className="text-xs font-normal text-destructive">Enter a full address that starts with https://.</span>}
            </div>
            <label className="flex flex-col gap-1 text-sm font-medium">
              <span className="flex items-center gap-1">Display order <InfoTip label="Display order">Lower numbers come first in the template library.</InfoTip></span>
              <input className={`${field} w-32`} type="number" min={0} max={100000} step={1} value={sortOrder} onChange={(e) => setSortOrder(Math.max(0, Math.min(100000, Math.trunc(Number(e.target.value)) || 0)))} />
            </label>
            {initial.material ? <DefaultMaterialField min={initial.material.min} max={initial.material.max} value={defaultThickness} onChange={setDefaultThickness} /> : null}
            <label className="flex flex-col gap-1 text-sm font-medium">
              <span className="flex items-center gap-1">Status {statusTip}</span>
              {statusSelect}
            </label>
            {!isPublicStatus(status) ? <p role="status" className="-mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">Not public: clients do not see a template with the status Draft or Hide.</p> : null}
            
    </>
  );
  const backgroundFieldset = (
    <fieldset className="flex flex-col gap-2 rounded-xl border p-3">
              <legend className="px-1 text-sm font-medium">
                <span className="flex items-center gap-1">
                  Box background image
                  <InfoTip label="Box background image">
                    {builtin
                      ? "A starting picture for the box: new projects from this template begin with it as their box background (clients can change or remove it). PNG or JPEG, up to 10 MB."
                      : "A picture that fills the box on this template's page, inside the cut outline. PNG or JPEG, up to 10 MB."}
                  </InfoTip>
                </span>
              </legend>
              <div className="flex items-center gap-3">
                <div className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted">
                  {bgShown ? (
                    // eslint-disable-next-line @next/next/no-img-element -- admin preview (object URL or private route)
                    <img src={bgShown} alt="Box background preview" className="h-full w-full object-cover" />
                  ) : (
                    <ImagePlus className="size-6 text-muted-foreground" aria-hidden />
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input ref={bgInput} type="file" accept="image/png,image/jpeg" className="sr-only" aria-label="Choose background image" onChange={(e) => { onBgFile(e.target.files?.[0]); e.target.value = ""; }} />
                  <Button type="button" variant="outline" onClick={() => bgInput.current?.click()}><ImagePlus className="size-4" aria-hidden /> {bgShown ? "Replace" : "Upload image"}</Button>
                  {bgShown ? (
                    <Button type="button" variant="outline" onClick={() => { setBgFile(null); setBgRemoved(true); }}><Trash2 className="size-4" aria-hidden /> Remove</Button>
                  ) : null}
                </div>
              </div>
              {bgFile ? <p className="text-xs text-muted-foreground">It is uploaded when you save.</p> : null}
            </fieldset>
  );
  const summaryAside = (
    <aside className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-4 text-sm">
            <h3 className="font-medium">Summary</h3>
            <div className="flex flex-wrap gap-1">
              {categories.filter((c) => categoryIds.includes(c.id)).map((c) => <span key={c.id} className="rounded-full bg-muted px-2 py-0.5 text-xs">{c.name}</span>)}
            </div>
            {sheet ? (
              <>
                <div className="rounded-md border bg-white p-2"><ImportedPreview dieline={sheet} roles={roles} className="mx-auto max-h-48 w-full" /></div>
                <p className="text-xs text-muted-foreground">{sheet.widthMm.toFixed(1)} × {sheet.heightMm.toFixed(1)} mm</p>
              </>
            ) : <p className="text-xs text-muted-foreground">Built-in template: its geometry comes from the dieline generator.</p>}
          </aside>
  );

  // ---- edit mode: one page with every section, a section menu and a sticky save bar
  if (mode === "edit") {
    const problems = [
      !nameOk ? "Name needs at least 2 characters." : null,
      !slugOk ? "Fix the slug." : null,
      !sourceOk ? "Fix the source URL." : null,
      categoryIds.length === 0 ? "Choose at least one category." : null,
      !builtin && cleaned.error ? cleaned.error : null,
      !builtin && !hasCut ? "Mark at least one line style as Cut." : null,
      !builtin && hasCut && !hasClosedCut ? "The Cut lines must include a closed outline." : null,
      !builtin && !piecesOk ? "Name the part of the box for every piece." : null,
      !builtin && !assemblyOk ? "The 3D setup is not for these boards: use the automatic 3D again." : null,
      !builtin && !split && foldStale ? "The lines changed: detect the 3D fold again, or make the template flat only." : null,
      !builtin && !split && !foldStale && foldProblems.length ? "Fix the problems in the 3D fold." : null,
      windowProblems.length > 0 ? `A window hole does not fit: ${windowProblems[0]!.message}` : null,
    ].filter((x): x is string => x !== null);
    const canSave = dirty && problems.length === 0 && !saving;
    const detailsOpened = openSections.includes("sec-details");
    const hasView = builtin || (split ? initial.pieces : initial.fold) !== null; // of the saved template
    const sections = [
      { id: "sec-details", label: "Details" },
      { id: "sec-categories", label: "Categories" },
      ...(builtin ? [] : [...(dieline ? [{ id: "sec-lines", label: "Line roles" }, ...(piecesSection ? [{ id: "sec-pieces", label: "Pieces" }] : []), ...(assemblySection ? [{ id: "sec-3d", label: "3D setup" }] : []), ...(foldSection ? [{ id: "sec-fold", label: "3D fold" }] : [])] : [])]),
      ...(builtin ? [{ id: "sec-windows", label: "Window holes" }] : []), // other templates set them from the 3D fold editor
      ...(hasView ? [{ id: "sec-view", label: "Starting 3D view" }] : []),
    ];
    const card = "scroll-mt-[calc(var(--admin-bar,4rem)+2rem)] rounded-2xl border bg-card p-5 shadow-xs";
    return (
      <div className="flex flex-col gap-4">
        <div className={`grid gap-6 lg:gap-x-4 ${navShut ? "lg:grid-cols-[2.25rem_minmax(0,1fr)]" : "lg:grid-cols-[8.25rem_minmax(0,1fr)]"}`}>
          <nav aria-label="Sections" className="lg:sticky lg:top-[calc(var(--admin-bar,4rem)+1rem)] lg:self-start">
            <button
              type="button"
              onClick={toggleNav}
              aria-expanded={!navShut}
              aria-label={navShut ? "Show the section menu" : "Hide the section menu"}
              title={navShut ? "Show the section menu" : "Hide the section menu"}
              className={`mb-1 hidden size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:grid ${navShut ? "" : "ml-auto"}`}
            >
              {navShut ? <ChevronRight className="size-4" aria-hidden /> : <ChevronLeft className="size-4" aria-hidden />}
            </button>
            <ul className={`flex gap-1 overflow-x-auto lg:flex-col ${navShut ? "lg:hidden" : ""}`}>
              {sections.map((x) => (
                <li key={x.id} className="shrink-0">
                  <a
                    href={`#${x.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      // A closed section opens first, so the page is long enough to bring it to the top.
                      if (FOLDED.includes(x.id) && !openSections.includes(x.id)) flushSync(() => onOpenSections?.([...openSections, x.id]));
                      document.getElementById(x.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                    aria-current={activeSection === x.id ? "location" : undefined}
                    className={`block rounded-lg px-3 py-1.5 text-sm whitespace-nowrap lg:px-2.5 ${activeSection === x.id ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"}`}
                  >
                    {x.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="flex min-w-0 flex-col gap-6">
            <section id="sec-details" aria-labelledby="s-det" className={card}>
              <SectionFold id="s-det" title="Details" controls="details-body" open={detailsOpened} onToggle={() => toggleSection("sec-details")} summary="Name, address, description, source, order and status" problem={!nameOk ? "Name needs at least 2 characters." : !slugOk ? "Fix the slug." : !sourceOk ? "Fix the source URL." : null} />
              {detailsOpened ? (
                <div id="details-body" className="mt-4 grid gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
                  <div className="flex max-w-xl flex-col gap-4">{detailsFields}</div>
                  {summaryAside}
                </div>
              ) : null}
            </section>
            <div id="sec-categories" className={card}>{categoriesSection}</div>
            {!builtin && customizeSection ? <div id="sec-lines" className={card}>{customizeSection}</div> : null}
            {!builtin && piecesSection ? <div id="sec-pieces" className={card}>{piecesSection}</div> : null}
            {!builtin && assemblySection ? <div id="sec-3d" className={card}>{assemblySection}</div> : null}
            {!builtin && foldSection ? <div id="sec-fold" className={card}>{foldSection}</div> : null}
            {builtin ? <div id="sec-windows" className={card}>{windowsSection}</div> : null}
            {hasView ? (
              <section id="sec-view" aria-labelledby="s-view" className={card}>
                <div className={`mb-4 flex items-center gap-1.5 ${sectionBar}`}>
                  <h2 id="s-view" className="text-lg font-semibold">Starting 3D view</h2>
                  <InfoTip label="Starting 3D view">Set how the 3D preview looks when a client opens this template. It is saved on its own, not with the Save button below.{!builtin && !foldOk ? " Save the 3D fold first." : split && assembly !== initial.assembly ? " It shows the 3D setup as it was saved." : ""}</InfoTip>
                </div>
                <ViewSettingsInline slug={initial.slug} watermark={watermark} windows={windows} reloadKey={savedCount} onSaved={setStartView} />
              </section>
            ) : null}
          </div>
        </div>

        <div hidden={quickOpen} className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t bg-background/95 px-4 py-3 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 backdrop-blur" role="region" aria-label="Save">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 font-medium">Status {statusSelect}</label>
              {statusTip}
            </div>
            <span aria-live="polite">
              {problems.length ? <span className="text-destructive">{problems[0]}</span> : dirty ? <span className="font-medium">Unsaved changes</span> : null}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
            <Link href="/doraadmin/templates" className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">Back to list</Link>
            {sourceOk && sourceUrl.trim() ? (
              <a href={sourceUrl.trim()} target="_blank" rel="noopener noreferrer" title={`Open the source page: ${sourceUrl.trim()}`} className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">Source ↗</a>
            ) : null}
            {isPublicStatus(initial.status) ? (
              <Link href={`/template/dieline/${initial.slug}`} target="_blank" rel="noopener" className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">Open public page ↗</Link>
            ) : (
              <span className="text-sm text-muted-foreground" title="Clients do not see templates with the status Draft or Hide">Not public</span>
            )}
            <Button type="button" className="h-10" disabled={!canSave} onClick={() => void save()} title="Ctrl/Cmd + S">
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // ---- create mode: the stepper
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Add template" description="Upload an SVG dieline, choose what each line means, and set how it folds in 3D." actions={
      <ol className="flex max-w-full gap-1 overflow-x-auto rounded-xl border bg-card p-1 shadow-xs" aria-label="Steps">
        {steps.map((s, i) => (
          <li key={s} className="shrink-0">
            <button
              type="button"
              disabled={i > step}
              onClick={() => setStep(i)}
              aria-current={i === step ? "step" : undefined}
              className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none ${i === step ? "bg-accent font-medium text-accent-foreground" : i < step ? "text-foreground hover:bg-muted" : "cursor-not-allowed text-muted-foreground/70"}`}
            >
              <span className={`grid size-5 place-items-center rounded-full text-xs ${i < step ? "bg-primary text-primary-foreground" : i === step ? "bg-primary text-primary-foreground" : "border"}`}>{i < step ? <Check className="size-3" strokeWidth={3} aria-hidden /> : i + 1}</span>
              {s}
            </button>
          </li>
        ))}
      </ol>
      } />

      <div className="rounded-2xl border bg-card p-5 shadow-xs sm:p-7">
      {stepName === "Categories" ? categoriesSection : null}
      {stepName === "SVG file" ? svgSection : null}
      {stepName === "Clean up" ? cleanupSection : null}
      {stepName === "Customize" ? customizeSection : null}
      {stepName === "Pieces" ? piecesSection : null}
      {stepName === "3D setup" ? assemblySection : null}
      {stepName === "3D fold" ? foldSection : null}
      {stepName === "Details" || stepName === "Details & publish" ? (
        <section aria-labelledby="s-det" className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex max-w-xl flex-col gap-4">
            <h2 id="s-det" className="text-lg font-semibold">Details</h2>
            {detailsFields}
            {backgroundFieldset}
          </div>
          {summaryAside}
        </section>
      ) : null}

      {/* Sticky: Back / Next stay at the bottom of the window while the step scrolls. Quick sort takes the very bottom, so the bar steps aside then. */}
      <div hidden={quickOpen} className="sticky bottom-0 z-10 -mx-5 -mb-5 mt-7 flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t bg-card/95 px-5 py-3 backdrop-blur sm:-mx-7 sm:-mb-7 sm:px-7" role="region" aria-label="Steps navigation">
        <div className="flex items-center gap-2">
          <Link href="/doraadmin/templates" className="text-sm font-medium text-red-600 underline underline-offset-4 hover:text-red-700">Cancel</Link>
        </div>
        <div className="flex items-center gap-3">
          {blocker ? <span className="text-sm text-muted-foreground">{blocker}</span> : stepName === "Categories" ? <span className="text-sm text-muted-foreground">{categoryIds.length} selected</span> : null}
          {step > 0 ? <Button type="button" variant="outline" className="h-10" onClick={() => setStep(step - 1)}>Back</Button> : null}
          {step < steps.length - 1 ? (
            <Button type="button" className="h-10" disabled={!canNext} onClick={() => setStep(step + 1)}>Next</Button>
          ) : (
            <Button type="button" className="h-10" disabled={saving || !nameOk || !slugOk || !sourceOk} onClick={() => void save()}>
              {saving ? "Saving…" : mode === "create" ? "Create template" : "Save changes"}
            </Button>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
