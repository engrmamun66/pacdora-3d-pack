"use client";

import { Focus } from "lucide-react";
import { setAutoFocus, useAutoFocus } from "./auto-focus";
import { toolButton, toolIcon } from "./tool-look";

/** The auto focus of the 3D views as an icon: a checkbox that is not drawn itself, the icon is dark while it is checked. */
export function AutoFocusToggle() {
  const on = useAutoFocus();
  return (
    <label
      data-tip={on ? "Auto focus is on: the camera keeps the whole box in the middle while it folds" : "Auto focus is off: the camera stays where it is while the box folds"}
      className={`relative cursor-pointer ${toolButton(on)}`}
    >
      <input type="checkbox" aria-label="Auto focus" className="sr-only" checked={on} onChange={(e) => setAutoFocus(e.target.checked)} />
      <Focus className={toolIcon} aria-hidden />
    </label>
  );
}

/** The same in the top right corner of a 3D view that has no rotation sliders there. The parent must be `relative`. */
export function AutoFocusCorner() {
  return (
    <div className="absolute top-(--tool-gap) right-(--tool-gap) z-10">
      <AutoFocusToggle />
    </div>
  );
}
