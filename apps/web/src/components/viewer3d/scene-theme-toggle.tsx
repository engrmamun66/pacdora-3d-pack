"use client";

import { Moon, Sun } from "lucide-react";
import { setSceneTheme, useSceneTheme } from "./scene-theme";

/** Sun = light background, moon = dark; a click goes to the other one, in every 3D view. */
export function SceneThemeToggle() {
  const dark = useSceneTheme() === "dark";
  const Icon = dark ? Moon : Sun;
  const label = dark ? "Dark background: change to light" : "Light background: change to dark";
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      onClick={() => setSceneTheme(dark ? "light" : "dark")}
      className="grid size-8 place-items-center rounded-lg border bg-background/80 text-muted-foreground shadow-xs backdrop-blur transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Icon className="size-4" aria-hidden />
    </button>
  );
}
