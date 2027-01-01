"use client";

import { Moon, Sun } from "lucide-react";
import { setSceneTheme, useSceneTheme } from "./scene-theme";
import { toolButton, toolIcon } from "./tool-look";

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
      className={toolButton()}
    >
      <Icon className={toolIcon} aria-hidden />
    </button>
  );
}
