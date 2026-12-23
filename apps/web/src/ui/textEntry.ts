/** Whether an element keeps the keys for entering text; a checkbox does not. */
export function isTextEntry(target: EventTarget | null) {
  return target instanceof HTMLElement
    && (target.isContentEditable || ["TEXTAREA", "SELECT"].includes(target.tagName) || (target instanceof HTMLInputElement && target.type !== "checkbox"));
}
