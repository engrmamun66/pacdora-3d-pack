"use client";

import { useState } from "react";
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter, AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, Circle, Group, ImagePlus, Loader2, MousePointerClick, Replace, RotateCcw, RotateCw, Shapes, Slash, Square, Type, Ungroup, Wallpaper } from "lucide-react";
import { ARTWORK_FONTS, type ArtworkObject, type BoxBackground } from "@packaging/schema";
import { BackgroundPanel } from "./background-panel";
import { assetUrl } from "./fabric-map";
import type { AlignMode, NewObjectKind } from "./editor-controller";
import { ColorField, NumberField, PercentField, SelectField, TextField, ToggleField } from "./fields";

type Patch = Partial<ArtworkObject>;

const ALIGN: { mode: AlignMode; label: string; Icon: typeof AlignStartVertical }[] = [
  { mode: "left", label: "Align left", Icon: AlignStartVertical },
  { mode: "hcenter", label: "Align centre (horizontal)", Icon: AlignCenterVertical },
  { mode: "right", label: "Align right", Icon: AlignEndVertical },
  { mode: "top", label: "Align top", Icon: AlignStartHorizontal },
  { mode: "vcenter", label: "Align middle (vertical)", Icon: AlignCenterHorizontal },
  { mode: "bottom", label: "Align bottom", Icon: AlignEndHorizontal },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-b px-3 py-3">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function AlignBar({ onAlign, disabled, target = "its panel" }: { onAlign: (m: AlignMode) => void; disabled: boolean; /** Words for the tooltip: what it aligns to. */ target?: string }) {
  return (
    <div className="flex gap-1">
      {ALIGN.map(({ mode, label, Icon }) => (
        <button key={mode} type="button" title={`${label} (to ${target})`} aria-label={label} disabled={disabled} onClick={() => onAlign(mode)} className="flex size-7 items-center justify-center rounded-md border hover:bg-muted disabled:opacity-40">
          <Icon className="size-3.5" />
        </button>
      ))}
    </div>
  );
}

/** What the multi-selection panel can do (all act on the whole selection). */
export interface MultiActions {
  /** Count of objects in the selection. */
  count: number;
  canGroup: boolean;
  canUngroup: boolean;
  onGroup: () => void;
  onUngroup: () => void;
  onAlign: (m: AlignMode, to: "panel" | "selection") => void;
  onDistribute: (axis: "h" | "v") => void;
  /** Factor, 1 = unchanged. */
  onScale: (factor: number) => void;
  /** Degrees, clockwise. */
  onRotate: (deg: number) => void;
}

const iconBtn = "flex h-7 items-center justify-center gap-1 rounded-md border px-2 text-xs hover:bg-muted disabled:opacity-40";

/** Several objects chosen: align them, group them, make them bigger or smaller, turn them. */
function MultiPanel({ m }: { m: MultiActions }) {
  const [to, setTo] = useState<"selection" | "panel">("selection");
  const [percent, setPercent] = useState("110");
  const [degrees, setDegrees] = useState("15");
  const num = (v: string) => (v.trim() === "" ? NaN : Number(v));
  return (
    <>
      <Section title={`${m.count} objects`}>
        <div role="radiogroup" aria-label="Align to" className="grid grid-cols-2 gap-1 rounded-md bg-muted p-0.5 text-xs">
          {(["selection", "panel"] as const).map((v) => (
            <label key={v} className={`cursor-pointer rounded px-2 py-1 text-center ${to === v ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}>
              <input type="radio" name="align-to" className="sr-only" checked={to === v} onChange={() => setTo(v)} />
              {v === "selection" ? "To selection" : "To panel"}
            </label>
          ))}
        </div>
        <AlignBar onAlign={(mode) => m.onAlign(mode, to)} disabled={false} target={to === "selection" ? "the selection" : "its panel"} />
        <div className="flex gap-1">
          <button type="button" className={iconBtn} disabled={m.count < 3} title="Space out evenly, left to right (3 or more objects)" aria-label="Distribute horizontally" onClick={() => m.onDistribute("h")}><AlignHorizontalDistributeCenter className="size-3.5" /> Spread across</button>
          <button type="button" className={iconBtn} disabled={m.count < 3} title="Space out evenly, top to bottom (3 or more objects)" aria-label="Distribute vertically" onClick={() => m.onDistribute("v")}><AlignVerticalDistributeCenter className="size-3.5" /> Spread down</button>
        </div>
      </Section>
      <Section title="Group">
        <div className="flex gap-1">
          <button type="button" className={iconBtn} disabled={!m.canGroup} title="Group (Ctrl/Cmd+G): they move, resize and turn together" onClick={m.onGroup}><Group className="size-3.5" /> Group</button>
          <button type="button" className={iconBtn} disabled={!m.canUngroup} title="Ungroup (Shift+Ctrl/Cmd+G)" onClick={m.onUngroup}><Ungroup className="size-3.5" /> Ungroup</button>
        </div>
      </Section>
      <Section title="Size and rotation">
        <div className="flex items-center gap-1">
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            Scale
            <input aria-label="Scale by percent" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") m.onScale(num(percent) / 100); }} className="h-7 w-14 rounded-md border bg-background px-1.5 text-right text-xs text-foreground" />
            %
          </label>
          <button type="button" className={iconBtn} disabled={!(num(percent) > 0)} onClick={() => m.onScale(num(percent) / 100)}>Apply</button>
        </div>
        <p className="text-[11px] text-muted-foreground">100 keeps the size; 50 halves it, 200 doubles it. You can also drag the corner handles on the canvas.</p>
        <div className="flex items-center gap-1">
          <button type="button" className={iconBtn} title="Turn 90° anticlockwise" aria-label="Turn 90 degrees anticlockwise" onClick={() => m.onRotate(-90)}><RotateCcw className="size-3.5" /> 90°</button>
          <button type="button" className={iconBtn} title="Turn 90° clockwise" aria-label="Turn 90 degrees clockwise" onClick={() => m.onRotate(90)}><RotateCw className="size-3.5" /> 90°</button>
          <input aria-label="Turn by degrees" inputMode="decimal" value={degrees} onChange={(e) => setDegrees(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") m.onRotate(num(degrees)); }} className="ml-1 h-7 w-12 rounded-md border bg-background px-1.5 text-right text-xs" />
          <span className="text-xs text-muted-foreground">°</span>
          <button type="button" className={iconBtn} disabled={!Number.isFinite(num(degrees))} onClick={() => m.onRotate(num(degrees))}>Turn</button>
        </div>
        <p className="text-[11px] text-muted-foreground">Or drag the round handle above the selection.</p>
      </Section>
    </>
  );
}

type View = "artwork" | "background";

type SelectionProps = {
  object: ArtworkObject | null;
  selectionCount: number;
  onPatch: (p: Patch) => void;
  /** Show an opacity (0 to 1) on the dieline while the slider is dragged; nothing is saved. */
  onPreviewOpacity: (opacity: number) => void;
  onAlign: (m: AlignMode) => void;
  onLock: (locked: boolean) => void;
  /** Choose another picture from the computer for the selected image. */
  onReplacePicture: () => void;
  uploading: boolean;
  multi: MultiActions;
};

type AddProps = {
  onAdd: (kind: NewObjectKind) => void;
  /** Choose a picture from the computer; it goes on the dieline. */
  onAddPicture: () => void;
  uploading: boolean;
  /** How many texts, pictures and shapes are on the box. */
  count: number;
};

const addBtn = "flex min-w-0 items-center justify-center gap-1.5 rounded-lg border bg-background text-xs font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
const SHAPES = [["rect", "Rectangle", Square], ["ellipse", "Ellipse", Circle], ["line", "Line", Slash]] as const;

/** The Artwork tab while nothing is selected: what can be done there, and buttons to put something on the box. */
function NoSelection({ add, movingBackground, onOpenBackground }: { add: AddProps; /** A background picture has the blue frame on the dieline: it looks selected, but its settings are in the other tab. */ movingBackground: boolean; onOpenBackground: () => void }) {
  return (
    <div className="flex flex-col gap-4 border-b px-3 py-4">
      {movingBackground ? (
        <div className="flex flex-col gap-2 rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-900 dark:bg-blue-950/40">
          <p className="flex items-center gap-1.5 text-sm font-medium"><Wallpaper className="size-4 shrink-0" aria-hidden /> This picture is a background</p>
          <p className="text-xs text-muted-foreground">The picture in the blue frame covers the box behind your artwork. Its settings are in the Background tab.</p>
          <button type="button" onClick={onOpenBackground} className={`${addBtn} h-8`}>Open Background</button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-1 px-3 pt-2 text-center">
          <MousePointerClick className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium">{add.count > 0 ? "Nothing selected" : "No artwork yet"}</p>
          <p className="text-xs text-muted-foreground">{add.count > 0 ? "Click a text, picture or shape on the dieline to change its size, place and colours here." : "Add a text, a picture or a shape to the box, then change it here."}</p>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => add.onAdd("text")} className={`${addBtn} h-10`}><Type className="size-4 shrink-0" aria-hidden /> Add text</button>
        <button type="button" onClick={add.onAddPicture} disabled={add.uploading} title="PNG or JPEG from your computer, max 10 MB. You can also paste one (Ctrl/Cmd+V)" className={`${addBtn} h-10`}>{add.uploading ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : <ImagePlus className="size-4 shrink-0" aria-hidden />} {add.uploading ? "Uploading…" : "Add picture"}</button>
      </div>
      <div role="group" aria-label="Add shape" className="flex flex-col gap-1.5">
        <p className="text-xs text-muted-foreground">Add shape</p>
        <div className="grid grid-cols-3 gap-2">
          {SHAPES.map(([kind, label, Icon]) => (
            <button key={kind} type="button" onClick={() => add.onAdd(kind)} className={`${addBtn} h-14 flex-col`}><Icon className="size-4 shrink-0" aria-hidden /> {label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * What is on the dieline and how it looks, behind two tabs: Artwork (the settings of what is selected) and Background (the pictures that cover the
 * box). Selecting something opens Artwork, and Background comes back when nothing is selected; a click on a tab goes to the other one meanwhile,
 * so the background can be reached at any time.
 */
export function PropertiesPanel({
  fill = false,
  add,
  background,
  ...selection
}: SelectionProps & {
  add: AddProps;
  /** The panel has a whole tab for itself (compact layout): it takes all the height and scrolls by itself. */
  fill?: boolean;
  background: {
    /** The background pictures, bottom to top, and the chosen one (-1 = none). */
    layers: BoxBackground[];
    selected: number;
    max: number;
    onSelect: (i: number) => void;
    onRemove: (i: number) => void;
    onMove: (i: number, delta: -1 | 1) => void;
    assets: { id: string; fileName: string }[];
    /** File name by image id, for the layer list. */
    names: Record<string, string>;
    library: { id: string; name: string }[];
    uploading: boolean;
    /** The picture is being moved and resized on the dieline. */
    editing: boolean;
    /** The pictures are shown paler on the dieline (View options). */
    soft: boolean;
    onToggleEdit: () => void;
    onPatch: (i: number, p: Partial<BoxBackground>) => void;
    onPreviewOpacity: (i: number, opacity: number) => void;
    onPick: (assetId: string, replace?: number) => void | Promise<void>;
    onPickLibrary: (pictureId: string, name: string, replace?: number) => void | Promise<void>;
    onUpload: (replace?: number) => void;
    onDeleteAsset: (id: string, name: string) => void;
  };
}) {
  const { object, selectionCount } = selection;
  const wanted: View = selectionCount > 0 ? "artwork" : "background";
  const [view, setView] = useState<View>(wanted);
  // Another thing was chosen on the dieline (or nothing any more, or another background): show the tab it belongs to.
  const chosen = selectionCount > 0 ? (object?.id ?? `${selectionCount} objects`) : `background ${background.selected} ${background.editing}`;
  const [seen, setSeen] = useState(chosen);
  if (seen !== chosen) {
    setSeen(chosen);
    setView(wanted);
  }
  const tab = (v: View, label: string, Icon: typeof Shapes, count: number, countLabel: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={view === v}
      onClick={() => setView(v)}
      className={`-mb-px flex h-10 flex-1 items-center justify-center gap-1.5 border-b-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${view === v ? "border-primary font-semibold" : "border-transparent font-medium text-muted-foreground hover:text-foreground"}`}
    >
      <Icon className="size-4" aria-hidden /> {label}
      {count > 0 ? <span title={countLabel} className="grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums">{count}</span> : null}
    </button>
  );
  return (
    <div className={fill ? "flex h-full flex-col" : undefined}>
      <div role="tablist" aria-label="What to change" className="sticky top-0 z-10 flex shrink-0 border-b bg-background">
        {tab("artwork", "Artwork", Shapes, selectionCount, `${selectionCount} selected`)}
        {tab("background", "Background", Wallpaper, background.layers.length, `${background.layers.length} on the box`)}
      </div>
      <div className={fill ? "flex min-h-0 flex-1 flex-col overflow-auto" : undefined}>
        {view === "background" ? <BackgroundPanel fill={fill} {...background} /> : selectionCount === 0 ? (
          <NoSelection add={add} movingBackground={background.editing} onOpenBackground={() => setView("background")} />
        ) : <SelectionSettings {...selection} />}
      </div>
    </div>
  );
}

/** The settings of what is selected on the dieline. */
function SelectionSettings({ object, selectionCount, onPatch, onPreviewOpacity, onAlign, onLock, onReplacePicture, uploading, multi }: SelectionProps) {
  if (selectionCount > 1 || !object) {
    return <MultiPanel m={multi} />;
  }
  const o = object;
  const disabled = o.locked;
  return (
    <div className={disabled ? "[&_input:not([data-keep])]:pointer-events-none [&_input:not([data-keep])]:opacity-60" : undefined}>
      <Section title={o.type === "text" ? "Text" : o.type === "image" ? "Image" : o.type[0]!.toUpperCase() + o.type.slice(1)}>
        {o.type === "image" ? (
          <div className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- private route, cached by URL */}
            <img src={assetUrl(o.assetId)} alt="" className="size-10 shrink-0 rounded-md border bg-muted object-contain" />
            <button type="button" onClick={onReplacePicture} disabled={disabled || uploading} title="Choose another picture from your computer. Its place, angle and layer stay" className={`${addBtn} h-8 flex-1`}>
              {uploading ? <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden /> : <Replace className="size-3.5 shrink-0" aria-hidden />} {uploading ? "Uploading…" : "Replace picture"}
            </button>
          </div>
        ) : null}
        <TextField label="Name" value={o.name} maxLength={80} onCommit={(name) => onPatch({ name })} />
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-xs text-muted-foreground">Locked</span>
          <input data-keep type="checkbox" className="size-4" checked={o.locked} onChange={(e) => onLock(e.target.checked)} aria-label="Locked" />
        </div>
        <ToggleField label="Visible" checked={o.visible} onCommit={(visible) => onPatch({ visible })} />
      </Section>
      <Section title="Position">
        <p className="text-[11px] text-muted-foreground">On panel: <span className="font-medium text-foreground">{o.panelId ?? "sheet"}</span> (offset from its centre)</p>
        <NumberField label="X offset" value={o.dx} suffix="mm" onCommit={(dx) => onPatch({ dx })} />
        <NumberField label="Y offset" value={o.dy} suffix="mm" onCommit={(dy) => onPatch({ dy })} />
        <NumberField label="Rotation" value={o.angle} step={1} min={-360} max={360} suffix="°" decimals={1} onCommit={(angle) => onPatch({ angle })} />
        <PercentField label="Opacity" value={Math.round(o.opacity * 100)} onPreview={(v) => onPreviewOpacity(v / 100)} onCommit={(v) => onPatch({ opacity: v / 100 })} />
        <AlignBar onAlign={onAlign} disabled={disabled} />
      </Section>
      {o.type === "text" ? (
        <Section title="Typography">
          <TextField label="Text" multiline maxLength={5000} value={o.text} onCommit={(text) => onPatch({ text })} />
          <SelectField label="Font" value={o.fontFamily} options={ARTWORK_FONTS.map((f) => ({ value: f, label: f }))} onCommit={(fontFamily) => onPatch({ fontFamily })} />
          <NumberField label="Size" value={o.fontSizePt} step={1} min={1} max={1000} suffix="pt" decimals={1} onCommit={(fontSizePt) => onPatch({ fontSizePt })} />
          <SelectField label="Weight" value={o.fontWeight} options={[{ value: "normal", label: "Regular" }, { value: "bold", label: "Bold" }]} onCommit={(fontWeight) => onPatch({ fontWeight })} />
          <SelectField label="Style" value={o.fontStyle} options={[{ value: "normal", label: "Normal" }, { value: "italic", label: "Italic" }]} onCommit={(fontStyle) => onPatch({ fontStyle })} />
          <SelectField label="Align" value={o.textAlign} options={[{ value: "left", label: "Left" }, { value: "center", label: "Centre" }, { value: "right", label: "Right" }]} onCommit={(textAlign) => onPatch({ textAlign })} />
          <NumberField label="Line height" value={o.lineHeight} step={0.05} min={0.5} max={4} onCommit={(lineHeight) => onPatch({ lineHeight })} />
          <NumberField label="Box width" value={o.width} min={0.1} max={5000} suffix="mm" onCommit={(width) => onPatch({ width })} />
          <ColorField label="Colour" value={o.fill} onCommit={(fill) => fill && onPatch({ fill })} />
        </Section>
      ) : null}
      {o.type === "image" ? (
        <Section title="Size">
          <NumberField label="Width" value={o.width} min={0.1} max={5000} suffix="mm" onCommit={(width) => onPatch({ width, height: (o.height * width) / o.width })} />
          <NumberField label="Height" value={o.height} min={0.1} max={5000} suffix="mm" onCommit={(height) => onPatch({ height, width: (o.width * height) / o.height })} />
          <ToggleField label="Flip horiz." checked={o.flipX} onCommit={(flipX) => onPatch({ flipX })} />
          <ToggleField label="Flip vert." checked={o.flipY} onCommit={(flipY) => onPatch({ flipY })} />
        </Section>
      ) : null}
      {o.type === "rect" || o.type === "ellipse" ? (
        <Section title="Shape">
          <NumberField label="Width" value={o.width} min={0.1} max={5000} suffix="mm" onCommit={(width) => onPatch({ width })} />
          <NumberField label="Height" value={o.height} min={0.1} max={5000} suffix="mm" onCommit={(height) => onPatch({ height })} />
          {o.type === "rect" ? <NumberField label="Corner radius" value={o.cornerRadius} min={0} max={2500} suffix="mm" onCommit={(cornerRadius) => onPatch({ cornerRadius })} /> : null}
          <ColorField label="Fill" value={o.fill} allowNone onCommit={(fill) => onPatch({ fill })} />
          <ColorField label="Stroke" value={o.stroke} allowNone onCommit={(stroke) => onPatch(stroke ? { stroke, strokeWidth: o.strokeWidth || 0.5 } : { stroke: null, strokeWidth: 0 })} />
          {o.stroke ? <NumberField label="Stroke width" value={o.strokeWidth} step={0.1} min={0} max={100} suffix="mm" onCommit={(strokeWidth) => onPatch({ strokeWidth })} /> : null}
        </Section>
      ) : null}
      {o.type === "line" ? (
        <Section title="Line">
          <NumberField label="Length" value={o.length} min={0.1} max={5000} suffix="mm" onCommit={(length) => onPatch({ length })} />
          <ColorField label="Colour" value={o.stroke} onCommit={(stroke) => stroke && onPatch({ stroke })} />
          <NumberField label="Width" value={o.strokeWidth} step={0.1} min={0.05} max={100} suffix="mm" onCommit={(strokeWidth) => onPatch({ strokeWidth })} />
        </Section>
      ) : null}
    </div>
  );
}
