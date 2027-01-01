"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, ChevronRight, CircleHelp } from "lucide-react";
import type { ParamDescriptor } from "@packaging/dieline-engine";
import { MM_PER_INCH, fmtLength, fmtRange, fromDisplay, gradeLabel, toDisplay, type MaterialGrade, type MaterialType, type Unit } from "./units";

const inputCls =
  "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground";


/**
 * A small help icon beside a field's label. A click opens the note in a popup next to it (fixed, so the
 * scrolling side panel cannot clip it); the icon again, Esc, a click elsewhere or scrolling closes it.
 */
function FieldHelp({ label, children }: { label: string; children: string }) {
  const [box, setBox] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!box) return;
    const close = () => setBox(null);
    const down = (e: globalThis.PointerEvent) => {
      const t = e.target as Node;
      if (!note.current?.contains(t) && !btn.current?.contains(t)) close();
    };
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        btn.current?.focus();
      }
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", esc);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [box]);
  const toggle = () => {
    if (box) return setBox(null);
    const r = btn.current?.getBoundingClientRect();
    if (r) setBox({ left: Math.max(8, Math.min(r.left - 8, window.innerWidth - 248)), top: r.bottom + 6 });
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={`Help: ${label}`}
        aria-expanded={box !== null}
        aria-controls={box ? id : undefined}
        onClick={toggle}
        className="ml-1 inline-grid size-4 translate-y-[2px] place-items-center rounded-full text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <CircleHelp className="size-3.5" aria-hidden />
      </button>
      {box ? (
        <div ref={note} id={id} role="note" style={{ position: "fixed", left: box.left, top: box.top, width: 240 }} className="z-50 rounded-xl border bg-popover p-3 text-xs leading-relaxed font-normal text-popover-foreground shadow-lg">
          {children}
        </div>
      ) : null}
    </>
  );
}

/** One engine parameter. Numbers are stored in mm; the unit switch only changes what is typed and shown. */
export function ParamField({
  p,
  value,
  unit,
  placeholderMm,
  error,
  disabled,
  onUsePlaceholder,
  onChange,
  lit = false,
  onActive,
}: {
  p: ParamDescriptor;
  /** mm text (or the enum value). */
  value: string;
  unit: Unit;
  placeholderMm?: number;
  error?: string;
  disabled?: boolean;
  /** Copies the calculated default into an empty field when it is double-clicked. */
  onUsePlaceholder?: (mm: number) => void;
  onChange: (v: string) => void;
  /** Lit up softly: the panel the mouse is over on the dieline (or the 3D box) is changed by this setting. */
  lit?: boolean;
  /** Called with true when the mouse or the keyboard is on this field and false when it leaves: the dieline blinks the panels it changes. */
  onActive?: (on: boolean) => void;
}) {
  const id = `param-${p.key}`;
  const wrap = `flex flex-col gap-1 rounded-md transition-colors duration-150 ${lit ? "bg-primary/10 ring-2 ring-primary/40 ring-offset-2 ring-offset-background" : ""}`;
  const active = onActive ? { onMouseEnter: () => onActive(true), onMouseLeave: () => onActive(false), onFocus: () => onActive(true), onBlur: () => onActive(false) } : {};
  const [draft, setDraft] = useState<string | null>(null);
  const hintId = `${id}-hint`;
  const hint = error; // the help text itself lives behind the help icon; only a problem stays visible

  if (p.kind === "enum") {
    return (
      <div className={wrap} {...active}>
        <div className="flex items-center">
          <label htmlFor={id} className="text-xs font-medium">{p.label}</label>
          {p.help ? <FieldHelp label={p.label}>{p.help}</FieldHelp> : null}
        </div>
        <select id={id} value={value} aria-describedby={hint ? hintId : undefined} onChange={(e) => onChange(e.target.value)} className={inputCls}>
          {p.options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        {hint ? <p id={hintId} className="text-xs text-destructive">{hint}</p> : null}
      </div>
    );
  }

  const isLength = p.unit === "mm";
  const u: Unit = isLength ? unit : "mm";
  const times = p.shownTimes ?? 1;
  const seen = (mm: string) => (times === 1 || mm.trim() === "" || !Number.isFinite(Number(mm)) ? mm : String(Number((Number(mm) * times).toFixed(2))));
  const kept = (mm: string) => (times === 1 || mm.trim() === "" || !Number.isFinite(Number(mm)) ? mm : String(Number((Number(mm) / times).toFixed(6))));
  const shown = draft ?? toDisplay(seen(value), u);
  const div = (u === "in" ? MM_PER_INCH : 1) / times;
  const ph = placeholderMm === undefined ? (p.optional ? "auto" : undefined) : `${p.optional ? "auto" : "default"} (${toDisplay(String((placeholderMm * times).toFixed(2)), u)})`;
  return (
    <div className={wrap} {...active}>
      <div className="flex items-center">
        <label htmlFor={id} className="text-xs font-medium">
          {p.label}
          <span className="font-normal text-muted-foreground"> ({isLength ? unit : "×"})</span>
        </label>
        {p.help ? <FieldHelp label={p.label}>{p.help}</FieldHelp> : null}
      </div>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={p.min / div}
        max={p.max / div}
        step={u === "in" ? "any" : p.step}
        value={shown}
        disabled={disabled}
        placeholder={ph}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint ? hintId : undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          onChange(kept(fromDisplay(e.target.value, u)));
        }}
        onBlur={() => setDraft(null)}
        onDoubleClick={() => {
          if (value.trim() === "" && placeholderMm !== undefined) {
            setDraft(null);
            onUsePlaceholder?.(placeholderMm);
          }
        }}
        className={inputCls}
      />
      {hint ? <p id={hintId} className="text-xs text-destructive">{hint}</p> : null}
    </div>
  );
}

/** Width (px) the list of items of the material menu can take. */
const ITEMS_W = 320;

/**
 * One field for the material. It opens a menu of board families; pointing at a family (or
 * pressing Right) opens its items in a submenu next to it, and picking an item closes both.
 * A fixed item decides the thickness. The menu is `fixed`-positioned so the scrolling side
 * panel cannot clip it.
 */
export function MaterialPicker({
  types,
  typeId,
  gradeId,
  unit,
  onPick,
}: {
  types: readonly MaterialType[];
  typeId: string;
  gradeId: string;
  unit: Unit;
  onPick: (typeId: string, gradeId: string) => void;
}) {
  const type = types.find((t) => t.id === typeId) ?? types[0]!;
  const grade = type.grades.find((g) => g.id === gradeId) ?? type.grades[0]!;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(type.id);
  /** Where the menu is, and where its list of items has room: beside it, or (phones) under it. */
  const [box, setBox] = useState<{ left: number; top: number; width: number; items: "right" | "left" | "below" } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const uid = useId();

  const show = () => {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    setBox({ left: r.left, top: r.bottom + 4, width: r.width, items: r.right + ITEMS_W <= window.innerWidth ? "right" : r.left >= ITEMS_W ? "left" : "below" });
    setActive(type.id);
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const down = (e: globalThis.PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false);
    };
    const away = () => setOpen(false);
    document.addEventListener("pointerdown", down);
    window.addEventListener("resize", away);
    window.addEventListener("scroll", away, true);
    // Focus the current family so the arrow keys work straight away.
    menu.current?.querySelector<HTMLElement>(`[data-type="${type.id}"]`)?.focus();
    return () => {
      document.removeEventListener("pointerdown", down);
      window.removeEventListener("resize", away);
      window.removeEventListener("scroll", away, true);
    };
  }, [open, type.id]);

  const items = (level: "type" | "grade") => Array.from(menu.current?.querySelectorAll<HTMLElement>(`[data-level="${level}"]`) ?? []);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = document.activeElement as HTMLElement | null;
    const level = el?.dataset.level as "type" | "grade" | undefined;
    if (!el || !level) return;
    const list = items(level);
    const i = list.indexOf(el);
    if (e.key === "Escape") close(true);
    else if (e.key === "ArrowDown") list[(i + 1) % list.length]?.focus();
    else if (e.key === "ArrowUp") list[(i - 1 + list.length) % list.length]?.focus();
    else if (e.key === "ArrowRight" && level === "type") items("grade")[0]?.focus();
    else if (e.key === "ArrowLeft" && level === "grade") menu.current?.querySelector<HTMLElement>(`[data-type="${active}"]`)?.focus();
    else if (e.key === "Tab") setOpen(false);
    else return;
    if (e.key !== "Tab") e.preventDefault();
  };

  const activeType = types.find((t) => t.id === active) ?? type;
  const row = "flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm outline-none";

  return (
    <div className="flex flex-col gap-1">
      <span id={`${uid}-label`} className="text-xs font-medium">Material</span>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-labelledby={`${uid}-label ${uid}-value`}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            show();
          }
        }}
        className={`${inputCls} flex items-center gap-2 text-left ${open ? "border-ring ring-3 ring-ring/50" : ""}`}
      >
        <span className="size-5 shrink-0 rounded-full border" style={{ background: type.color }} aria-hidden />
        <span id={`${uid}-value`} className="min-w-0 flex-1 truncate">{gradeLabel(grade, unit)}</span>
        <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && box ? (
        <div
          ref={menu}
          role="menu"
          aria-label="Material"
          onKeyDown={keys}
          style={{ position: "fixed", left: box.left, top: box.top, width: box.width }}
          className="z-50"
        >
          <div className="overflow-hidden rounded-xl border bg-popover py-1 text-popover-foreground shadow-lg">
            {types.map((t) => {
              const on = t.id === active;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={on}
                  data-level="type"
                  data-type={t.id}
                  tabIndex={-1}
                  onPointerEnter={() => setActive(t.id)}
                  onFocus={() => setActive(t.id)}
                  onClick={() => setActive(t.id)}
                  className={`${row} ${on ? "bg-muted" : ""} ${t.id === type.id ? "font-medium" : ""}`}
                >
                  <span className="flex-1">{t.label}</span>
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                </button>
              );
            })}
          </div>
          <div role="menu" aria-label={`${activeType.label} items`} className={box.items === "below" ? "pt-1" : `absolute top-0 max-h-[70vh] w-max min-w-64 max-w-[22rem] ${box.items === "right" ? "left-full pl-1" : "right-full pr-1"}`}>
            <div className="overflow-y-auto rounded-xl border bg-popover py-1 text-popover-foreground shadow-lg">
              {activeType.grades.map((g) => {
                const on = g.id === grade.id && activeType.id === type.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={on}
                    data-level="grade"
                    tabIndex={-1}
                    onClick={() => {
                      onPick(activeType.id, g.id);
                      close(true);
                    }}
                    className={`${row} hover:bg-muted focus-visible:bg-muted ${on ? "font-medium text-primary" : ""}`}
                  >
                    <span className="size-5 shrink-0 rounded-full border" style={{ background: activeType.color }} aria-hidden />
                    <span className="flex-1">{g.name}</span>
                    {/* The thickness a standard grade has, or the one a flute / custom item starts with. */}
                    <span className="text-xs font-normal text-muted-foreground tabular-nums">{fmtLength(g.thickness, unit)}</span>
                    <span className="grid size-4 place-items-center">{on ? <Check className="size-4" aria-hidden /> : null}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Board thickness with - / + buttons. Fixed by the material for a standard paperboard; typed
 * (with a suggested range) for a flute or a custom item. The fold allowance follows it.
 */
export function ThicknessField({
  p,
  value,
  unit,
  grade,
  sizeMode,
  error,
  onChange,
  step = 0.1,
  help,
}: {
  /** What one press on the buttons adds, mm. */
  step?: number;
  /** Replaces the text behind the help icon. */
  help?: string;
  /** "manufacture" or "inner": only inner lets the thickness change the sheet. */
  sizeMode?: string;
  /** The engine's thickness parameter (limits in mm). */
  p: ParamDescriptor & { kind: "number" };
  /** mm text. */
  value: string;
  unit: Unit;
  grade: MaterialGrade | undefined;
  error?: string;
  onChange: (mmText: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const locked = grade?.fixed ?? false;
  const mm = Number(value);
  const stepMm = unit === "mm" || step !== 0.1 ? step : MM_PER_INCH * 0.004;
  const digits = unit === "in" ? 4 : 3; // a board is a fraction of a millimetre: show a digit or two more than a length
  const bump = (dir: 1 | -1) => {
    const base = Number.isFinite(mm) ? mm : (grade?.thickness ?? p.min);
    const next = Math.min(p.max, Math.max(p.min, Math.round((base + dir * stepMm) * 1000) / 1000));
    setDraft(null);
    onChange(String(next));
  };
  const outside = grade?.suggest && Number.isFinite(mm) && (mm < grade.suggest[0] - 1e-9 || mm > grade.suggest[1] + 1e-9);
  const btn = "grid size-9 shrink-0 place-items-center rounded-lg border bg-background text-lg leading-none hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center">
        <label htmlFor="param-thickness" className="text-xs font-medium">
          {locked ? "Thickness" : "Custom thickness"}
          {grade?.suggest ? <span className="font-normal text-muted-foreground"> ({fmtRange(grade.suggest, unit)})</span> : null}
        </label>
        <FieldHelp label="Thickness">{help ?? ((locked ? "Set by the material. " : "") +
            "A thicker board moves the fold lines outward, so the flat sheet and the 3D box both change and the inside of the box stays the same. " +
            (sizeMode === "inner"
              ? "Sizes you type are the inside of the box."
              : "A size you type is taken as the fold-to-fold size, so it does not move. Clear it to follow the thickness."))}
        </FieldHelp>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Thinner" disabled={locked} onClick={() => bump(-1)} className={btn}>−</button>
        <input
          id="param-thickness"
          type="number"
          inputMode="decimal"
          min={unit === "in" ? p.min / MM_PER_INCH : p.min}
          max={unit === "in" ? p.max / MM_PER_INCH : p.max}
          step="any"
          disabled={locked}
          value={draft ?? toDisplay(value, unit, digits)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || outside ? "param-thickness-hint" : undefined}
          onChange={(e) => {
            setDraft(e.target.value);
            onChange(fromDisplay(e.target.value, unit));
          }}
          onBlur={() => setDraft(null)}
          className={`${inputCls} text-center tabular-nums`}
        />
        <span className="w-6 shrink-0 text-xs text-muted-foreground">{unit}</span>
        <button type="button" aria-label="Thicker" disabled={locked} onClick={() => bump(1)} className={btn}>+</button>
      </div>
      {error || outside ? (
        <p id="param-thickness-hint" className={`text-xs ${error ? "text-destructive" : "text-amber-700 dark:text-amber-400"}`}>
          {error ?? `Outside the suggested range ${fmtRange(grade!.suggest!, unit)}. Check it with your supplier.`}
        </p>
      ) : null}
    </div>
  );
}
