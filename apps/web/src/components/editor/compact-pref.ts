"use client";

import { useSyncExternalStore } from "react";
import { createPref } from "@/lib/local-pref";

/**
 * The compact layout of the online design page, for small screens: everything that is in the two side bars moves into one on the
 * left, behind upright tabs (compact-rail.tsx). The choices here are kept in this browser only, the same for every design.
 * In a file of its own, because the loading page draws the same layout and must not pull in the canvas library.
 */

/** From top to bottom. "properties" is Artwork & Background: what is selected, and the box background. Material is left out for a dieline without a choice of boards, Layouts for a dieline without a 3D view (or a site without layouts). */
export const SIDE_TABS = ["uploads", "properties", "material", "layouts", "layers"] as const;
export type SideTab = (typeof SIDE_TABS)[number];

/** Height of each tab: with room around its name, and less in a low window. */
export const TAB_H: Record<SideTab, string> = { uploads: "h-28 min-h-15", properties: "h-42 min-h-37", material: "h-28 min-h-15", layouts: "h-28 min-h-15", layers: "h-28 min-h-15" };

/** Width (px) of the strip with the tabs, and of the whole left bar while a tab is open: under 304 the buttons of the Background panel break into two lines beside a scrollbar. */
export const RAIL_W = 28;
export const COMPACT_W = 320;

/** The "Compact" checkbox in the top bar. */
export const compactPref = createPref<"on" | "off">("editor.compact", "off", (v): v is "on" | "off" => v === "on" || v === "off");
/** Whether the panel of the chosen tab is open (shut = only the strip shows, all the room is for the dieline). */
export const sidePanelPref = createPref<"open" | "shut">("editor.compactPanel", "open", (v): v is "open" | "shut" => v === "open" || v === "shut");

export const useCompact = (): boolean => useSyncExternalStore(compactPref.subscribe, compactPref.read, () => compactPref.fallback) === "on";
export const useSidePanelOpen = (): boolean => useSyncExternalStore(sidePanelPref.subscribe, sidePanelPref.read, () => sidePanelPref.fallback) === "open";
