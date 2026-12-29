"use client";

import { useState } from "react";
import { DEFAULT_BOX_COLOR, HERO_POSITIONS, type HeroSettings } from "@/lib/hero-settings";

const FALLBACK_COLOR = "#f4f4f2";
const HEX = /^#[0-9a-fA-F]{6}$/;

/** "Use default" checkbox plus colour picker, hex field and swatch. null = the default. A half-typed code is kept here until it is valid. */
function ColourField({ legend, hint, defaultLabel, name, value, start, onChange }: { legend: string; hint: string; defaultLabel: string; name: string; value: string | null; /** The colour the picker has before one was chosen. */ start: string; onChange: (v: string | null) => void }) {
  const [text, setText] = useState(value ?? start);
  const byDefault = value === null;
  const valid = HEX.test(text);
  const hintId = `${name}-hint`;
  const type = (v: string) => {
    setText(v);
    if (HEX.test(v)) onChange(v);
  };
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={hintId}>
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={byDefault} onChange={(e) => { if (!valid) setText(start); onChange(e.target.checked ? null : valid ? text : start); }} />
        {defaultLabel}
      </label>
      <div className={`flex items-center gap-3 ${byDefault ? "opacity-50" : ""}`}>
        <input type="color" aria-label={`${legend} picker`} disabled={byDefault} value={valid ? text : (value ?? start)} onChange={(e) => type(e.target.value)} className="h-10 w-14 cursor-pointer rounded-md border bg-background p-1 disabled:cursor-not-allowed" />
        <input aria-label={`${legend} as hex`} disabled={byDefault} value={text} maxLength={7} onChange={(e) => type(e.target.value)} aria-invalid={!byDefault && !valid} className="h-10 w-32 rounded-lg border border-input bg-background px-3 font-mono text-sm aria-invalid:border-destructive" />
        <span className="size-10 rounded-lg border" style={{ background: byDefault ? "linear-gradient(135deg,#fff,#eee)" : valid ? text : "transparent" }} aria-hidden />
      </div>
      <p id={hintId} className="text-xs text-muted-foreground">{hint}</p>
    </fieldset>
  );
}

/** The moving box of the home page hero: which template, where it starts, and the colours around it. */
export function HeroBoxFields({ value, onChange, templates }: { value: HeroSettings; onChange: (v: HeroSettings) => void; templates: { id: string; name: string }[] }) {
  const set = (patch: Partial<HeroSettings>) => onChange({ ...value, ...patch });
  const templateId = value.templateId ?? "";
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="hero-template" className="text-sm font-medium">Template shown in the 3D view</label>
        <select
          id="hero-template"
          value={templateId}
          onChange={(e) => set({ templateId: e.target.value || null })}
          aria-describedby="hero-template-hint"
          className="h-10 rounded-lg border border-input bg-background px-3 text-sm"
        >
          <option value="">Default (straight tuck end box)</option>
          {/* A template that was hidden since it was chosen stays in the list, so saving does not silently change it. */}
          {templateId && !templates.some((t) => t.id === templateId) ? <option value={templateId}>{templateId} (no longer available)</option> : null}
          {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <p id="hero-template-hint" className="text-xs text-muted-foreground">
          The box that folds and unfolds in the home page hero. Only templates on the public site (not Draft or Hide) with a 3D view are listed. If the chosen template is hidden or loses its 3D view later, the home page shows the default box.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="hero-initial" className="text-sm font-medium">Box initial position</label>
        <select
          id="hero-initial"
          value={value.initial}
          onChange={(e) => set({ initial: e.target.value as HeroSettings["initial"] })}
          aria-describedby="hero-initial-hint"
          className="h-10 rounded-lg border border-input bg-background px-3 text-sm"
        >
          {HERO_POSITIONS.map((p) => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
        </select>
        <p id="hero-initial-hint" className="text-xs text-muted-foreground">
          {HERO_POSITIONS.find((p) => p.value === value.initial)?.hint} The animation starts from here, and visitors who prefer reduced motion see this pose.
        </p>
      </div>

      <ColourField
        legend="Background colour"
        hint="Whole hero section. Text and menu switch to light or dark automatically so they stay readable."
        defaultLabel="Use the default look (soft gradient)"
        name="background"
        start={FALLBACK_COLOR}
        value={value.background}
        onChange={(background) => set({ background })}
      />

      <ColourField
        legend="Box colour"
        hint="The colour of the animated box itself (its outside). Pick a colour that differs from the panel behind it."
        defaultLabel={`Use the default indigo (${DEFAULT_BOX_COLOR})`}
        name="boxColor"
        start={DEFAULT_BOX_COLOR}
        value={value.boxColor}
        onChange={(boxColor) => set({ boxColor })}
      />

      <ColourField
        legend="Animation box background"
        hint="A rounded panel behind the animated box. Leave on default to let the hero background show through."
        defaultLabel="No panel (use the hero background)"
        name="boxBackground"
        start="#e9ecff"
        value={value.boxBackground}
        onChange={(boxBackground) => set({ boxBackground })}
      />
    </div>
  );
}
