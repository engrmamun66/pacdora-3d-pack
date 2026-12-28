/**
 * Which keys the control that has the focus keeps for itself. Page shortcuts (camera views, undo, delete, arrows...) ask this
 * first, so they go on working while a slider or a checkbox has the focus, and never disturb someone who is typing.
 */

/** Inputs without text to type in, and the keys each of them uses itself. Every other input type is a text field. */
const OWN_KEYS: Readonly<Record<string, readonly string[]>> = {
  range: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"],
  radio: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "],
  checkbox: [" "],
  button: [" ", "Enter"],
  submit: [" ", "Enter"],
  reset: [" ", "Enter"],
  image: [" ", "Enter"],
  color: [" ", "Enter"],
  file: [" ", "Enter"],
};

/** Whether an input of this type is a field to type in. */
export const isTextInput = (type: string): boolean => !(type in OWN_KEYS);

/** Whether an input of this type uses this key itself (a text field uses every key). */
export const inputUsesKey = (type: string, key: string): boolean => OWN_KEYS[type]?.includes(key) ?? true;

const FIELDS = "input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='textbox'], [role='combobox'], [role='searchbox'], [role='spinbutton']";

const fieldOf = (t: EventTarget | null): Element | null => (t instanceof HTMLElement ? (t.isContentEditable ? t : t.closest(FIELDS)) : null);

/** The person is typing (a text field, a list to choose from, an editable text): keep every shortcut away. */
export function isTyping(target: EventTarget | null): boolean {
  const field = fieldOf(target);
  return field instanceof HTMLInputElement ? isTextInput(field.type) : field !== null;
}

/** The focused control uses this key itself: typing, or an arrow key on a slider, or Space on a checkbox. */
export function controlUsesKey(e: { readonly target: EventTarget | null; readonly key: string }): boolean {
  const field = fieldOf(e.target);
  return field instanceof HTMLInputElement ? inputUsesKey(field.type, e.key) : field !== null;
}
