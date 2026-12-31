"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { createPref } from "@/lib/local-pref";

/** The template whose edit icon was clicked last in this browser, "" = none yet. */
const lastEdited = createPref<string>("admin-last-edited-template", "", (v): v is string => typeof v === "string");

/** Call it at the click on an edit icon. */
export const markLastEdited = (slug: string) => lastEdited.write(slug);

/** A row of the admin template list. The one edited last keeps a 2 px border on its left, so it is easy to find again. */
export function LastEditedRow({ id, className, children }: { id: string; className: string; children: ReactNode }) {
  const last = useSyncExternalStore(lastEdited.subscribe, lastEdited.read, () => lastEdited.fallback) === id;
  // Drawn as a shadow inside the first cell: a real border would push the row to the side.
  return <tr aria-current={last || undefined} className={`${className} ${last ? "[&>td:first-child]:shadow-[inset_2px_0_0_var(--primary)]" : ""}`}>{children}</tr>;
}
