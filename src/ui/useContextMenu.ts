import React from "react";

/** Viewport position in CSS pixels where a menu opens. */
export interface MenuPoint {
  x: number;
  y: number;
}

const LONG_PRESS_MS = 500;
const MOVE_SLOP = 8;
const BROWSER_MENU = "input, textarea, select, [contenteditable='true'], img, video, audio, a[href]";

function keepsBrowserMenu(target: EventTarget) {
  return target instanceof Element && Boolean(target.closest(BROWSER_MENU));
}

/**
 * Handlers that open `onOpen` at the pointer on a right click or a long touch press; text, media and links keep the
 * browser menu. Null leaves the browser menu everywhere.
 */
export function useContextMenu(onOpen: ((point: MenuPoint) => void) | null) {
  const press = React.useRef<{ timer: number; point: MenuPoint } | null>(null);
  const opened = React.useRef(false);
  const cancel = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  React.useEffect(() => cancel, []);
  if (!onOpen) return {};
  return {
    onPointerDown(event: React.PointerEvent) {
      opened.current = false;
      cancel();
      if (event.pointerType !== "touch" || keepsBrowserMenu(event.target)) return;
      const point = { x: event.clientX, y: event.clientY };
      press.current = {
        point,
        timer: window.setTimeout(() => {
          press.current = null;
          opened.current = true;
          onOpen(point);
        }, LONG_PRESS_MS),
      };
    },
    onPointerMove(event: React.PointerEvent) {
      const start = press.current?.point;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > MOVE_SLOP) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu(event: React.MouseEvent) {
      if (!opened.current && keepsBrowserMenu(event.target)) return;
      event.preventDefault();
      // Android fires its own contextmenu during a long press; whichever comes first opens the menu once.
      if (opened.current) return;
      const point = press.current?.point ?? { x: event.clientX, y: event.clientY };
      cancel();
      opened.current = event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerType === "touch";
      onOpen(point);
    },
    // Lifting the finger after a long press would otherwise also click what it pressed.
    onClickCapture(event: React.MouseEvent) {
      if (!opened.current) return;
      opened.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
