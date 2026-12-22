/**
 * Ref in place of `autoFocus`: `preact/compat` only sets the attribute, which browsers ignore on elements inserted
 * after the page loaded. Stable, so it runs on mount only.
 */
export function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}
