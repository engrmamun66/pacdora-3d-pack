"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { SceneTheme } from "@/lib/scene-backdrop";
import { DEFAULT_SCENE_TOOLS, USUAL_SCENE_TOOLS, type SceneAudience as Audience, type SceneToolSettings, type SceneToolsByAudience } from "@/lib/scene-tools";

const All = createContext<SceneToolsByAudience>(USUAL_SCENE_TOOLS);
const Settings = createContext<SceneToolSettings>(DEFAULT_SCENE_TOOLS);

/** The tools and the shadow of the 3D views for who is looking, as set in Settings > 3D view > Shadow & tools. */
export const useSceneToolSettings = (): SceneToolSettings => useContext(Settings);

/** Around every page (the root layout). Whoever is looking is a "user" until a `SceneAudience` inside says otherwise. */
export function SceneToolsProvider({ settings, children }: { settings: SceneToolsByAudience; children: ReactNode }) {
  return (
    <All value={settings}>
      <Settings value={settings.user}>{children}</Settings>
    </All>
  );
}

/** Around the pages of super admins and of Clients: their own tools. */
export function SceneAudience({ is, children }: { is: Audience; children: ReactNode }) {
  return <Settings value={useContext(All)[is]}>{children}</Settings>;
}

/** What is picked with the light / dark and the auto focus buttons of a preview; null = nothing yet. Everywhere else these are kept for the whole site. */
interface PreviewPicks {
  theme: SceneTheme | null;
  focus: boolean | null;
  pick: (p: { theme?: SceneTheme; focus?: boolean }) => void;
}
const Picks = createContext<PreviewPicks | null>(null);
export const usePreviewPicks = () => useContext(Picks);

/** The 3D view of the settings page: it opens with settings that are not saved yet, whatever the admin picked in other views. */
export function SceneToolsPreview({ settings, children }: { settings: SceneToolSettings; children: ReactNode }) {
  const [picked, setPicked] = useState<Pick<PreviewPicks, "theme" | "focus">>({ theme: null, focus: null });
  const picks = useMemo(() => ({ ...picked, pick: (p: { theme?: SceneTheme; focus?: boolean }) => setPicked((cur) => ({ ...cur, ...p })) }), [picked]);
  return (
    <Settings value={settings}>
      <Picks value={picks}>{children}</Picks>
    </Settings>
  );
}
