"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { Focus, Grid3x3, Lock, Moon, Rotate3d, RotateCcw, Ruler, Sun, Video, type LucideIcon } from "lucide-react";
import { generateDieline } from "@packaging/dieline-engine";
import { saveSceneTools } from "@/app/doraadmin/actions";
import { Button } from "@/components/ui/button";
import { CartonView, type CartonViewHandle } from "@/components/viewer3d/carton-view";
import { SceneTools } from "@/components/viewer3d/scene-tools";
import { SceneToolsPreview } from "@/components/viewer3d/scene-tools-provider";
import { LightFields, LightIcon, sameAngle, shadowPresets } from "@/components/viewer3d/shadow-menu";
import { boardOf } from "@/lib/board-look";
import { notify } from "@/lib/notify";
import { SAMPLE_BOXES } from "@/lib/sample-boxes";
import { changedShadow, DEFAULT_SCENE_TOOLS, DEFAULT_SHADOW, SCENE_AUDIENCES, SCENE_CORNERS, SCENE_TOOLS, type SceneAudience, type SceneCorner, type SceneTool, type SceneToolsByAudience, type SceneToolSettings, type ShadowSettings, type ToolSetting } from "@/lib/scene-tools";

const AUDIENCES: Record<SceneAudience, { label: string; note: string }> = {
  admin: { label: "Super admin", note: "You: here in the admin, on the dieline pages and in the online design page." },
  client: { label: "Clients", note: "Signed-in clients: the dieline pages and the online design page." },
  user: { label: "Users", note: "Customers on the shared pages, and visitors who are not signed in. Shared pages have no grid, lock or rotate sliders." },
};

const CORNERS: Record<SceneCorner, { label: string; dot: string }> = {
  "top-left": { label: "Top left", dot: "items-start justify-start" },
  "top-right": { label: "Top right", dot: "items-start justify-end" },
  "bottom-left": { label: "Bottom left", dot: "items-end justify-start" },
  "bottom-right": { label: "Bottom right", dot: "items-end justify-end" },
};

const ON_OFF = ["Active", "Inactive"] as const;
const STRIP = ["Expanded", "Collapsed"] as const;
/** `states`: what a tool is when a view opens, active and not. `hint`: what it does, and what is left of it when it is not shown. */
const TOOLS: Record<SceneTool, { label: string; hint: string; states: readonly [string, string]; Icon: LucideIcon }> = {
  grid: { label: "Floor grid", hint: "Lines on the floor. Not shown: the grid stays as it is at the start.", states: ON_OFF, Icon: Grid3x3 },
  keep: { label: "Keep the view", hint: "The camera stays when the box changes. Always active at the start in the fold setup of a template.", states: ON_OFF, Icon: Lock },
  rotate: { label: "Rotate sliders", hint: "Turn the box with three sliders.", states: STRIP, Icon: Rotate3d },
  focus: { label: "Auto focus", hint: "The camera keeps the whole box in the middle while it folds.", states: ON_OFF, Icon: Focus },
  camera: { label: "Camera views", hint: "Front, top, side and corner views. Not shown: the keys F, T, L, R and B still work.", states: STRIP, Icon: Video },
  shadow: { label: "Shadow tools", hint: "Change the shadow. Not shown: the shadow stays as set below.", states: STRIP, Icon: Sun },
  sizes: { label: "Sizes", hint: "Arrows with the measures of the box.", states: ON_OFF, Icon: Ruler },
  theme: { label: "Dark / light", hint: "The background. Someone who picked one before keeps it, unless this tool is not shown.", states: ["Dark", "Light"], Icon: Moon },
};

const LIGHTS: readonly ({ id: string; label: string } & Pick<ShadowSettings, "azimuthDeg" | "elevationDeg">)[] = [{ id: "usual", label: "Light from front left (usual)", azimuthDeg: DEFAULT_SHADOW.azimuthDeg, elevationDeg: DEFAULT_SHADOW.elevationDeg }, ...shadowPresets];

/** A small picture of the 3D view with its four corners; one is picked. */
function CornerPicker({ tool, value, disabled, onChange }: { tool: SceneTool; value: SceneCorner; disabled: boolean; onChange: (c: SceneCorner) => void }) {
  return (
    <div role="radiogroup" aria-label={`Corner of ${TOOLS[tool].label}`} className={`grid w-14 shrink-0 grid-cols-2 gap-px overflow-hidden rounded border bg-border ${disabled ? "opacity-40" : ""}`}>
      {SCENE_CORNERS.map((c) => (
        <label key={c} data-tip={CORNERS[c].label} className={`flex h-4 p-0.5 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset ${CORNERS[c].dot} ${value === c ? "bg-primary" : "bg-background"} ${disabled ? "" : "cursor-pointer"} ${disabled || value === c ? "" : "hover:bg-muted"}`}>
          <input type="radio" name={`corner-${tool}`} value={c} aria-label={CORNERS[c].label} checked={value === c} disabled={disabled} onChange={() => onChange(c)} className="sr-only" />
          <span aria-hidden className={`size-1 rounded-[1px] ${value === c ? "bg-primary-foreground" : "bg-muted-foreground/50"}`} />
        </label>
      ))}
    </div>
  );
}

/** A switch with its state in words. */
function Switch({ label, states: [yes, no], value, onChange }: { label: string; states: readonly [string, string]; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex w-24 shrink-0 cursor-pointer items-center gap-1.5 text-xs">
      <input type="checkbox" role="switch" aria-label={label} checked={value} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span aria-hidden className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring ${value ? "justify-end bg-primary" : "bg-muted-foreground/40"}`}>
        <span className="size-3 rounded-full bg-background" />
      </span>
      <span className={value ? "" : "text-muted-foreground"}>{value ? yes : no}</span>
    </label>
  );
}

const same = (a: SceneToolSettings, b: SceneToolSettings) => JSON.stringify(a) === JSON.stringify(b);

/** Settings > 3D view > Shadow & tools: for each audience the tools of its 3D views, how they start and their shadow, with a view that follows every change. Saving saves all three. */
export function SceneToolsForm({ initial }: { initial: SceneToolsByAudience }) {
  const [all, setAll] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [who, setWho] = useState<SceneAudience>("admin");
  const [pending, start] = useTransition();
  const view = useRef<CartonViewHandle>(null);
  const box = useMemo(() => generateDieline(SAMPLE_BOXES[0]!.generatorId, SAMPLE_BOXES[0]!.params), []);
  const white = useMemo(() => boardOf(box, "white-paperboard"), [box]);
  const s = all[who];
  const change = (to: (cur: SceneToolSettings) => SceneToolSettings) => setAll((cur) => ({ ...cur, [who]: to(cur[who]) }));
  const setTool = (tool: SceneTool, patch: Partial<ToolSetting>) => change((cur) => ({ ...cur, tools: { ...cur.tools, [tool]: { ...cur.tools[tool], ...patch } } }));
  const setShadow = (patch: Partial<ShadowSettings>) => change((cur) => ({ ...cur, shadow: changedShadow(cur.shadow, patch) }));
  const unsaved = SCENE_AUDIENCES.filter((a) => !same(all[a], saved[a]));

  const save = () =>
    start(async () => {
      try {
        const r = await saveSceneTools(all);
        if (r.ok) {
          setSaved(all);
          notify.success(r.message, { id: "scene-tools-save" });
        } else notify.error(r.message, { id: "scene-tools-save" });
      } catch {
        notify.error("Could not save. Check the connection and try again.", { id: "scene-tools-save" });
      }
    });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex max-w-5xl flex-col gap-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div role="radiogroup" aria-label="Who sees these tools" className="flex gap-0.5 rounded-md border bg-muted/40 p-0.5">
          {SCENE_AUDIENCES.map((a) => (
            <label key={a} className={`flex cursor-pointer items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring ${who === a ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
              <input type="radio" name="audience" checked={who === a} onChange={() => setWho(a)} className="sr-only" />
              {AUDIENCES[a].label}
              {unsaved.includes(a) ? <span className="size-1.5 rounded-full bg-amber-500"><span className="sr-only">Not saved</span></span> : null}
            </label>
          ))}
        </div>
        <p className="min-w-0 text-xs text-muted-foreground">{AUDIENCES[who].note}</p>
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
        <div className="self-start rounded-lg border">
          <div aria-hidden className="flex items-center gap-2 border-b bg-muted/40 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
            <span className="flex-1">Show tool</span>
            <span className="w-24">At the start</span>
            <span className="w-14">Corner</span>
          </div>
          <ul className="divide-y">
            {SCENE_TOOLS.map((t) => {
              const { label, hint, states, Icon } = TOOLS[t];
              const { show, corner, on } = s.tools[t];
              return (
                <li key={t} className="flex items-center gap-2 px-2.5 py-0.5">
                  <label data-tip={hint} className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm ${show ? "" : "text-muted-foreground"}`}>
                    <input type="checkbox" checked={show} onChange={(e) => setTool(t, { show: e.target.checked })} className="size-3.5 shrink-0 accent-primary" />
                    <Icon aria-hidden className="size-4 shrink-0" />
                    <span className="truncate">{label}</span>
                  </label>
                  <Switch label={`${label} at the start`} states={states} value={on} onChange={(v) => setTool(t, { on: v })} />
                  <CornerPicker tool={t} value={corner} disabled={!show} onChange={(c) => setTool(t, { corner: c })} />
                </li>
              );
            })}
          </ul>
          <div role="group" aria-label="Shadow of the box" className="border-t-2 px-2.5 py-1.5 text-xs">
            <div className="mb-1.5 flex items-center gap-2">
              <span className="flex-1 text-sm" data-tip="The light also shades the walls of the box while the shadow is not shown">Shadow</span>
              <Switch label="Shadow at the start" states={["Shown", "Not shown"]} value={s.shadow.on} onChange={(on) => setShadow({ on })} />
              <span className="flex gap-0.5">
                {LIGHTS.map((l) => {
                  const on = sameAngle(s.shadow, l);
                  return (
                    <label key={l.id} data-tip={l.label} className={`grid size-7 cursor-pointer place-items-center rounded transition-colors [--tool:1.875rem] has-focus-visible:ring-2 has-focus-visible:ring-ring ${on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
                      <input type="radio" name="light" aria-label={l.label} checked={on} onChange={() => setShadow({ on: true, azimuthDeg: l.azimuthDeg, elevationDeg: l.elevationDeg })} className="sr-only" />
                      <LightIcon azimuthDeg={l.azimuthDeg} elevationDeg={l.elevationDeg} />
                    </label>
                  );
                })}
              </span>
            </div>
            <div className="flex items-center gap-4 *:first:mb-0 *:first:w-44 *:first:shrink-0 *:last:min-w-0 *:last:flex-1 *:last:gap-1 max-sm:flex-col max-sm:items-stretch max-sm:gap-1">
              <LightFields shadow={s.shadow} onChange={setShadow} />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2 self-start lg:sticky lg:top-20">
          <figure className="overflow-hidden rounded-lg border" aria-label="Preview">
            <SceneToolsPreview key={who} settings={s}>
              <div className="relative">
                <CartonView ref={view} className="h-[22rem] w-full" geo={box} texture={null} textureRect={null} progress={1} outsideColor={white.color} insideColor={white.look.inside} boardEdge={{ color: white.look.edge }} thickness={0.5} />
                <SceneTools viewRef={view} follow />
              </div>
            </SceneToolsPreview>
          </figure>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={pending || unsaved.length === 0}>{pending ? "Saving…" : "Save shadow & tools"}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending || same(s, DEFAULT_SCENE_TOOLS)} onClick={() => change(() => DEFAULT_SCENE_TOOLS)}>
              <RotateCcw aria-hidden /> Usual settings
            </Button>
            {unsaved.length === 0 ? null : <p role="status" className="text-xs text-muted-foreground">Not saved: {unsaved.map((a) => AUDIENCES[a].label).join(", ")}</p>}
          </div>
        </div>
      </div>
    </form>
  );
}
