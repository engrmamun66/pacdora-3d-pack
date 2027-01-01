"use client";

import { useEffect, useState, type RefObject } from "react";
import { Eye, EyeOff, SlidersHorizontal, Sun } from "lucide-react";
import { LIGHT_HEIGHT, type SceneCorner, type ShadowSettings } from "@/lib/scene-tools";
import type { CartonViewHandle } from "./carton-view";
import { atBottom, beside, stripFrame, stripItem, useStrip } from "./strip";
import { stripButton, toolButton, toolIcon, toolPlace } from "./tool-look";
import { RangeSlider } from "@/components/ui/range-slider";

type ShadowPreset = Pick<ShadowSettings, "azimuthDeg" | "elevationDeg"> & { id: string; label: string };

export const shadowPresets: readonly ShadowPreset[] = [
  { id: "front-right", label: "Light from front right", azimuthDeg: 39, elevationDeg: 51 },
  { id: "right", label: "Light from the right", azimuthDeg: 90, elevationDeg: 51 },
  { id: "back-left", label: "Light from back left", azimuthDeg: -141, elevationDeg: 51 },
  { id: "low", label: "Low light (long shadow)", azimuthDeg: 39, elevationDeg: 25 },
];

/**
 * A preset's icon: the floor seen from above (the front of the box at the bottom, like the dial in the light panel).
 * The sun, with rays, sits on the ring where the light comes from, and a band of shadow runs away from the box on the other side;
 * a lower sun makes a longer shadow. So the direction can be read at a glance.
 */
export function LightIcon({ azimuthDeg, elevationDeg }: Pick<ShadowSettings, "azimuthDeg" | "elevationDeg">) {
  const a = (azimuthDeg * Math.PI) / 180;
  const [sx, sy] = [Math.sin(a), Math.cos(a)]; // towards the sun
  const [dx, dy] = [-sx, -sy]; // the way the shadow falls
  const reach = 3 + Math.min(9, Math.max(3, 4.5 / Math.tan((elevationDeg * Math.PI) / 180)));
  const [px, py] = [-dy * 3, dx * 3];
  const band = `${px},${py} ${dx * reach + px},${dy * reach + py} ${dx * reach - px},${dy * reach - py} ${-px},${-py}`;
  const [cx, cy] = [sx * 9, sy * 9];
  const rays = Array.from({ length: 8 }, (_, i) => {
    const r = (i * Math.PI) / 4;
    return <line key={i} x1={cx + Math.cos(r) * 3.6} y1={cy + Math.sin(r) * 3.6} x2={cx + Math.cos(r) * 5.2} y2={cy + Math.sin(r) * 5.2} />;
  });
  return (
    <svg aria-hidden viewBox="-14.5 -14.5 29 29" className="size-[calc(var(--tool)*0.75)]" fill="currentColor" stroke="none">
      <circle r="9" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1" />
      <polygon points={band} fillOpacity="0.5" />
      <rect x="-3" y="-3" width="6" height="6" rx="1" />
      <circle cx={cx} cy={cy} r="2.4" />
      <g stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
        {rays}
      </g>
    </svg>
  );
}

export const sameAngle = (a: ShadowSettings, b: Pick<ShadowSettings, "azimuthDeg" | "elevationDeg">) => a.azimuthDeg === b.azimuthDeg && a.elevationDeg === b.elevationDeg;

interface Props {
  viewRef: RefObject<CartonViewHandle | null>;
  corner: SceneCorner;
  /** How many tools stand between this one and the corner. */
  row: number;
  startOpen: boolean;
  /** The shadow a view opens with. */
  start: ShadowSettings;
  /** `start` is being changed (the settings page): show it when the view has it. */
  follow: boolean;
}

/** Shadow tool of a 3D view (scene-tools.tsx). Its controls use the same sequential strip motion as camera quick views. */
export function ShadowTool({ viewRef, corner, row, startOpen, start, follow }: Props) {
  const { box, open, shown, toggle } = useStrip(shadowPresets.length + 2, startOpen);
  const [shadow, setShadow] = useState(start);
  const [custom, setCustom] = useState(false);

  const again = follow ? start : null;
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const current = viewRef.current?.getShadow();
      if (current) setShadow(current);
    });
    return () => cancelAnimationFrame(id);
  }, [viewRef, again]);

  const update = (patch: Partial<ShadowSettings>) => {
    const view = viewRef.current;
    if (!view) return;
    view.setShadow(patch);
    setShadow(view.getShadow());
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label="Shadow controls"
        aria-expanded={open}
        data-tip="Shadow controls"
        onClick={() => toggle(!open)}
        className={toolButton(open)}
      >
        <Sun className={toolIcon} aria-hidden />
      </button>
      {shown ? (
        <div role="group" aria-label="Shadow controls" aria-hidden={!open} inert={!open} className={stripFrame(open, corner)}>
          <button
            type="button"
            aria-label={shadow.on ? "Hide shadow" : "Show shadow"}
            aria-pressed={shadow.on}
            data-tip={shadow.on ? "Hide shadow" : "Show shadow"}
            style={stripItem(open, 0, shadowPresets.length + 2).style}
            onClick={() => update({ on: !shadow.on })}
            className={`${stripItem(open, 0, shadowPresets.length + 2).className} ${stripButton(shadow.on)}`}
          >
            {shadow.on ? <Eye className={toolIcon} aria-hidden /> : <EyeOff className={toolIcon} aria-hidden />}
          </button>
          {shadowPresets.map((preset, index) => {
            const active = sameAngle(shadow, preset);
            const motion = stripItem(open, index + 1, shadowPresets.length + 2);
            return (
              <button
                key={preset.id}
                type="button"
                aria-label={preset.label}
                aria-pressed={active}
                data-tip={preset.label}
                style={motion.style}
                onClick={() => update({ on: true, azimuthDeg: preset.azimuthDeg, elevationDeg: preset.elevationDeg })}
                className={`${motion.className} ${stripButton(active)}`}
              >
                <LightIcon azimuthDeg={preset.azimuthDeg} elevationDeg={preset.elevationDeg} />
              </button>
            );
          })}
          <button
            type="button"
            aria-label="Set the light by hand"
            aria-pressed={custom}
            aria-expanded={custom}
            data-tip="Set the light by hand (angle, height, darkness, softness)"
            style={stripItem(open, shadowPresets.length + 1, shadowPresets.length + 2).style}
            onClick={() => setCustom((v) => !v)}
            className={`${stripItem(open, shadowPresets.length + 1, shadowPresets.length + 2).className} ${stripButton(custom)}`}
          >
            <SlidersHorizontal className={toolIcon} aria-hidden />
          </button>
        </div>
      ) : null}
      {open && custom ? <GlobalLightPanel shadow={shadow} start={start} corner={corner} row={row} onChange={update} /> : null}
    </div>
  );
}

const round = (n: number) => Math.round(n);

/** The light in numbers: the angle it comes from (a dial you drag, or type), its height, and how dark and how soft the shadow is. Changing one switches the shadow on. */
export function LightFields({ shadow, onChange }: { shadow: ShadowSettings; onChange: (patch: Partial<ShadowSettings>) => void }) {
  const R = 20;
  const az = (shadow.azimuthDeg * Math.PI) / 180;
  const dial = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < 2) return;
    onChange({ on: true, azimuthDeg: round((Math.atan2(dx, dy) * 180) / Math.PI) });
  };
  const rows: { key: "elevationDeg" | "strength" | "softness"; label: string; min: number; max: number; unit: string; scale: number }[] = [
    { key: "elevationDeg", label: "Height", ...LIGHT_HEIGHT, unit: "°", scale: 1 },
    { key: "strength", label: "Darkness", min: 0, max: 100, unit: "%", scale: 100 },
    { key: "softness", label: "Softness", min: 0, max: 100, unit: "%", scale: 100 },
  ];
  return (
    <>
      <div className="mb-2 flex items-center gap-3">
        <div
          role="slider"
          aria-label="Light angle"
          aria-valuemin={-180}
          aria-valuemax={180}
          aria-valuenow={round(shadow.azimuthDeg)}
          tabIndex={0}
          data-tip="Drag to turn the light around the box"
          className="relative size-12 shrink-0 cursor-pointer touch-none rounded-full border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            dial(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) dial(e);
          }}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 15 : 5;
            if (e.key === "ArrowRight" || e.key === "ArrowUp") onChange({ azimuthDeg: shadow.azimuthDeg + step });
            else if (e.key === "ArrowLeft" || e.key === "ArrowDown") onChange({ azimuthDeg: shadow.azimuthDeg - step });
            else return;
            e.preventDefault();
          }}
        >
          <span aria-hidden className="absolute top-1/2 left-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-sm border bg-background" />
          <svg aria-hidden viewBox="-24 -24 48 48" className="pointer-events-none absolute inset-0 size-full">
            <line x1="0" y1="0" x2={Math.sin(az) * R} y2={Math.cos(az) * R} stroke="currentColor" strokeWidth="1.5" className="text-foreground" />
            <circle cx={Math.sin(az) * R} cy={Math.cos(az) * R} r="3.5" className="fill-foreground" />
          </svg>
        </div>
        <label className="flex flex-1 items-center justify-between gap-2">
          <span className="text-muted-foreground">Angle</span>
          <span className="flex items-center gap-1">
            <input
              type="number"
              min={-180}
              max={180}
              value={round(shadow.azimuthDeg)}
              aria-label="Light angle in degrees"
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) onChange({ on: true, azimuthDeg: v });
              }}
              className="h-7 w-16 rounded-md border bg-background px-1.5 text-right tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            °
          </span>
        </label>
      </div>
      <div className="flex flex-col gap-2">
        {rows.map((row) => {
          const value = round(shadow[row.key] * (row.key === "elevationDeg" ? 1 : row.scale));
          const set = (v: number) => onChange({ on: true, [row.key]: row.key === "elevationDeg" ? v : v / row.scale });
          return (
            <div key={row.key} className="flex items-center gap-2">
              <span className="w-14 shrink-0 text-muted-foreground">{row.label}</span>
              <RangeSlider min={row.min} max={row.max} value={value} aria-label={row.label} onChange={(e) => set(Number(e.target.value))} className="min-w-0 flex-1" />
              <span className="w-9 shrink-0 text-right tabular-nums">
                {value}
                {row.unit}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}

/**
 * Photoshop-style "Global light": the light by hand, in a panel beside the strip (above it at the bottom of the picture, else below).
 * The dial is the floor seen from above, the box in the middle and the front of the box at the bottom.
 */
function GlobalLightPanel({ shadow, start, corner, row, onChange }: { shadow: ShadowSettings; start: ShadowSettings; corner: SceneCorner; row: number; onChange: (patch: Partial<ShadowSettings>) => void }) {
  return (
    <div
      role="group"
      aria-label="Global light"
      style={{ maxHeight: `calc(100cqh - ${toolPlace(row + 1)} - var(--tool-gap))` }}
      className={`absolute z-20 w-64 max-w-[calc(100cqw-var(--tool)-3*var(--tool-gap))] overflow-y-auto rounded-lg border bg-background/95 p-3 text-xs shadow-lg backdrop-blur ${beside(corner)} ${atBottom(corner) ? "bottom-[calc(100%+var(--tool-gap))]" : "top-[calc(100%+var(--tool-gap))]"}`}
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="font-medium">Global light</span>
        <button type="button" className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => onChange({ ...start, on: true })}>
          Reset
        </button>
      </div>
      <LightFields shadow={shadow} onChange={onChange} />
    </div>
  );
}
