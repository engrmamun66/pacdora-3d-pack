"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

/** Colours offered for a face: plain board-like colours first, then strong ones. */
const FACE_COLORS = ["#ffffff", "#f3e6d3", "#f4c95d", "#fbd5e3", "#e86a6a", "#8c1d1d", "#8a5a2b", "#0f6b1d", "#3b82f6", "#9ca3af", "#111111"] as const;

/** What the popup works with: the panels of the box, their colours, and what to do with a choice. */
export type FaceColors = {
  panels: readonly { id: string; label: string }[];
  /** Panel id -> colour. */
  colors: Readonly<Record<string, string>>;
  /** The box has background pictures: they are drawn over the face colours. */
  covered: boolean;
  /** Colour these panels (null = take their colour away). */
  onPick: (panelIds: string[], color: string | null) => void;
  /** The one panel that is chosen in the popup (null = the whole box, or the popup is closed). */
  onTarget: (panelId: string | null) => void;
};

/**
 * The popup of the Face color tool, over the middle of the tool bar: a colour for the whole box, or for the one panel chosen in it.
 * A choice is applied at once (one undo step) and closes the popup; so does a press outside `bar` (the tool bar with the popup), and Esc.
 */
export function FaceColorPopup({ faces, bar, maxWidth, onClose }: { faces: FaceColors; bar: React.RefObject<HTMLDivElement | null>; maxWidth: number; onClose: () => void }) {
  const [target, setTarget] = useState(""); // "" = the whole box
  const custom = useRef<HTMLInputElement>(null);
  /** A custom colour that is being chosen and is not applied yet. */
  const pending = useRef<string | null>(null);

  const ids = target ? [target] : faces.panels.map((p) => p.id);
  const used = new Set(ids.map((id) => faces.colors[id]?.toLowerCase() ?? null));
  const mixed = used.size > 1;
  const color = mixed ? undefined : ([...used][0] ?? null);

  const pick = (c: string | null) => {
    pending.current = null;
    faces.onPick(ids, c);
    onClose();
  };
  const onPicked = useEffectEvent(pick);
  const onLeave = useEffectEvent(() => (pending.current ? pick(pending.current) : onClose()));
  const onEscape = useEffectEvent(onClose);
  const onTarget = useEffectEvent(faces.onTarget);

  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) onLeave();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onEscape();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", esc, true);
    };
  }, [bar]);

  // The browser's colour picker fires "input" all the time and "change" when it is closed: only the last one counts.
  useEffect(() => {
    const el = custom.current;
    if (!el) return;
    const moving = () => (pending.current = el.value);
    const done = () => onPicked(el.value);
    el.addEventListener("input", moving);
    el.addEventListener("change", done);
    return () => {
      el.removeEventListener("input", moving);
      el.removeEventListener("change", done);
    };
  }, []);

  // The chosen panel is outlined on the dieline while the popup is open.
  useEffect(() => {
    onTarget(target || null);
    return () => onTarget(null);
  }, [target]);

  const hint = [mixed && "The panels have different colors. A color here replaces them all.", faces.covered && "The background picture is drawn over this color."].filter(Boolean).join(" ");
  const ring = "ring-2 ring-foreground ring-offset-1";
  const focus = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1";

  return (
    <div role="dialog" aria-label="Face color" className="absolute bottom-full left-1/2 z-20 mb-3 w-[17rem] -translate-x-1/2 rounded-xl border bg-background p-3 text-left shadow-lg" style={{ maxWidth }}>
      <div className="mb-2 flex h-7 items-center justify-between gap-3">
        <p className="shrink-0 text-sm font-semibold">Face color</p>
        {faces.panels.length > 1 ? (
          <select aria-label="What to color" value={target} onChange={(e) => setTarget(e.target.value)} className="h-7 min-w-0 max-w-36 rounded-md border bg-background px-1.5 text-xs">
            <option value="">Whole box</option>
            {faces.panels.map((p) => (
              <option key={p.id} value={p.id}>{p.label || p.id}</option>
            ))}
          </select>
        ) : (
          <span className="truncate text-xs text-muted-foreground">Whole box</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          title="No face color"
          aria-label="No face color"
          aria-pressed={color === null}
          onClick={() => pick(null)}
          className={`relative grid size-7 place-items-center overflow-hidden rounded-full border bg-white ${color === null ? ring : focus}`}
        >
          <span aria-hidden className="absolute h-px w-9 rotate-45 bg-red-500" />
        </button>
        {FACE_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            title={c}
            aria-label={`Face color ${c}`}
            aria-pressed={color === c}
            onClick={() => pick(c)}
            className={`size-7 rounded-full border ${color === c ? ring : focus}`}
            style={{ backgroundColor: c }}
          />
        ))}
        <label title="Pick any color" className="relative grid size-7 cursor-pointer place-items-center overflow-hidden rounded-full border focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1" style={{ background: "conic-gradient(#f43f5e, #f59e0b, #22c55e, #06b6d4, #6366f1, #d946ef, #f43f5e)" }}>
          <span className="sr-only">Pick any color</span>
          <input ref={custom} type="color" defaultValue={color ?? "#ffffff"} className="absolute inset-0 size-full cursor-pointer opacity-0" />
        </label>
      </div>
      {hint ? <p className="mt-2 text-[11px] leading-snug text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
