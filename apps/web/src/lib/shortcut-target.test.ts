import { describe, expect, it } from "vitest";
import { inputUsesKey, isTextInput } from "./shortcut-target";

describe("shortcut-target", () => {
  it("leaves the shortcuts on while a slider or a checkbox has the focus", () => {
    for (const type of ["range", "checkbox", "radio", "button", "color", "file"]) {
      expect(isTextInput(type)).toBe(false);
      for (const key of ["f", "z", "Delete", "Escape"]) expect(inputUsesKey(type, key)).toBe(false);
    }
  });

  it("leaves the keys a control uses itself to that control", () => {
    for (const key of ["ArrowLeft", "ArrowUp", "Home", "End", "PageDown"]) expect(inputUsesKey("range", key)).toBe(true);
    expect(inputUsesKey("range", " ")).toBe(false);
    expect(inputUsesKey("checkbox", " ")).toBe(true);
    expect(inputUsesKey("checkbox", "ArrowLeft")).toBe(false);
    expect(inputUsesKey("radio", "ArrowDown")).toBe(true);
  });

  it("gives every key to a field to type in, also of a type it does not know", () => {
    for (const type of ["text", "number", "search", "email", "date", "something-new"]) {
      expect(isTextInput(type)).toBe(true);
      for (const key of ["f", "z", "Delete", "ArrowLeft"]) expect(inputUsesKey(type, key)).toBe(true);
    }
  });
});
