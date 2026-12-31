"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether the camera keeps what is shown in the middle of the picture while the box folds: the checkbox in the top right corner of the 3D
 * views, one choice for all of them. On every time the site is opened; it is not remembered.
 */
let on = true;
const listeners = new Set<() => void>();

export function setAutoFocus(next: boolean): void {
  on = next;
  listeners.forEach((l) => l());
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

export const useAutoFocus = (): boolean => useSyncExternalStore(subscribe, () => on, () => true);
