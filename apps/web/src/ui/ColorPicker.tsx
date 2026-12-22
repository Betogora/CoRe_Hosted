import * as Popover from "@radix-ui/react-popover";
import React from "react";
import { Palette } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { clampNumber, hexToHsv, hsvToHex, normalizeColor, tintColor } from "#core/colorMath.ts";
import { IconButton } from "./actionUi.tsx";
import { CoreTooltip } from "./tooltipUi.tsx";

// Light and dark values of the chromatic brand tokens in apps/web/src/styles.css; themeContract.test.ts fails when they drift.
const CORE_PICKER_COLORS = ["#003049", "#2c7da0", "#4f93c4", "#78a1b6", "#f5893a", "#ef7d00"];

export const COLOR_PICKER_PRESETS: readonly string[] = [...CORE_PICKER_COLORS, ...CORE_PICKER_COLORS.map((color) => tintColor(color, 0.55))];

/** Basic colors of the text and drawing tools in editors, which keep a full rainbow. */
export const EDITOR_COLOR_PRESETS = [
  "#e5484d", "#f28c28", "#edb72a", "#3fa66b", "#0d8e90", "#3b7dd8", "#8b5cf6",
  "#f5a3a6", "#f9c48f", "#f6dd8e", "#9ed5b3", "#8acfd0", "#a4c2ee", "#c9b4fa",
] as const;

interface ColorWheelPosition { hue: number; intensity: number }

// Exact BengtsToolBox values without a CoRe geometry token: popover radius and the wheel's inner shadow.
const TOOLBOX_INNER_SHADOW = "inset 0 2px 4px 0 rgb(0 0 0 / 0.05)";
const TOOLBOX_POPOVER_RADIUS = "12px";

type ColorSwatchButtonProps = Omit<React.ComponentPropsWithRef<"button">, "color" | "children"> & { color: string };

/** Selection state comes from `aria-pressed` or, inside a radiogroup, `aria-checked`. */
export function ColorSwatchButton({ color, className = "", ...props }: ColorSwatchButtonProps) {
  return (
    <button type="button" {...props} className={`core-color-swatch ${className}`.trim()}>
      <span aria-hidden="true" className="core-color-swatch-dot" style={{ backgroundColor: color }} />
    </button>
  );
}

/**
 * Quick colors followed by a free color. `label` names the row and prefixes every swatch, e.g. `Stiftfarbe Rot`.
 * A quick color may be a token name; `color` then carries the CSS color it shows.
 */
export function ColorSwatchRow<T extends string>({ label, colors, value, onChange, className = "" }: {
  label: string;
  colors: ReadonlyArray<{ value: T; label: string; color?: string }>;
  value: string;
  onChange: (color: T | string) => void;
  className?: string;
}) {
  const [custom, setCustom] = React.useState(() => normalizeColor(value, EDITOR_COLOR_PRESETS[7]));
  return (
    <div role="group" aria-label={label} className={className}>
      {colors.map((color) => (
        <CoreTooltip key={color.value} label={color.label}>
          <ColorSwatchButton color={color.color ?? color.value} aria-label={`${label} ${color.label}`} aria-pressed={value === color.value} onClick={() => onChange(color.value)} />
        </CoreTooltip>
      ))}
      <ColorPicker variant="tool" icon={Palette} ariaLabel={`${label} frei wählen`} value={normalizeColor(value, custom)} presets={EDITOR_COLOR_PRESETS} onValueCommit={(color) => { setCustom(color); onChange(color); }} />
    </div>
  );
}

function colorFromWheelPosition({ hue, intensity }: ColorWheelPosition) {
  return hsvToHex({ hue, saturation: clampNumber(intensity, 0, 1), value: 1 });
}

function wheelPositionFromColor(color: string): ColorWheelPosition {
  const { hue, saturation } = hexToHsv(color);
  return { hue, intensity: saturation };
}

function wheelPositionFromPoint(x: number, y: number, size: number): ColorWheelPosition {
  const radius = Math.max(size / 2, 1);
  const deltaX = x - radius;
  const deltaY = y - radius;
  return {
    hue: ((Math.atan2(deltaX, -deltaY) * 180) / Math.PI + 360) % 360,
    intensity: clampNumber(Math.hypot(deltaX, deltaY) / radius, 0, 1),
  };
}

function getMarkerPosition({ hue, intensity }: ColorWheelPosition) {
  const radians = (hue * Math.PI) / 180;
  const radius = clampNumber(intensity, 0, 1) * 50;
  return {
    left: 50 + Math.sin(radians) * radius,
    top: 50 - Math.cos(radians) * radius,
  };
}

interface ColorPickerProps {
  value: string;
  ariaLabel: string;
  onValueCommit: (color: string) => void;
  /** `tool` keeps a text selection alive in its editor. A compact picker with `icon` shows the icon instead of the color, for surfaces painted in that color. */
  variant?: "compact" | "tool";
  icon?: LucideIcon;
  presets?: readonly string[];
  disabled?: boolean;
  className?: string;
  onOpenChange?: (open: boolean) => void;
}

export function ColorPicker({
  value,
  ariaLabel,
  onValueCommit,
  variant = "compact",
  icon: Icon,
  presets = COLOR_PICKER_PRESETS,
  disabled = false,
  className = "",
  onOpenChange,
}: ColorPickerProps) {
  const normalizedValue = normalizeColor(value, "#6f7e9e");
  const [isOpen, setIsOpen] = React.useState(false);
  const [previewColor, setPreviewColor] = React.useState(normalizedValue);
  const [position, setPosition] = React.useState(() => wheelPositionFromColor(normalizedValue));
  const wheelRef = React.useRef<HTMLDivElement>(null);
  const activePointerRef = React.useRef<number | null>(null);
  const pendingPositionRef = React.useRef<ColorWheelPosition | null>(null);
  const animationFrameRef = React.useRef<number | null>(null);
  const tool = variant === "tool";
  const swatchColumns = presets.length > 7 ? Math.ceil(presets.length / 2) : presets.length;

  function applyPosition(nextPosition: ColorWheelPosition) {
    const nextColor = colorFromWheelPosition(nextPosition);
    setPosition(nextPosition);
    setPreviewColor(nextColor);
    return nextColor;
  }

  function applyColor(nextColor: string) {
    setPosition(wheelPositionFromColor(nextColor));
    setPreviewColor(nextColor);
  }

  function flushPendingPosition() {
    animationFrameRef.current = null;
    const nextPosition = pendingPositionRef.current;
    pendingPositionRef.current = null;
    return nextPosition ? applyPosition(nextPosition) : null;
  }

  function schedulePosition(nextPosition: ColorWheelPosition) {
    pendingPositionRef.current = nextPosition;
    if (animationFrameRef.current === null) animationFrameRef.current = window.requestAnimationFrame(flushPendingPosition);
  }

  function updateFromPointer(event: React.PointerEvent<HTMLDivElement>) {
    const rect = wheelRef.current?.getBoundingClientRect();
    if (rect) schedulePosition(wheelPositionFromPoint(event.clientX - rect.left, event.clientY - rect.top, Math.min(rect.width, rect.height)));
  }

  // A tool applies its color to the current selection, so the same color counts again.
  function commitColor(nextColor: string) {
    if (tool || nextColor !== normalizedValue) onValueCommit(nextColor);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) applyColor(normalizedValue);
    setIsOpen(nextOpen);
    onOpenChange?.(nextOpen);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const nextPosition = { ...position };
    if (event.key === "ArrowLeft") nextPosition.hue -= 5;
    else if (event.key === "ArrowRight") nextPosition.hue += 5;
    else if (event.key === "ArrowUp") nextPosition.intensity += 0.05;
    else if (event.key === "ArrowDown") nextPosition.intensity -= 0.05;
    else return;

    event.preventDefault();
    commitColor(applyPosition({
      hue: (nextPosition.hue + 360) % 360,
      intensity: clampNumber(nextPosition.intensity, 0, 1),
    }));
  }

  React.useEffect(() => () => {
    if (animationFrameRef.current !== null) window.cancelAnimationFrame(animationFrameRef.current);
  }, []);

  const shownColor = isOpen ? previewColor : normalizedValue;
  // A tool popover stays in its toolbar's DOM, so focus in it still counts as being inside the editor.
  const Portal = tool ? React.Fragment : Popover.Portal;
  const markerPosition = getMarkerPosition(position);
  const trigger = tool ? (
    <Popover.Trigger asChild>
      <button
        type="button"
        aria-label={ariaLabel}
        disabled={disabled}
        className={`core-rich-text-tool relative ${className}`}
        onMouseDown={(event) => event.preventDefault()}
      >
        {Icon ? <Icon size={16} aria-hidden="true" /> : null}
        <span aria-hidden="true" className="absolute inset-x-2 bottom-1 h-1 rounded-round" style={{ backgroundColor: shownColor }} />
      </button>
    </Popover.Trigger>
  ) : Icon ? (
    <Popover.Trigger asChild>
      <IconButton label={ariaLabel} icon={Icon} variant="ghost" disabled={disabled} className={className} />
    </Popover.Trigger>
  ) : (
    <Popover.Trigger asChild>
      <ColorSwatchButton color={shownColor} aria-label={ariaLabel} disabled={disabled} className={`core-color-swatch-picker ${className}`} />
    </Popover.Trigger>
  );

  return (
    <Popover.Root open={isOpen} onOpenChange={handleOpenChange}>
      {tool ? <CoreTooltip label={ariaLabel}>{trigger}</CoreTooltip> : trigger}
      <Portal>
        <Popover.Content
          align={tool ? "start" : "end"}
          sideOffset={6}
          collisionPadding={12}
          aria-label={ariaLabel}
          data-testid="color-wheel-popover"
          className="core-overlay core-color-picker-popover z-[90] outline-none"
          style={{ borderRadius: TOOLBOX_POPOVER_RADIUS, "--core-color-swatch-columns": swatchColumns } as React.CSSProperties}
          // A text selection stays in its editor while a tool color is applied there.
          onFocusOutside={tool ? (event) => event.preventDefault() : undefined}
          // Escape closes only the picker, not a surrounding editor or dialog in the React tree.
          onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}
        >
          <div
            ref={wheelRef}
            role="slider"
            tabIndex={0}
            aria-label="Farbkreis: links und rechts ändern den Farbton, oben und unten die Intensität"
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(position.hue)}
            aria-valuetext={`${previewColor}, ${Math.round(position.intensity * 100)} %`}
            className="core-color-picker-wheel relative aspect-square touch-none rounded-round border border-core-border outline-none"
            style={{
              boxShadow: TOOLBOX_INNER_SHADOW,
              backgroundImage: "radial-gradient(circle, #fff 0%, rgb(255 255 255 / 0) 100%), conic-gradient(#f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)",
            }}
            onKeyDown={handleKeyDown}
            onPointerDown={(event) => {
              event.preventDefault();
              activePointerRef.current = event.pointerId;
              event.currentTarget.setPointerCapture(event.pointerId);
              updateFromPointer(event);
            }}
            onPointerMove={(event) => {
              if (activePointerRef.current === event.pointerId) updateFromPointer(event);
            }}
            onPointerUp={(event) => {
              if (activePointerRef.current !== event.pointerId) return;
              updateFromPointer(event);
              if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
              activePointerRef.current = null;
              if (animationFrameRef.current !== null) window.cancelAnimationFrame(animationFrameRef.current);
              const nextColor = flushPendingPosition();
              if (nextColor) commitColor(nextColor);
            }}
            onPointerCancel={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
              activePointerRef.current = null;
              pendingPositionRef.current = null;
              if (animationFrameRef.current !== null) {
                window.cancelAnimationFrame(animationFrameRef.current);
                animationFrameRef.current = null;
              }
            }}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-round border-strong"
              style={{
                backgroundColor: previewColor,
                borderColor: "#fff",
                boxShadow: "0 0 0 1px rgb(6 52 79 / 0.75)",
                left: `${markerPosition.left}%`,
                top: `${markerPosition.top}%`,
              }}
            />
          </div>
          <div className="core-color-swatch-section">
            <div role="radiogroup" aria-label="Farbvorschläge" className="core-color-swatch-grid">
              {presets.map((preset) => {
                const presetColor = normalizeColor(preset, normalizedValue);
                return (
                  <ColorSwatchButton
                    key={presetColor}
                    color={presetColor}
                    role="radio"
                    aria-checked={presetColor === previewColor}
                    aria-label={`Farbe ${presetColor.toUpperCase()}`}
                    onMouseDown={tool ? (event) => event.preventDefault() : undefined}
                    onClick={() => {
                      applyColor(presetColor);
                      commitColor(presetColor);
                    }}
                  />
                );
              })}
            </div>
          </div>
        </Popover.Content>
      </Portal>
    </Popover.Root>
  );
}
