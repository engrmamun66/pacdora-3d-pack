"use client";

import { useState } from "react";

const HEX = /^#[0-9a-fA-F]{6}$/;
const input = "h-9 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground";

/** A colour as a picker plus its code. */
export function ColorField({ id, label, value, disabled = false, onChange, hint }: { id: string; label: string; value: string; disabled?: boolean; hint?: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  // Follow the picker (and a reset); a half-typed code is kept until it is valid.
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <div className="flex items-center gap-2">
        <input type="color" aria-label={`Pick: ${label}`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="h-9 w-11 cursor-pointer rounded-lg border bg-background p-1 disabled:cursor-not-allowed disabled:opacity-50" />
        <input
          id={id}
          value={draft}
          maxLength={7}
          disabled={disabled}
          aria-describedby={hint ? `${id}-h` : undefined}
          aria-invalid={draft.length > 1 && !HEX.test(draft)}
          onChange={(e) => {
            const v = e.target.value.startsWith("#") ? e.target.value : `#${e.target.value}`;
            setDraft(v);
            if (HEX.test(v)) onChange(v.toLowerCase());
          }}
          className={`${input} w-28 font-mono aria-invalid:border-destructive`}
        />
      </div>
      {hint ? <p id={`${id}-h`} className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
