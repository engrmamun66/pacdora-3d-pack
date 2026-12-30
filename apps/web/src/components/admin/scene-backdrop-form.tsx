"use client";

import { useMemo, useState, useTransition } from "react";
import { RotateCcw } from "lucide-react";
import { generateDieline } from "@packaging/dieline-engine";
import { Button } from "@/components/ui/button";
import { boardOf } from "@/lib/board-look";
import { CartonView } from "@/components/viewer3d/carton-view";
import { notify } from "@/lib/notify";
import { SAMPLE_BOXES } from "@/lib/sample-boxes";
import { backdropVars, DEFAULT_SCENE_BACKDROP, SCENE_BACKDROP_CSS, type SceneBackdrop } from "@/lib/scene-backdrop";
import { saveSceneBackdrop } from "@/app/doraadmin/actions";
import { ColorField } from "./color-field";

const STYLES: { value: SceneBackdrop["style"]; label: string }[] = [
  { value: "solid", label: "One colour" },
  { value: "gradient", label: "Two colours" },
];

const same = (a: SceneBackdrop, b: SceneBackdrop) => a.style === b.style && a.top === b.top && a.bottom === b.bottom;

/** The background colour of the 3D views: one colour or two, with a box in front of it that follows every change. */
export function SceneBackdropForm({ initial }: { initial: SceneBackdrop }) {
  const [s, setS] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [pending, start] = useTransition();
  const set = (patch: Partial<SceneBackdrop>) => setS((cur) => ({ ...cur, ...patch }));
  const box = useMemo(() => generateDieline(SAMPLE_BOXES[0]!.generatorId, SAMPLE_BOXES[0]!.params), []);
  const white = useMemo(() => boardOf(box, "white-paperboard"), [box]);
  const two = s.style === "gradient";

  const save = () =>
    start(async () => {
      try {
        const r = await saveSceneBackdrop(s);
        if (r.ok) {
          setSaved(s);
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
        <ColorField id="scene-top" label={two ? "Top colour" : "Colour"} value={s.top} onChange={(top) => set({ top })} />
        {two ? <ColorField id="scene-bottom" label="Bottom colour" value={s.bottom} onChange={(bottom) => set({ bottom })} /> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={pending || same(s, saved)}>{pending ? "Saving…" : "Save background"}</Button>
          <Button type="button" variant="ghost" disabled={pending || same(s, DEFAULT_SCENE_BACKDROP)} onClick={() => setS(DEFAULT_SCENE_BACKDROP)}>
            <RotateCcw aria-hidden /> Default grey
          </Button>
        </div>
        {same(s, saved) ? null : <p role="status" className="text-xs text-muted-foreground">Not saved yet: only this preview has the new background.</p>}
      </div>

      {/* The view is see-through here, so the colours behind it follow the picker at once. */}
      <figure className="overflow-hidden rounded-xl border shadow-xs">
        <div style={{ ...backdropVars(s), background: SCENE_BACKDROP_CSS }}>
          <CartonView transparent className="h-80 w-full" geo={box} texture={null} textureRect={null} progress={1} outsideColor={white.color} insideColor={white.look.inside} boardEdge={{ color: white.look.edge }} thickness={0.5} shadowOn />
        </div>
        <figcaption className="border-t bg-background px-3 py-2 text-xs text-muted-foreground">Preview. Drag to turn the box.</figcaption>
      </figure>
    </form>
  );
}
