"use client";

import { Moon, Sun } from "lucide-react";
import { useSceneThemeChoice } from "./scene-theme";
import { toolButton, toolIcon } from "./tool-look";

/** Sun = light background, moon = dark; a click goes to the other one, in every 3D view. */
export function SceneThemeToggle() {
  const [theme, choose] = useSceneThemeChoice();
  const dark = theme === "dark";
  const Icon = dark ? Moon : Sun;
  const label = dark ? "Dark background: change to light" : "Light background: change to dark";
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      onClick={() => choose(dark ? "light" : "dark")}
      className={toolButton()}
    >
      <Icon className={toolIcon} aria-hidden />
    </button>
  );
}
