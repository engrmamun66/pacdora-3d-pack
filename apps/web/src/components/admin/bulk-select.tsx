"use client";

import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";

interface Bulk {
  /** Every row on this page, in the order shown. */
  ids: string[];
  selected: Set<string>;
  toggle: (id: string, shift: boolean) => void;
  setAll: (on: boolean) => void;
}

const Ctx = createContext<Bulk | null>(null);
export const useBulk = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("Bulk selection used outside its provider.");
  return c;
};

/**
 * Selection for an admin table: a checkbox per row (shift + click picks a whole stretch) and one in the header for the whole page.
 * Put the bar of actions inside it; it reads the selection with useBulk(). Rows that leave the page (another page, another filter)
 * drop out of the selection.
 */
export function BulkSelect({ ids, children }: { ids: string[]; children: ReactNode }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const last = useRef<string | null>(null);
  const selected = useMemo(() => new Set(ids.filter((i) => picked.has(i))), [ids, picked]);

  const value: Bulk = {
    ids,
    selected,
    toggle: (id, shift) => {
      setPicked((prev) => {
        const next = new Set(ids.filter((i) => prev.has(i)));
        const from = last.current ? ids.indexOf(last.current) : -1;
        const at = ids.indexOf(id);
        if (shift && from >= 0 && at >= 0) {
          const on = !next.has(id);
          for (const i of ids.slice(Math.min(from, at), Math.max(from, at) + 1)) {
            if (on) next.add(i);
            else next.delete(i);
          }
        } else if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      last.current = id;
    },
    setAll: (on) => setPicked(on ? new Set(ids) : new Set()),
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const box = "size-4 cursor-pointer accent-foreground";

/** The checkbox in the table header: picks or clears the whole page. */
export function HeaderCheck({ noun }: { noun: string }) {
  const { ids, selected, setAll } = useBulk();
  const all = ids.length > 0 && selected.size === ids.length;
  return (
    <input
      type="checkbox"
      aria-label={`Select all ${noun} on this page`}
      title="Select all on this page"
      className={box}
      disabled={ids.length === 0}
      checked={all}
      ref={(el) => { if (el) el.indeterminate = selected.size > 0 && !all; }}
      onChange={() => setAll(!all)}
    />
  );
}

/** The checkbox of one row. Shift + click picks everything between this and the last one clicked. */
export function RowCheck({ id, name }: { id: string; name: string }) {
  const { selected, toggle } = useBulk();
  return (
    <input
      type="checkbox"
      data-row-check
      aria-label={`Select ${name}`}
      className={box}
      checked={selected.has(id)}
      onChange={() => undefined}
      onClick={(e) => toggle(id, e.shiftKey)}
    />
  );
}
