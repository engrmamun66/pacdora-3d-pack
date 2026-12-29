"use client";

import { createContext, createElement, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";

/** What a customer put in the cart on one Client's portal. Kept in this browser (per Client) until the order is placed. */
export interface CartLine {
  hash: string;
  name: string;
  thumbnail: string | null;
  quantity: number;
  details: string;
}

const CartId = createContext("");
/** Around the pages of a Client's portal. `id` never changes, so the cart stays when the Client changes the name in their address. */
export const CartProvider = ({ id, children }: { id: string; children: ReactNode }) => createElement(CartId.Provider, { value: id }, children);

const key = (cartId: string) => `portal-cart:${cartId}`;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const read = (cartId: string): string => {
  try {
    return localStorage.getItem(key(cartId)) ?? "[]";
  } catch {
    return "[]";
  }
};
const write = (cartId: string, lines: CartLine[]) => {
  try {
    localStorage.setItem(key(cartId), JSON.stringify(lines));
  } catch {
    // storage full or blocked: the cart then lasts only until the page is closed
  }
  emit();
};

const parse = (raw: string): CartLine[] => {
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter((l): l is CartLine => typeof l?.hash === "string" && typeof l?.quantity === "number") : [];
  } catch {
    return [];
  }
};

export function useCart() {
  const cartId = useContext(CartId);
  const raw = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      window.addEventListener("storage", cb);
      return () => {
        listeners.delete(cb);
        window.removeEventListener("storage", cb);
      };
    },
    () => read(cartId),
    () => "[]",
  );
  const lines = useMemo(() => parse(raw), [raw]);
  const add = useCallback(
    (line: Omit<CartLine, "quantity" | "details"> & { quantity?: number; details?: string }) => {
      const now = parse(read(cartId));
      const at = now.findIndex((l) => l.hash === line.hash);
      const q = Math.max(1, Math.floor(line.quantity ?? 1));
      if (at >= 0) now[at] = { ...now[at]!, quantity: Math.min(1_000_000, now[at]!.quantity + q), details: line.details ?? now[at]!.details };
      else now.push({ hash: line.hash, name: line.name, thumbnail: line.thumbnail, quantity: q, details: line.details ?? "" });
      write(cartId, now);
    },
    [cartId],
  );
  const patch = useCallback(
    (hash: string, p: Partial<Pick<CartLine, "quantity" | "details">>) => {
      write(cartId, parse(read(cartId)).map((l) => (l.hash === hash ? { ...l, ...p, quantity: Math.max(1, Math.min(1_000_000, Math.floor(p.quantity ?? l.quantity))) } : l)));
    },
    [cartId],
  );
  const remove = useCallback((hash: string) => write(cartId, parse(read(cartId)).filter((l) => l.hash !== hash)), [cartId]);
  const clear = useCallback(() => write(cartId, []), [cartId]);
  return { lines, count: lines.reduce((a, l) => a + l.quantity, 0), add, patch, remove, clear };
}
