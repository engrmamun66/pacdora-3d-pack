"use client";

import { useMemo, useState, useTransition } from "react";
import { Moon, RotateCcw, Sun } from "lucide-react";
import { generateDieline } from "@packaging/dieline-engine";
import { Button } from "@/components/ui/button";
import { boardOf } from "@/lib/board-look";
import { CartonView } from "@/components/viewer3d/carton-view";
import { notify } from "@/lib/notify";
import { SAMPLE_BOXES } from "@/lib/sample-boxes";
import { backdropVars, DEFAULT_SCENE_BACKDROPS, DEFAULT_SCENE_THEME, SCENE_THEMES, sceneBackdropCss, type SceneBackdrop, type SceneBackdrops, type SceneTheme } from "@/lib/scene-backdrop";
import { saveSceneBackdrops } from "@/app/doraadmin/actions";
import { ColorField } from "./color-field";

const STYLES: { value: SceneBackdrop["style"]; label: string }[] = [
  { value: "solid", label: "One colour" },
  { value: "gradient", label: "Two colours" },
];

const THEMES: Record<SceneTheme, { label: string; Icon: typeof Sun }> = {
  light: { label: "Light theme", Icon: Sun },
  dark: { label: "Dark theme", Icon: Moon },
};

const same = (a: SceneBackdrop, b: SceneBackdrop) => a.style === b.style && a.top === b.top && a.bottom === b.bottom;

/** The light and the dark background of the 3D views: one colour or two each, with a box in front of it that follows every change. */
export function SceneBackdropForm({ initial }: { initial: SceneBackdrops }) {
  const [all, setAll] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [theme, setTheme] = useState<SceneTheme>(DEFAULT_SCENE_THEME);
  const [pending, start] = useTransition();
  const s = all[theme];
  const put = (next: SceneBackdrop) => setAll((cur) => ({ ...cur, [theme]: next }));
  const set = (patch: Partial<SceneBackdrop>) => setAll((cur) => ({ ...cur, [theme]: { ...cur[theme], ...patch } }));
  const unsaved = SCENE_THEMES.filter((t) => !same(all[t], saved[t]));
  const box = useMemo(() => generateDieline(SAMPLE_BOXES[0]!.generatorId, SAMPLE_BOXES[0]!.params), []);
  const white = useMemo(() => boardOf(box, "white-paperboard"), [box]);
  const two = s.style === "gradient";

  const save = () =>
    start(async () => {
      try {
        const r = await saveSceneBackdrops(all);
        if (r.ok) {
          setSaved(all);
          notify.success(r.message, { id: "scene-save" });
        } else notify.error(r.message, { id: "scene-save" });
      } catch {
        notify.error("Could not save. Check the connection and try again.", { id: "scene-save" });
      }
    });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="grid max-w-4xl gap-6 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]"
    >
      <div className="flex flex-col gap-5">
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Theme</legend>
          <div className="grid grid-cols-2 gap-2">
            {SCENE_THEMES.map((t) => {
              const { label, Icon } = THEMES[t];
              return (
                <label key={t} className={`cursor-pointer overflow-hidden rounded-lg border text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring ${theme === t ? "border-primary font-medium ring-1 ring-primary" : "text-muted-foreground hover:text-foreground"}`}>
                  <input type="radio" name="theme" value={t} checked={theme === t} onChange={() => setTheme(t)} className="sr-only" />
                  <span aria-hidden className="block h-10 border-b" style={{ ...backdropVars(all), background: sceneBackdropCss(t) }} />
                  <span className="flex items-center justify-center gap-1.5 px-2 py-1.5">
                    <Icon className="size-3.5" aria-hidden /> {label}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Background</legend>
          <div className="grid grid-cols-2 gap-1 rounded-lg border bg-muted/40 p-1">
            {STYLES.map((o) => (
              <label key={o.value} className={`cursor-pointer rounded-md px-3 py-1.5 text-center text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring ${s.style === o.value ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                <input type="radio" name="style" value={o.value} checked={s.style === o.value} onChange={() => set({ style: o.value })} className="sr-only" />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>
        <ColorField key={`${theme}-top`} id="scene-top" label={two ? "Top colour" : "Colour"} value={s.top} onChange={(top) => set({ top })} />
        {two ? <ColorField key={`${theme}-bottom`} id="scene-bottom" label="Bottom colour" value={s.bottom} onChange={(bottom) => set({ bottom })} /> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={pending || unsaved.length === 0}>{pending ? "Saving…" : "Save backgrounds"}</Button>
          <Button type="button" variant="ghost" disabled={pending || same(s, DEFAULT_SCENE_BACKDROPS[theme])} onClick={() => put(DEFAULT_SCENE_BACKDROPS[theme])}>
            <RotateCcw aria-hidden /> Default grey
          </Button>
        </div>
        {unsaved.length === 0 ? null : <p role="status" className="text-xs text-muted-foreground">Not saved yet: {unsaved.map((t) => THEMES[t].label.toLowerCase()).join(" and ")}. Only this preview has the new colours.</p>}
      </div>

      {/* The view is see-through here, so the colours behind it follow the picker at once. */}
      <figure className="self-start overflow-hidden rounded-xl border shadow-xs">
        <div style={{ ...backdropVars(all), background: sceneBackdropCss(theme) }}>
          <CartonView transparent className="h-80 w-full" geo={box} texture={null} textureRect={null} progress={1} outsideColor={white.color} insideColor={white.look.inside} boardEdge={{ color: white.look.edge }} thickness={0.5} shadowOn />
        </div>
        <figcaption className="border-t bg-background px-3 py-2 text-xs text-muted-foreground">Preview: {THEMES[theme].label.toLowerCase()}. Drag to turn the box.</figcaption>
      </figure>
    </form>
  );
}
