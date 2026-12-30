"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Copy, GripVertical, ImageIcon, LayoutGrid, Plus, Sparkles, Trash2 } from "lucide-react";
import { generateDieline } from "@packaging/dieline-engine";
import { Button } from "@/components/ui/button";
import { RangeSlider } from "@/components/ui/range-slider";
import { SortableList } from "@/components/ui/sortable-list";
import { CartonView, type CartonViewHandle } from "@/components/viewer3d/carton-view";
import { CameraViewGrid } from "@/components/viewer3d/camera-view-grid";
import { addStarterLayouts, createLayout, deleteLayout, getLayoutDesignLook, reorderLayouts, setIconBox, setIconStyle, setLayoutIcon, updateLayout } from "@/app/doraadmin/template-layout-actions";
import { MAX_BOXES, MAX_ITEMS, MAX_REPEAT, PRESETS, defaultLayoutSpec, layoutInstances, newBoxItem, presetSpec, type BoxItem, type LayoutItem, type LayoutSpec, type Repeat } from "@/lib/scene-layout";
import { notify } from "@/lib/notify";
import { ICON_PAPER } from "@/lib/paper-patterns";
import { SAMPLE_BOXES, SAMPLE_STYLES, designIdOf, designStyle, isDesignStyle, styleCss, type SampleStyle } from "@/lib/sample-boxes";
import { gradientTexture } from "./sample-look";
import { renderArtwork, type RasterRect } from "@/components/editor/artwork-raster";
import { LayoutDesignsDialog } from "./layout-designs-dialog";
import type { LayoutDesignItem } from "@/server/layouts";
import { confirmAction } from "@/lib/confirm";

/** Icons are square pictures of this many pixels. */
const ICON_PX = 300;

const input = "h-9 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** What is being edited: a saved layout (id) or a new one (null). */
interface Draft {
  id: string | null;
  name: string;
  active: boolean;
  spec: LayoutSpec;
}

const newDraft = (n: number): Draft => ({ id: null, name: `Sample ${n}`, active: true, spec: defaultLayoutSpec("row") });

/** A number with a slider: the value is shown next to it and can be typed. */
function Setting({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="grid grid-cols-[7.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <RangeSlider min={min} max={max} step={step} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="flex items-center gap-1">
        <input
          type="number"
          aria-label={`${label}, value`}
          className={`${input} h-8 w-full px-1.5 text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none`}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
          }}
        />
        {unit ? <span className="text-xs text-muted-foreground">{unit}</span> : null}
      </span>
    </label>
  );
}

/**
 * Admin: the layouts customers can pick on a shared template page ("Sample 1", "Sample 2" ...). Pick or add one on the left;
 * set the arrangement and the camera on the right and watch the result on a sample box. The same list serves every template.
 */
export function LayoutManager({ layouts, designs, iconBox, iconStyle }: { layouts: LayoutItem[]; /** Custom designs the sample box can be dressed in (the style "design:<id>"). */ designs: LayoutDesignItem[]; /** The sample box and colour style all icons (and the preview) use. */ iconBox: string; iconStyle: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [draft, setDraft] = useState<Draft>(() => {
    const first = layouts[0];
    return first ? { id: first.id, name: first.name, active: first.active, spec: first.spec } : newDraft(1);
  });
  const view = useRef<CartonViewHandle>(null);
  /** The box being edited (an index into the layout's boxes). */
  const [sel, setSel] = useState(0);
  /** Nothing is open for editing when the page loads: the right side shows an overview until a layout is picked or a new one is started. */
  const [open, setOpen] = useState(false);
  /** The form is split in two tabs (the boxes, and the floor and camera), and the settings of one box in four, so there is little to scroll. */
  const [tab, setTab] = useState<"boxes" | "scene">("boxes");
  const [boxTab, setBoxTab] = useState<"place" | "turn" | "size" | "repeat">("place");

  // The box the preview shows (the layouts work on any box, so the admin can try them on different shapes).
  const [styleId, setStyleId] = useState(SAMPLE_STYLES.some((x) => x.id === iconStyle) || designs.some((d) => designStyle(d.id) === iconStyle) ? iconStyle : SAMPLE_STYLES[0]!.id);
  const design = isDesignStyle(styleId) ? (designs.find((d) => d.id === designIdOf(styleId)) ?? null) : null;
  // A design is a plain light board with its picture painted over it.
  const style = useMemo<SampleStyle>(() => (design ? { id: styleId, label: design.name, outside: "#f4f1ea", inside: "#e6e0d2" } : (SAMPLE_STYLES.find((x) => x.id === styleId) ?? SAMPLE_STYLES[0]!)), [design, styleId]);
  const [boxId, setBoxId] = useState(SAMPLE_BOXES.some((b) => b.id === iconBox) ? iconBox : SAMPLE_BOXES[0]!.id);
  const sample = useMemo(() => {
    const b = SAMPLE_BOXES.find((x) => x.id === boxId) ?? SAMPLE_BOXES[0]!;
    try {
      return generateDieline(b.generatorId, b.params);
    } catch {
      return null;
    }
  }, [boxId]);

  // What the sample box is dressed in. A gradient style is painted at once; a design is its artwork drawn on the sheet (fetched and rendered, so it takes a moment).
  const [designVersion, setDesignVersion] = useState(0);
  const [designLook, setDesignLook] = useState<{ key: string; canvas: HTMLCanvasElement; rect: RasterRect } | null>(null);
  const designKey = design ? `${design.id}:${boxId}:${designVersion}` : null;
  /** Draw a design's artwork on the flat sheet of a sample box: the texture the box is dressed in. */
  const makeDesignLook = async (d: LayoutDesignItem, forBox: string, version: number) => {
    const b = SAMPLE_BOXES.find((x) => x.id === forBox) ?? SAMPLE_BOXES[0]!;
    const data = await getLayoutDesignLook(d.id);
    if (!data) return null;
    const r = await renderArtwork(generateDieline(b.generatorId, b.params), data.artwork, { pxPerMm: 4, background: data.outsideColor });
    return { key: `${d.id}:${forBox}:${version}`, canvas: r.canvas, rect: r.rect };
  };
  useEffect(() => {
    if (!design || !designKey || designLook?.key === designKey) return;
    let live = true;
    makeDesignLook(design, boxId, designVersion)
      .then((l) => live && l && setDesignLook(l))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt when the design, the box or the version changes
  }, [designKey]);
  const gradient = useMemo(() => (sample && !design ? gradientTexture(sample, style) : null), [sample, style, design]);
  const look = design ? (designLook?.key === designKey ? designLook : null) : gradient;

  // The order the list is shown in. It changes at once when a layout is dragged or moved (the page is told afterwards).
  const [ids, setIds] = useState(() => layouts.map((l) => l.id));
  const ordered = ids.flatMap((id) => layouts.find((l) => l.id === id) ?? []);
  const reorder = (next: string[]) => {
    const before = ids;
    setIds(next);
    start(async () => {
      const r = await reorderLayouts(next).catch(() => ({ ok: false, message: "Could not save the order." }));
      if (!r.ok) {
        setIds(before);
        notify.error(r.message);
      } else router.refresh();
    });
  };
  const moveBy = (id: string, by: -1 | 1) => {
    const at = ids.indexOf(id);
    const to = at + by;
    if (at < 0 || to < 0 || to >= ids.length) return;
    const next = [...ids];
    [next[at], next[to]] = [next[to]!, next[at]!];
    reorder(next);
  };

  const run = (fn: () => Promise<{ ok: boolean; message: string }>, after?: () => void) =>
    start(async () => {
      try {
        const r = await fn();
        if (r.ok) {
          notify.success(r.message);
          after?.();
          router.refresh();
        } else notify.error(r.message);
      } catch {
        notify.error("Could not complete the action. Please try again.");
      }
    });

  const set = (patch: Partial<LayoutSpec>) => setDraft((d) => ({ ...d, spec: { ...d.spec, ...patch } }));
  const pick = (l: LayoutItem) => {
    setDraft({ id: l.id, name: l.name, active: l.active, spec: l.spec });
    setSel(0);
    setOpen(true);
  };
  const spec = draft.spec;
  const total = layoutInstances(spec).length;
  const at = Math.min(sel, spec.items.length - 1);
  const item = spec.items[at]!;
  const setItems = (items: BoxItem[]) => set({ items });
  const setItem = (patch: Partial<Omit<BoxItem, "repeat">>) => setItems(spec.items.map((it, i) => (i === at ? { ...it, ...patch } : it)));
  const setRepeat = (patch: Partial<Repeat>) => setItems(spec.items.map((it, i) => (i === at ? { ...it, repeat: { ...it.repeat, ...patch } } : it)));
  // The most boxes one item may repeat to, so the whole layout stays within the limit.
  const perLine = item.repeat.rows;
  const room = Math.floor((MAX_BOXES - (total - item.repeat.count * item.repeat.rows)) / perLine);
  const roomRows = Math.floor((MAX_BOXES - (total - item.repeat.count * item.repeat.rows)) / item.repeat.count);
  const addBox = () => {
    if (spec.items.length >= MAX_ITEMS || total >= MAX_BOXES) return notify.error(`At most ${MAX_ITEMS} boxes to set up and ${MAX_BOXES} on screen.`);
    setItems([...spec.items, newBoxItem({ x: item.x + 1.2 })]);
    setSel(spec.items.length);
  };
  const dupBox = () => {
    if (spec.items.length >= MAX_ITEMS || total + item.repeat.count * item.repeat.rows > MAX_BOXES) return notify.error(`At most ${MAX_ITEMS} boxes to set up and ${MAX_BOXES} on screen.`);
    setItems([...spec.items.slice(0, at + 1), { ...item, x: item.x + 1.2, repeat: { ...item.repeat } }, ...spec.items.slice(at + 1)]);
    setSel(at + 1);
  };
  const removeBox = () => {
    if (spec.items.length < 2) return;
    setItems(spec.items.filter((_, i) => i !== at));
    setSel(Math.max(0, at - 1));
  };
  const loadPreset = (id: string) => {
    const p = presetSpec(id);
    if (!p) return;
    setDraft((d) => ({ ...d, spec: { ...p, mirror: p.mirror.on ? p.mirror : d.spec.mirror } }));
    setSel(0);
  };

  /**
   * Save the layout (name, on/off switch, settings) and, in the same go, keep a small picture of the preview as it is now as its icon.
   * A layout that is not saved yet is added first. When the 3D view is not ready for a picture the layout is saved without a new icon.
   */
  const save = () => {
    const body = { name: draft.name, active: draft.active, spec };
    const png = view.current?.snapshot({ width: ICON_PX, height: ICON_PX }) ?? null;
    if (draft.id) {
      run(async () => {
        const saved = await updateLayout({ id: draft.id, ...body });
        if (!saved.ok || !png) return saved;
        const icon = await setLayoutIcon(draft.id, png);
        return icon.ok ? saved : icon;
      });
      return;
    }
    run(
      async () => {
        const made = await createLayout(body);
        if (!made.ok || !made.id || !png) return made;
        const icon = await setLayoutIcon(made.id, png);
        return icon.ok ? made : icon;
      },
      () => {
        setDraft(newDraft(layouts.length + 2));
        setSel(0);
      },
    );
  };

  // Changing the box redraws every saved icon with it: one hidden 3D view is shown for each layout in turn, and its picture is saved.
  const [redraw, setRedraw] = useState<{ queue: LayoutItem[]; at: number } | null>(null);
  const redrawView = useRef<CartonViewHandle>(null);

  /** Save the box or the style, then redraw every saved icon with it. */
  const changeLook = (what: "box" | "style", id: string, alsoBox?: string) => {
    const nextBox = alsoBox ?? (what === "box" ? id : boxId);
    if (alsoBox) setBoxId(alsoBox);
    if (what === "box") setBoxId(id);
    else setStyleId(id);
    start(async () => {
      try {
        // A design is drawn on the box first, so the icons are redrawn with it at once.
        const nowStyle = what === "style" ? id : styleId;
        const d = isDesignStyle(nowStyle) ? designs.find((x) => x.id === designIdOf(nowStyle)) : undefined;
        if (d) {
          const l = await makeDesignLook(d, nextBox, designVersion);
          if (!l) return void notify.error("The design could not be read.");
          setDesignLook(l);
        }
        if (alsoBox) {
          const rb = await setIconBox(alsoBox);
          if (!rb.ok) return void notify.error(rb.message);
        }
        const r = await (what === "box" ? setIconBox(id) : setIconStyle(id));
        if (!r.ok) return void notify.error(r.message);
        const queue = layouts.filter((l) => l.iconUrl);
        if (queue.length > 0) setRedraw({ queue, at: 0 });
      } catch {
        notify.error("Could not save.");
      }
    });
  };

  /** The hidden view of the current layout is ready: keep its picture as the icon, then go to the next layout. */
  const iconReady = async () => {
    if (!redraw) return;
    const cur = redraw.queue[redraw.at]!;
    const png = redrawView.current?.snapshot({ width: ICON_PX, height: ICON_PX });
    if (png) await setLayoutIcon(cur.id, png).catch(() => undefined);
    if (redraw.at + 1 < redraw.queue.length) setRedraw({ queue: redraw.queue, at: redraw.at + 1 });
    else {
      setRedraw(null);
      notify.success(`Redrew ${redraw.queue.length} ${redraw.queue.length === 1 ? "icon" : "icons"}.`);
      router.refresh();
    }
  };

  /** The person moved the camera in the preview: Turn around, Look from and Zoom follow it. */
  const takeView = (v: { azimuthDeg: number; elevationDeg: number; zoom: number }) => {
    const turn = ((((Math.round(v.azimuthDeg) + 180) % 360) + 360) % 360) - 180;
    set({ azimuthDeg: turn, elevationDeg: Math.max(-89, Math.min(89, Math.round(v.elevationDeg))), zoom: Math.max(0.2, Math.min(10, Math.round(v.zoom * 100) / 100)) });
  };



  return (
    <div className="flex flex-col gap-5">
      <div className="z-10 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-card px-4 py-3 shadow-xs md:sticky md:top-[4.5rem]">
        <label className="flex items-center gap-2 text-sm font-medium">
          Box
          <select value={boxId} disabled={pending || redraw !== null} onChange={(e) => changeLook("box", e.target.value)} aria-label="Box shape for the preview and the icons" className={`${input} font-normal`}>
            {SAMPLE_BOXES.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm font-medium">
          Style
          <span aria-hidden className="size-5 shrink-0 rounded-full border bg-[conic-gradient(from_0deg,#f2c14e,#e0577a,#5b8def,#4fbf8f,#f2c14e)]" style={design ? undefined : { background: styleCss(style) }} />
          <select value={styleId} disabled={pending || redraw !== null} onChange={(e) => changeLook("style", e.target.value)} aria-label="Colour style of the box in the preview and the icons" className={`${input} font-normal`}>
            {SAMPLE_STYLES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            {designs.length > 0 ? <optgroup label="Custom designs">{designs.map((d) => <option key={d.id} value={designStyle(d.id)}>{d.name}</option>)}</optgroup> : null}
          </select>
        </label>
        <LayoutDesignsDialog designs={designs} activeId={design?.id ?? null} boxId={boxId} disabled={pending || redraw !== null} onUse={(d) => changeLook("style", designStyle(d.id), d.boxId)} onEdited={() => setDesignVersion((n) => n + 1)} />
        <p className="text-xs text-muted-foreground">{redraw ? `Redrawing icons ${redraw.at + 1} of ${redraw.queue.length}…` : "The preview and the icons of all samples are drawn with this box and style. Changing either redraws the saved icons."}</p>
      </div>
      {redraw ? (
        <div aria-hidden className="pointer-events-none fixed top-0 -left-[2000px] size-[300px]">
          {sample ? <CartonView key={`${redraw.queue[redraw.at]!.id}-${boxId}`} ref={redrawView} className="size-full" geo={sample} texture={look?.canvas ?? null} textureRect={look?.rect ?? null} progress={1} outsideColor={style.outside} insideColor={style.inside} layout={redraw.queue[redraw.at]!.spec} paper={ICON_PAPER} iconLight shadowOn backdrop="plain" onReady={() => void iconReady()} /> : null}
        </div>
      ) : null}
    <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start">
      <aside className="flex flex-col gap-3 lg:sticky lg:top-[9.75rem] lg:max-h-[calc(100dvh-10.5rem)] lg:overflow-y-auto">
        <SortableList
          label="Layouts"
          className="flex flex-col gap-1 rounded-xl border bg-card p-1.5 shadow-xs"
          items={ordered}
          onReorder={reorder}
          itemClass={(l, dragging) => `flex items-center gap-1 rounded-lg ${dragging ? "bg-card ring-1 ring-border" : open && draft.id === l.id ? "bg-accent" : "hover:bg-muted/60"}`}
          empty={<li className="px-3 py-4 text-center text-sm text-muted-foreground">No layouts yet.</li>}
          renderItem={(l, { handleProps, index }) => {
            const active = open && draft.id === l.id;
            return (
              <>
                <span {...handleProps} role="img" aria-label={`Drag ${l.name} to re-order`} title="Drag to re-order" className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground">
                  <GripVertical className="size-4" aria-hidden />
                </span>
                <button type="button" onClick={() => pick(l)} aria-current={active ? "true" : undefined} className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 pr-1 text-left">
                  {l.iconUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the layout's own small PNG
                    <img src={l.iconUrl} alt="" draggable={false} className="size-10 shrink-0 rounded border bg-muted object-cover" />
                  ) : (
                    <span className="grid size-10 shrink-0 place-items-center rounded border border-dashed text-muted-foreground"><ImageIcon className="size-4" aria-hidden /></span>
                  )}
                  <span className="min-w-0">
                    <span className={`block truncate text-sm ${active ? "font-medium" : ""}`}>{l.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{(() => {
                      const n = layoutInstances(l.spec).length;
                      return `${n} ${n === 1 ? "box" : "boxes"}${l.spec.mirror.on ? ", mirror" : ""}`;
                    })()}</span>
                  </span>
                </button>
                <button type="button" aria-label={`Move ${l.name} up`} disabled={pending || index === 0} className="grid size-7 place-items-center rounded-md hover:bg-background disabled:opacity-30" onClick={() => moveBy(l.id, -1)}><ArrowUp className="size-3.5" /></button>
                <button type="button" aria-label={`Move ${l.name} down`} disabled={pending || index === ordered.length - 1} className="mr-1 grid size-7 place-items-center rounded-md hover:bg-background disabled:opacity-30" onClick={() => moveBy(l.id, 1)}><ArrowDown className="size-3.5" /></button>
              </>
            );
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="h-9" onClick={() => { setDraft(newDraft(layouts.length + 1)); setSel(0); setOpen(true); }}><Plus className="size-4" /> New layout</Button>
          {layouts.length === 0 ? (
            <Button type="button" variant="outline" className="h-9" disabled={pending} onClick={() => run(() => addStarterLayouts(), () => undefined)}><Sparkles className="size-4" /> Add starter layouts</Button>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">Customers see the layouts that are switched on, in this order, as Sample 1, Sample 2 and so on.</p>
      </aside>

      {open ? (
      <section aria-label="Layout settings" className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] xl:items-start">
        <div className="overflow-hidden rounded-xl border bg-muted/40 xl:order-2 xl:sticky xl:top-[9.75rem]">
          {sample ? <CartonView ref={view} className="h-[22rem] w-full" geo={sample} texture={look?.canvas ?? null} textureRect={look?.rect ?? null} progress={1} outsideColor={style.outside} insideColor={style.inside} layout={spec} paper={ICON_PAPER} iconLight shadowOn backdrop="plain" onUserView={takeView} /> : null}
          {/* The quick camera views, always shown under the 3D view: a pick sets the camera of the layout (Turn around and Look from); the zoom stays. */}
          <CameraViewGrid azimuthDeg={spec.azimuthDeg} elevationDeg={spec.elevationDeg} onPick={(v) => set({ azimuthDeg: v.azimuthDeg, elevationDeg: v.elevationDeg })} />
        </div>

        <div className="flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-xs xl:order-1">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <label className="flex flex-col gap-1 text-xs font-medium">
              Name
              <input className={input} value={draft.name} maxLength={40} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">
              Start from a preset
              <select
                className={input}
                value=""
                onChange={(e) => {
                  if (e.target.value) loadPreset(e.target.value);
                }}
              >
                <option value="">Choose…</option>
                {PRESETS.map((a) => <option key={a.id} value={a.id} title={a.hint}>{a.label}</option>)}
              </select>
            </label>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">A preset only fills in the boxes below. Change anything after it.</p>

          <div role="tablist" aria-label="Settings" className="flex gap-1 rounded-lg bg-muted p-1">
            <button type="button" role="tab" aria-selected={tab === "boxes"} onClick={() => setTab("boxes")} className={`h-8 flex-1 rounded-md px-3 text-sm transition-colors ${tab === "boxes" ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>Boxes <span className="text-muted-foreground">({total})</span></button>
            <button type="button" role="tab" aria-selected={tab === "scene"} onClick={() => setTab("scene")} className={`h-8 flex-1 rounded-md px-3 text-sm transition-colors ${tab === "scene" ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>Floor and camera</button>
          </div>

          {tab === "boxes" ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">{total} on screen. Pick a box, then set it below.</p>
              <div className="flex gap-1.5">
                <Button type="button" variant="outline" size="sm" onClick={addBox}><Plus className="size-3.5" /> Add box</Button>
                <Button type="button" variant="outline" size="sm" onClick={dupBox}><Copy className="size-3.5" /> Duplicate</Button>
                <Button type="button" variant="destructive" size="sm" disabled={spec.items.length < 2} onClick={removeBox}><Trash2 className="size-3.5" /> Remove</Button>
              </div>
            </div>
            <div role="tablist" aria-label="Boxes" className="flex flex-wrap gap-1">
              {spec.items.map((it, i) => (
                <button
                  key={i}
                  type="button"
                  role="tab"
                  aria-selected={i === at}
                  onClick={() => setSel(i)}
                  className={`h-8 rounded-lg border px-3 text-sm ${i === at ? "border-foreground bg-foreground text-background" : "bg-background hover:bg-muted"}`}
                >
                  Box {i + 1}{it.repeat.count * it.repeat.rows > 1 ? ` ×${it.repeat.count * it.repeat.rows}` : ""}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
              <div role="tablist" aria-label="Settings of this box" className="flex gap-1 rounded-lg bg-muted p-1">
                <button type="button" role="tab" aria-selected={boxTab === "place"} onClick={() => setBoxTab("place")} className={`h-8 flex-1 rounded-md px-3 text-sm transition-colors ${boxTab === "place" ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>Place{}</button>
                <button type="button" role="tab" aria-selected={boxTab === "turn"} onClick={() => setBoxTab("turn")} className={`h-8 flex-1 rounded-md px-3 text-sm transition-colors ${boxTab === "turn" ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>Turn{}</button>
                <button type="button" role="tab" aria-selected={boxTab === "size"} onClick={() => setBoxTab("size")} className={`h-8 flex-1 rounded-md px-3 text-sm transition-colors ${boxTab === "size" ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>Size{}</button>
                <button type="button" role="tab" aria-selected={boxTab === "repeat"} onClick={() => setBoxTab("repeat")} className={`h-8 flex-1 rounded-md px-3 text-sm transition-colors ${boxTab === "repeat" ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>Repeat{}</button>
              </div>
              {boxTab === "place" ? (
                <>
              <p className="text-xs text-muted-foreground">Where this box stands. 1 = one box size.</p>
              <Setting label="Left / right" value={item.x} min={-12} max={12} step={0.05} onChange={(v) => setItem({ x: v })} />
              <Setting label="Front / back" value={item.z} min={-12} max={12} step={0.05} onChange={(v) => setItem({ z: v })} />
              <Setting label="Up / down" value={item.y} min={-5} max={12} step={0.05} onChange={(v) => setItem({ y: v })} />
                </>
              ) : null}
              {boxTab === "turn" ? (
                <>
              <Setting label="Spin" value={item.yawDeg} min={-180} max={180} step={1} unit="°" onChange={(v) => setItem({ yawDeg: Math.round(v) })} />
              <Setting label="Lean forward" value={item.pitchDeg} min={-180} max={180} step={1} unit="°" onChange={(v) => setItem({ pitchDeg: Math.round(v) })} />
              <Setting label="Lean sideways" value={item.rollDeg} min={-180} max={180} step={1} unit="°" onChange={(v) => setItem({ rollDeg: Math.round(v) })} />
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Button type="button" variant="outline" size="sm" onClick={() => setItem({ pitchDeg: 90, rollDeg: 0 })}>Lay flat</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setItem({ pitchDeg: 0, rollDeg: 0, yawDeg: 0 })}>Stand up</Button>
              </div>
                </>
              ) : null}
              {boxTab === "size" ? (
                <>
              <Setting label="Size" value={item.scale} min={0.2} max={3} step={0.05} unit="×" onChange={(v) => setItem({ scale: Math.round(v * 100) / 100 })} />
              <Setting label="Wider" value={item.stretchX} min={0.2} max={3} step={0.05} unit="×" onChange={(v) => setItem({ stretchX: Math.round(v * 100) / 100 })} />
              <Setting label="Taller" value={item.stretchY} min={0.2} max={3} step={0.05} unit="×" onChange={(v) => setItem({ stretchY: Math.round(v * 100) / 100 })} />
              <Setting label="Deeper" value={item.stretchZ} min={0.2} max={3} step={0.05} unit="×" onChange={(v) => setItem({ stretchZ: Math.round(v * 100) / 100 })} />
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <Button type="button" variant="outline" size="sm" onClick={() => setItem({ stretchX: 1, stretchY: 1, stretchZ: 1, scale: 1 })}>Reset size</Button>
                  </div>
                </>
              ) : null}
              {boxTab === "repeat" ? (
                <>
              <p className="text-xs text-muted-foreground">A line of copies, then rows of lines (for grids).</p>
              <Setting label="Copies in a line" value={item.repeat.count} min={1} max={Math.min(MAX_REPEAT, Math.max(1, room))} step={1} onChange={(v) => setRepeat({ count: Math.round(v) })} />
              {item.repeat.count > 1 ? (
                <>
                  <Setting label="Step right" value={item.repeat.dx} min={-4} max={4} step={0.05} onChange={(v) => setRepeat({ dx: v })} />
                  <Setting label="Step up" value={item.repeat.dy} min={-4} max={4} step={0.05} onChange={(v) => setRepeat({ dy: v })} />
                  <Setting label="Step forward" value={item.repeat.dz} min={-4} max={4} step={0.05} onChange={(v) => setRepeat({ dz: v })} />
                  <Setting label="Spin each by" value={item.repeat.dYawDeg} min={-90} max={90} step={1} unit="°" onChange={(v) => setRepeat({ dYawDeg: Math.round(v) })} />
                  <Setting label="Lean forward each by" value={item.repeat.dPitchDeg} min={-90} max={90} step={1} unit="°" onChange={(v) => setRepeat({ dPitchDeg: Math.round(v) })} />
                  <Setting label="Lean sideways each by" value={item.repeat.dRollDeg} min={-90} max={90} step={1} unit="°" onChange={(v) => setRepeat({ dRollDeg: Math.round(v) })} />
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={item.repeat.alternateLean} onChange={(e) => setRepeat({ alternateLean: e.target.checked })} />
                    Zig-zag: neighbours lean opposite ways
                  </label>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">Add copies to repeat the box to the right, up, forward, or any mix.</p>
              )}
              <Setting label="Rows" value={item.repeat.rows} min={1} max={Math.min(MAX_REPEAT, Math.max(1, roomRows))} step={1} onChange={(v) => setRepeat({ rows: Math.round(v) })} />
              {item.repeat.rows > 1 ? (
                <>
                  <Setting label="Row step right" value={item.repeat.rowDx} min={-4} max={4} step={0.05} onChange={(v) => setRepeat({ rowDx: v })} />
                  <Setting label="Row step up" value={item.repeat.rowDy} min={-4} max={4} step={0.05} onChange={(v) => setRepeat({ rowDy: v })} />
                  <Setting label="Row step forward" value={item.repeat.rowDz} min={-4} max={4} step={0.05} onChange={(v) => setRepeat({ rowDz: v })} />
                </>
              ) : null}
                </>
              ) : null}
            </div>
          </div>
          ) : (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={spec.mirror.on} onChange={(e) => set({ mirror: { ...spec.mirror, on: e.target.checked } })} />
              Glossy floor (reflection)
            </label>
            {spec.mirror.on ? (
              <>
                <Setting label="Reflection strength" value={spec.mirror.opacity} min={0.05} max={0.8} step={0.01} onChange={(v) => set({ mirror: { ...spec.mirror, opacity: Math.round(v * 100) / 100 } })} />
                <Setting label="Reflection length" value={spec.mirror.fade} min={0.1} max={3} step={0.05} unit="×" onChange={(v) => set({ mirror: { ...spec.mirror, fade: Math.round(v * 100) / 100 } })} />
              </>
            ) : null}
            </div>
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
            <p className="text-sm font-medium">Camera</p>
            <Setting label="Turn around" value={spec.azimuthDeg} min={-180} max={180} step={1} unit="°" onChange={(v) => set({ azimuthDeg: Math.round(v) })} />
            <Setting label="Look from" value={spec.elevationDeg} min={-89} max={89} step={1} unit="°" onChange={(v) => set({ elevationDeg: Math.round(v) })} />
            <Setting label="Zoom" value={spec.zoom} min={0.2} max={4} step={0.05} unit="×" onChange={(v) => set({ zoom: Math.round(v * 100) / 100 })} />
            </div>
          </div>
          )}

          <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t bg-card px-4 py-3 shadow-[0_-8px_12px_-10px_rgba(0,0,0,0.18)]">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
              Show to customers
            </label>
            <div className="flex gap-2">
              {draft.id ? (
                <Button
                  type="button"
                  variant="destructive"
                  className="h-9"
                  disabled={pending}
                  onClick={async () => {
                    if (await confirmAction({ title: `Delete "${draft.name}"?`, description: "Customers will no longer see this layout." })) run(() => deleteLayout(draft.id), () => { setDraft(newDraft(layouts.length)); setSel(0); setOpen(false); });
                  }}
                >
                  <Trash2 className="size-4" /> Delete
                </Button>
              ) : null}
              <Button type="button" className="h-9" disabled={pending} onClick={save} title="Saves the layout, and the preview as its icon">{draft.id ? "Save layout" : "Add layout"}</Button>
            </div>
          </div>
        </div>
      </section>
      ) : (
      <section aria-label="Layouts overview" className="flex min-h-[24rem] flex-col items-center justify-center gap-5 rounded-xl border border-dashed bg-card/60 px-6 py-12 text-center">
        <span className="grid size-14 place-items-center rounded-full bg-muted text-muted-foreground"><LayoutGrid className="size-6" aria-hidden /></span>
        <div className="flex max-w-md flex-col gap-1.5">
          <h2 className="text-lg font-semibold">{layouts.length === 0 ? "No layouts yet" : "Pick a layout to edit"}</h2>
          <p className="text-sm text-muted-foreground">
            {layouts.length === 0
              ? "A layout is how the box is shown to customers: one box, a row, a stack, a grid. Start with ready-made ones, or make your own."
              : "Choose one on the left to change its boxes, floor and camera, or start a new one. Customers see the layouts that are switched on as Sample tabs next to the 3D view."}
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" className="h-9" onClick={() => { setDraft(newDraft(layouts.length + 1)); setSel(0); setOpen(true); }}><Plus className="size-4" /> New layout</Button>
          {layouts.length === 0 ? (
            <Button type="button" variant="outline" className="h-9" disabled={pending} onClick={() => run(() => addStarterLayouts(), () => undefined)}><Sparkles className="size-4" /> Add starter layouts</Button>
          ) : null}
        </div>
        {layouts.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            {layouts.length} {layouts.length === 1 ? "layout" : "layouts"}, {layouts.filter((l) => l.active).length} shown to customers
          </p>
        ) : null}
      </section>
      )}
    </div>
    </div>
  );
}
