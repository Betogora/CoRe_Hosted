const NAVIGATION_KEYS = new Set(["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);
const ACTION_KEYS = new Set(["Enter", " ", "Escape"]);

/**
 * Browsers draw `:focus-visible` when the app itself moves the focus after Enter, Space or Escape. Such a move sets
 * `data-focus-ring="off"` on the root element; navigation keys remove it before their own focus move. The listeners sit
 * on `window`, because the feedback mode stops every key there in the capture phase, before `document` would see it.
 */
export function installFocusRing(target: Pick<Window, "addEventListener"> = window, root: HTMLElement = document.documentElement) {
  let lastKey: string | null = null;
  target.addEventListener("keydown", (event) => {
    lastKey = event.key;
    if (NAVIGATION_KEYS.has(event.key)) root.removeAttribute("data-focus-ring");
  }, true);
  target.addEventListener("pointerdown", () => { lastKey = null; }, true);
  target.addEventListener("focusin", () => {
    if (lastKey !== null && ACTION_KEYS.has(lastKey)) root.setAttribute("data-focus-ring", "off");
  }, true);
}
