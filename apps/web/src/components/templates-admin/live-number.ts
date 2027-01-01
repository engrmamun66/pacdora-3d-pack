"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

/** How far the wheel turns for one step (px). A notch of a mouse wheel counts once, however far it scrolls; a trackpad adds up. */
const WHEEL_STEP = 40;
const LINE = 1; // WheelEvent.deltaMode: lines instead of pixels
/** How long (ms) the number that was sent last counts as the value of the field, while the page may still have to draw it. */
const DRAW_MS = 500;

/** The whole steps in a turn of the wheel (up = more), and what is left over for the next one. */
export function wheelSteps(rest: number, delta: number, mode: number): { steps: number; rest: number } {
  const turned = Math.min(WHEEL_STEP, Math.max(-WHEEL_STEP, mode >= LINE ? delta * WHEEL_STEP : delta));
  // Turning back starts afresh: what was left over belongs to the other direction.
  const sum = (Math.sign(rest) === Math.sign(turned) ? rest : 0) + turned;
  const steps = Math.trunc(sum / WHEEL_STEP);
  return { steps: steps === 0 ? 0 : -steps, rest: sum - steps * WHEEL_STEP };
}

/**
 * For a number field that applies every change at once: what is typed, the arrows (keys and buttons), and the wheel while the field has the
 * focus (without it the wheel scrolls the page, as always). `emptyIs` = the number an emptied field stands for (shown pale until the field is
 * left); without it nothing is applied while the field is empty, as with a half typed "-". Leaving the field shows the real value again.
 * `whole` = no decimals.
 */
export function useLiveNumber({ value, min, max, whole = false, emptyIs, onValue }: { value: number; min: number; max: number; whole?: boolean; emptyIs?: number; onValue: (n: number) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  /** The last number sent, and when: the wheel turns on before the page has drawn the one before, and no turn may get lost. */
  const sent = useRef({ n: value, at: -Infinity });
  const current = () => (performance.now() - sent.current.at < DRAW_MS ? sent.current.n : value);
  const apply = (n: number) => {
    const next = Math.min(max, Math.max(min, whole ? Math.round(n) : n));
    if (next === value && next === current()) return;
    sent.current = { n: next, at: performance.now() };
    onValue(next);
  };
  const rest = useRef(0);
  const onWheel = useEffectEvent((e: WheelEvent) => {
    if (document.activeElement !== ref.current || e.ctrlKey || e.deltaY === 0) return;
    e.preventDefault();
    const turn = wheelSteps(rest.current, e.deltaY, e.deltaMode);
    rest.current = turn.rest;
    if (turn.steps === 0) return;
    setDraft(null);
    // Not 0.30000000000000004 after 0.1 + 0.2.
    apply(Number((current() + turn.steps).toFixed(3)));
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Not through React: its wheel listener is passive, so the page would scroll along.
    const listen = (e: WheelEvent) => onWheel(e);
    el.addEventListener("wheel", listen, { passive: false });
    return () => el.removeEventListener("wheel", listen);
  }, []);
  return {
    ref,
    type: "number",
    min,
    max,
    step: 1,
    value: draft ?? String(value),
    placeholder: emptyIs === undefined ? undefined : String(emptyIs),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setDraft(e.target.value);
      // A half typed number ("-") also reads as "", but it is not an emptied field.
      const n = e.target.value.trim() !== "" ? Number(e.target.value) : e.target.validity.badInput ? undefined : emptyIs;
      if (n !== undefined && Number.isFinite(n)) apply(n);
    },
    onBlur: () => {
      sent.current.at = -Infinity;
      rest.current = 0;
      setDraft(null);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      setDraft(null);
    },
  } as const;
}
