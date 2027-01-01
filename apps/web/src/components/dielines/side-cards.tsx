"use client";

import { useEffect, useRef } from "react";
import { Box, Check, DraftingCompass, FileText, PenTool, Play, RotateCcw, Spline, type LucideIcon } from "lucide-react";
import type { DielineGeometry, WatermarkSpec } from "@packaging/dieline-engine";
import { ILLUSTRATOR_PROFILES } from "@packaging/render-print/profiles";
import { CartonView, type CartonViewHandle } from "@/components/viewer3d/carton-view";
import { boardLookOf } from "@/lib/board-look";
import { useAutoFocus } from "@/components/viewer3d/auto-focus";
import { playMs, playPace } from "@/components/viewer3d/play-time";
import { usePaperPattern } from "@/components/viewer3d/paper-pattern-provider";
import { GridToggle } from "@/components/viewer3d/grid-toggle";
import { RotationControls } from "@/components/viewer3d/rotation-controls";
import type { ViewSettings } from "@/lib/view-settings";
import { RangeSlider } from "@/components/ui/range-slider";

export type DownloadFormat = "ai" | "pdf" | "dxf" | "svg" | "glb";

/** Look of one format card: its icon and colours (full class names so Tailwind finds them). */
interface FormatTone {
  readonly icon: LucideIcon;
  /** Icon tile. */
  readonly tile: string;
  /** Card when it is the chosen one. */
  readonly on: string;
  /** Card hover. */
  readonly hover: string;
  /** Check mark on the chosen card. */
  readonly check: string;
}

const FORMAT_TONES: Record<DownloadFormat, FormatTone> = {
  ai: {
    icon: PenTool,
    tile: "bg-orange-100 text-orange-600 dark:bg-orange-500/15 dark:text-orange-300",
    on: "border-orange-400 bg-orange-50 ring-1 ring-orange-400 dark:bg-orange-500/10",
    hover: "hover:border-orange-300 hover:bg-orange-50/60 dark:hover:bg-orange-500/5",
    check: "bg-orange-500",
  },
  pdf: {
    icon: FileText,
    tile: "bg-red-100 text-red-600 dark:bg-red-500/15 dark:text-red-300",
    on: "border-red-400 bg-red-50 ring-1 ring-red-400 dark:bg-red-500/10",
    hover: "hover:border-red-300 hover:bg-red-50/60 dark:hover:bg-red-500/5",
    check: "bg-red-500",
  },
  dxf: {
    icon: DraftingCompass,
    tile: "bg-sky-100 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300",
    on: "border-sky-400 bg-sky-50 ring-1 ring-sky-400 dark:bg-sky-500/10",
    hover: "hover:border-sky-300 hover:bg-sky-50/60 dark:hover:bg-sky-500/5",
    check: "bg-sky-500",
  },
  svg: {
    icon: Spline,
    tile: "bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300",
    on: "border-emerald-400 bg-emerald-50 ring-1 ring-emerald-400 dark:bg-emerald-500/10",
    hover: "hover:border-emerald-300 hover:bg-emerald-50/60 dark:hover:bg-emerald-500/5",
    check: "bg-emerald-500",
  },
  glb: {
    icon: Box,
    tile: "bg-violet-100 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300",
    on: "border-violet-400 bg-violet-50 ring-1 ring-violet-400 dark:bg-violet-500/10",
    hover: "hover:border-violet-300 hover:bg-violet-50/60 dark:hover:bg-violet-500/5",
    check: "bg-violet-500",
  },
};

export const DOWNLOAD_FORMATS: { value: DownloadFormat; label: string; ext: string; hint: string }[] = [
  { value: "ai", label: "Illustrator", ext: ".ai", hint: "PDF-compatible .ai for the chosen Illustrator version, die lines as named spot colours on their own layers." },
  { value: "pdf", label: "PDF", ext: ".pdf", hint: "Vector PDF, die lines as named spot colours on their own layers, trim and bleed boxes set." },
  { value: "dxf", label: "DXF", ext: ".dxf", hint: "Cut and crease lines only, on CUT and CREASE layers, in millimetres." },
  { value: "svg", label: "SVG", ext: ".svg", hint: "Vector, millimetre units, named layers." },
  { value: "glb", label: "3D model", ext: ".glb", hint: "The folded carton as shown in the preview, in metres." },
];

/** Folded carton with an Open/Close slider. 0 = flat sheet, 1 = closed. */
export function FoldPreview({
  geo,
  progress,
  onProgress,
  color,
  viewRef,
  initialView = null,
  large = false,
  thickness = 0,
  watermark = null,
  materialId,
  pattern,
  unit,
  onReady,
  onPanelHover,
  wrapped = false,
  stops,
}: {
  /** Hard boards wrapped in paper: no bare board is seen, not on the cut edges and not inside. */
  wrapped?: boolean;
  /** Fold amounts (0..1) with a name, as buttons next to the slider. Absent = the slider says Open and Close at its ends. */
  stops?: readonly { label: string; at: number }[] | undefined;
  /** Called once when the box has been built and drawn. */
  onReady?: () => void;
  /** Told which panel the mouse is over on the 3D box (null when none). */
  onPanelHover?: (id: string | null) => void;
  /** The unit the sizes tool (bottom right) shows; its own mm | in switch when absent. */
  unit?: "mm" | "in";
  /** Board family, or the paper around hard boards (units.ts id): decides the look of the inside, the cut edge and the paper pattern. */
  materialId?: string;
  /** The paper pattern the customer picked for that board; none = the one of the site. */
  pattern?: string | null;
  /** Board thickness in mm, shown as the thickness of the panels in 3D. */
  thickness?: number;
  /** Printed faintly on the outside of the box; null = none. */
  watermark?: WatermarkSpec | null;
  initialView?: ViewSettings | null;
  /** Fill the space it is in (the centre of the page) instead of a small card. */
  large?: boolean;
  geo: DielineGeometry;
  progress: number;
  onProgress: (p: number) => void;
  color: string;
  viewRef: React.RefObject<CartonViewHandle | null>;
}) {
  const look = wrapped ? { inside: color, edge: color, flute: false } : boardLookOf(materialId);
  const paper = usePaperPattern(materialId, pattern);
  const anim = useRef<number | null>(null);
  const autoFocus = useAutoFocus();
  const stop = () => {
    if (anim.current) cancelAnimationFrame(anim.current);
    anim.current = null;
  };
  useEffect(() => () => {
    if (anim.current) cancelAnimationFrame(anim.current); // put away while it plays: the fold amount lives on in the page
  }, []);
  const glide = (from: number, to: number, ms: number, pace = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)) => {
    stop();
    let start: number | null = null;
    const step = (now: number) => {
      start ??= now;
      const t = Math.min(1, (now - start) / ms);
      onProgress(from + (to - from) * pace(t));
      anim.current = t < 1 ? requestAnimationFrame(step) : null;
    };
    anim.current = requestAnimationFrame(step);
  };
  const play = () => {
    const from = progress >= 0.99 ? 0 : progress;
    glide(from, 1, playMs(geo.foldTree, from), playPace);
  };
  return (
    <section aria-label="3D preview" className={`relative overflow-hidden rounded-2xl border bg-muted/40 ${large ? "flex min-h-0 flex-1 flex-col" : "shrink-0"}`}>
      <CartonView ref={viewRef} {...(onPanelHover ? { onPanelHover } : {})} className={large ? "min-h-0 w-full flex-1" : "h-56 w-full"} geo={geo} texture={null} textureRect={null} progress={progress} outsideColor={color} insideColor={look.inside} thickness={thickness} watermark={watermark} paper={paper} boardEdge={{ color: look.edge, flute: look.flute, wrapped }} initialView={initialView} autoFocus={autoFocus} {...(onReady ? { onReady } : {})} />
      <div className="flex items-center gap-2 border-t bg-background px-3 py-2 text-xs">
        {stops ? (
          <span role="group" aria-label="Show the box" className="flex rounded-md border p-0.5">
            {stops.map((s) => (
              <button key={s.label} type="button" aria-pressed={Math.abs(progress - s.at) < 0.005} onClick={() => glide(progress, s.at, Math.max(500, 4200 * Math.abs(s.at - progress)))} className="rounded px-1.5 py-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none aria-pressed:bg-muted aria-pressed:text-foreground">
                {s.label}
              </button>
            ))}
          </span>
        ) : null}
        <label className="flex min-w-0 flex-1 items-center gap-2">
          {stops ? null : "Open"}
          <RangeSlider
            min={0}
            max={100}
            value={Math.round(progress * 100)}
            aria-label="Fold amount: open to closed"
            className="min-w-0 flex-1"
            onChange={(e) => {
              stop(); // the person takes over from the animation
              onProgress(Number(e.target.value) / 100);
            }}
          />
          {stops ? null : "Close"}
        </label>
        <button type="button" aria-label="Play fold animation" className="flex size-7 items-center justify-center rounded-md border hover:bg-muted" onClick={play}>
          <Play className="size-3.5" />
        </button>
        <button type="button" aria-label="Reset camera" className="flex size-7 items-center justify-center rounded-md border hover:bg-muted" onClick={() => viewRef.current?.resetView()}>
          <RotateCcw className="size-3.5" />
        </button>
      </div>
      <GridToggle viewRef={viewRef} unit={unit} />
      <RotationControls viewRef={viewRef} />
    </section>
  );
}

export function FormatCard({
  formats = DOWNLOAD_FORMATS,
  format,
  onFormat,
  profile,
  onProfile,
  checks,
  unverified,
  pieces = 0,
  result,
}: {
  /** Formats offered (the 3D model is left out for flat-only dielines). */
  formats?: typeof DOWNLOAD_FORMATS;
  format: DownloadFormat;
  onFormat: (f: DownloadFormat) => void;
  profile: string;
  onProfile: (p: string) => void;
  checks: { pass: number; total: number };
  unverified: readonly string[];
  /** Number of separate pieces of a split template; 0 = one ordinary dieline. */
  pieces?: number;
  result: { ok: boolean; title: string; notes: string[] } | null;
}) {
  const meta = DOWNLOAD_FORMATS.find((f) => f.value === format)!;
  const profiles = ILLUSTRATOR_PROFILES.filter((p) => p.ai);
  const effective = profiles.some((p) => p.id === profile) ? profile : profiles[0]!.id;
  return (
    <section aria-label="Download" className="flex shrink-0 flex-col gap-4 rounded-2xl border p-4">
      <h2 className="font-semibold">File formats</h2>
      <div role="radiogroup" aria-label="File format" className="grid grid-cols-2 gap-2">
        {formats.map((f) => {
          const tone = FORMAT_TONES[f.value];
          const Icon = tone.icon;
          const on = format === f.value;
          return (
            <button
              key={f.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onFormat(f.value)}
              className={`relative flex items-center gap-2.5 rounded-xl border px-2.5 py-2.5 text-left text-sm transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none ${on ? tone.on : tone.hover}`}
            >
              <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${tone.tile}`} aria-hidden>
                <Icon className="size-4" />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="font-medium whitespace-nowrap">{f.label}</span>
                <span className="text-xs text-muted-foreground">{f.ext}</span>
              </span>
              {on ? (
                <span className={`absolute right-1.5 bottom-1.5 grid size-4 place-items-center rounded-full text-white ${tone.check}`} aria-hidden>
                  <Check className="size-3" strokeWidth={3} />
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">{meta.hint}</p>

      {format === "ai" ? (
        <div className="flex flex-col gap-1">
          <label htmlFor="ai-version" className="text-xs font-medium">Illustrator version</label>
          <select id="ai-version" value={effective} onChange={(e) => onProfile(e.target.value)} aria-describedby="ai-version-hint" className="h-9 rounded-lg border border-input bg-background px-2 text-sm">
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>{p.label}{p.tested ? "" : " (untested)"}</option>
            ))}
          </select>
          <p id="ai-version-hint" className="text-xs text-amber-700 dark:text-amber-400">Untested: not yet opened in that real Illustrator version. Check before sending to print.</p>
        </div>
      ) : null}

      <p className="text-xs text-muted-foreground">Press <span className="font-medium text-foreground">Download the dieline</span> at the top to get the {meta.label} file ({meta.ext}).</p>

      {result ? (
        <div role={result.ok ? "status" : "alert"} className={`rounded-md border px-3 py-2 text-sm ${result.ok ? "" : "border-destructive/40 bg-destructive/10 text-destructive"}`}>
          <p className="font-medium">{result.title}</p>
          {result.notes.length ? (
            <ul className="mt-1 list-disc pl-5 text-xs">
              {result.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div>
        <h3 className="mb-1 text-sm font-medium">You will get</h3>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          <li>True size in millimetres, die lines only (add artwork in the editor, then export from there).</li>
          {pieces > 0 ? (
            <li>All {pieces} pieces next to each other on one sheet, with their cut and crease lines. The bleed of the papers is not in the file.</li>
          ) : (
            <>
              <li>Geometry checked by the engine: {checks.pass} of {checks.total} checks pass.</li>
              <li>The view toggles (dimensions, bleed, safe area, glue) apply to the download where the format can show them.</li>
            </>
          )}
          {unverified.length ? <li>Built-in defaults for {unverified.join(", ")}: confirm with your printer.</li> : null}
        </ul>
      </div>
    </section>
  );
}
