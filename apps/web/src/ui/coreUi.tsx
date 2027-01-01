import React, { type HTMLAttributes, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { Check, Circle, Minus, Plus, Star, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { CoreMode } from "#core/coreTypes.ts";
import { ActionButton, CrossLinkButton } from "./actionUi.tsx";
import { CoreSwitch } from "./formControls.tsx";
import { CoreTooltip } from "./tooltipUi.tsx";
import { useShellBack } from "./shellBack.ts";
import { useBrowserLayoutEffect } from "./useBrowserLayoutEffect.ts";
import { useModalDialog } from "./useModalDialog.ts";

export { SoftPanel } from "./SoftPanel.tsx";

interface ActionDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel: string;
  onConfirm?: () => void;
  onCancel: () => void;
  actionIcons?: { cancel?: LucideIcon; confirm?: LucideIcon };
  discardLabel?: string;
  onDiscard?: () => void;
  confirmLoading?: boolean;
  restoreFocus?: (reason: "cancel" | "discard" | "confirm") => void;
  destructive?: boolean;
}

export function ActionDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  actionIcons,
  discardLabel,
  onDiscard,
  confirmLoading = false,
  restoreFocus,
  destructive = false,
}: ActionDialogProps) {
  const closeReasonRef = React.useRef<"cancel" | "discard" | "confirm" | null>(null);
  const titleId = React.useId();
  const descriptionId = React.useId();

  function cancelDialog() {
    closeReasonRef.current = "cancel";
    onCancel();
  }

  function confirmDialog() {
    if (!onConfirm) return;
    closeReasonRef.current = "confirm";
    onConfirm();
  }

  function discardDialog() {
    closeReasonRef.current = "discard";
    onDiscard?.();
  }

  const { dialogRef, initialFocusRef: cancelRef } = useModalDialog({
    open,
    onClose: cancelDialog,
    returnFocus: (target) => {
      const reason = closeReasonRef.current;
      closeReasonRef.current = null;
      if (reason && restoreFocus) restoreFocus(reason);
      else target?.focus();
    },
  });

  if (!open) return null;

  const compact = description == null;
  const dialog = (
    <div
      className={`fixed inset-0 z-[80] grid place-items-center core-backdrop ${compact ? "p-2 sm:p-4" : "p-4"}`}
      role="presentation"
      data-testid="action-dialog-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) cancelDialog();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description == null ? undefined : descriptionId}
        className={`w-full max-w-lg rounded-overlay bg-core-raised shadow-raised ${compact ? "flex flex-wrap items-center gap-3 p-3 sm:gap-4 sm:p-6" : "p-6"}`}
      >
        <h2 id={titleId} className={`core-heading-2 text-core-text ${compact ? "min-w-0 flex-1 whitespace-nowrap core-dialog-title-compact" : ""}`}>{title}</h2>
        {description == null ? null : <div id={descriptionId} className="core-body mt-2 text-core-secondary">{description}</div>}
        <div className={`${compact ? "shrink-0 gap-2" : "mt-6 gap-2"} flex flex-wrap justify-end`}>
          <ActionButton ref={cancelRef} type="button" variant="secondary" icon={actionIcons?.cancel} disabled={confirmLoading} onClick={cancelDialog}>
            {cancelLabel}
          </ActionButton>
          {discardLabel && onDiscard ? (
            <ActionButton type="button" variant="destructive" disabled={confirmLoading} onClick={discardDialog}>
              {discardLabel}
            </ActionButton>
          ) : null}
          {confirmLabel && onConfirm ? (
            <ActionButton
              type="button"
              variant={destructive ? "destructive" : compact ? "secondary" : "primary"}
              icon={actionIcons?.confirm}
              loading={confirmLoading}
              disabled={confirmLoading}
              onClick={confirmDialog}
            >
              {confirmLabel}
            </ActionButton>
          ) : null}
        </div>
      </div>
    </div>
  );

  return typeof document === "undefined" ? dialog : createPortal(dialog, document.body);
}

type CoreTagTone = "neutral" | "info" | "warning" | "success" | "outline";

export function CoreTag({ tone, dot, className = "", children, ...props }: { tone: CoreTagTone; dot?: string } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span {...props} className={`core-tag core-tag-${tone} ${className}`.trim()}>
      {dot ? <span aria-hidden="true" className="core-tag-dot" style={{ background: dot }} /> : null}
      {children}
    </span>
  );
}

type StatTileProps = Omit<HTMLAttributes<HTMLDListElement>, "children"> & {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
};

export function StatTile({ label, value, hint, className = "", ...props }: StatTileProps) {
  return (
    <dl {...props} className={`flex min-w-0 flex-col ${className}`.trim()}>
      <dt className="core-status-label text-core-muted">{label}</dt>
      <dd className="core-metric mt-0.5 text-core-text">{value}</dd>
      {hint ? <dd className="core-body mt-1 text-core-muted">{hint}</dd> : null}
    </dl>
  );
}

type PageHeaderProps = { action?: ReactNode; tag?: ReactNode } & (
  | { title: ReactNode; back?: undefined }
  | { title: string; back: { label: string; onSelect: () => void } }
);

/** `tag` stays outside the heading's accessible name. */
export function PageHeader({ title, action, tag, back }: PageHeaderProps) {
  const inShell = useShellBack(back && typeof title === "string" ? { title, ...back } : undefined);
  const heading = (
    <h2 className={`${inShell ? "sr-only" : "core-heading-1 core-page-title text-core-text"} outline-none`} data-screen-heading tabIndex={-1}>
      {title}
    </h2>
  );
  return (
    <header className={action ? "core-page-header-with-action flex min-w-0 items-end justify-between gap-3" : "min-w-0"}>
      <div className="min-w-0 space-y-1">
        {back && !inShell ? <div className="core-page-header-back"><CrossLinkButton direction="back" onSelect={back.onSelect}>{back.label}</CrossLinkButton></div> : null}
        {tag ? <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">{heading}{tag}</div> : heading}
      </div>
      {action ? <div className="core-page-header-action min-w-0 shrink-0">{action}</div> : null}
    </header>
  );
}

/** Heading of a finished step. It takes the focus when the step before it disappears. */
export function DoneHeading({ level, ref, children }: { level: 1 | 2; ref: Ref<HTMLHeadingElement>; children: ReactNode }) {
  const Heading = `h${level}` as const;
  return (
    <Heading ref={ref} tabIndex={-1} className="flex items-center justify-center gap-2.5 core-heading-2 text-core-text outline-none">
      <Check size={28} className="shrink-0 text-core-success" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </Heading>
  );
}

export function EmptyState({ icon: Icon, title, body, action }: { icon: LucideIcon; title: ReactNode; body?: ReactNode; action?: ReactNode }) {
  return (
    <section className="grid min-w-0 justify-items-center gap-4 px-4 py-10 text-center">
      <Icon size={28} className="text-core-secondary" aria-hidden="true" />
      <div className="grid gap-1">
        <h3 className="core-heading-3 text-core-text [text-wrap:balance]">{title}</h3>
        {body ? <p className="core-body max-w-prose text-core-secondary [text-wrap:balance]">{body}</p> : null}
      </div>
      {action}
    </section>
  );
}

export interface CoreSegmentedControlOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  disabled?: boolean;
}

export interface CoreSegmentedControlProps<T extends string> {
  ariaLabel: string;
  options: ReadonlyArray<CoreSegmentedControlOption<T>>;
  value: T;
  onValueChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
  labels?: "visible" | "active" | "hidden";
}

export function useSlidingSelection<T extends HTMLElement>(value: string, options: ReadonlyArray<unknown>) {
  const containerRef = React.useRef<T>(null);
  const [indicator, setIndicator] = React.useState<{ x: number; y: number; width: number; height: number } | null>(null);
  useBrowserLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const synchronize = () => {
      const selected = container.querySelector<HTMLButtonElement>('[aria-pressed="true"], [aria-current="page"], [aria-selected="true"]');
      const next = selected ? { x: selected.offsetLeft, y: selected.offsetTop, width: selected.offsetWidth, height: selected.offsetHeight } : null;
      setIndicator(current => current?.x === next?.x && current?.y === next?.y && current?.width === next?.width && current?.height === next?.height ? current : next);
    };
    synchronize();
    const observer = new ResizeObserver(synchronize);
    observer.observe(container);
    for (const button of container.querySelectorAll("button")) observer.observe(button);
    return () => observer.disconnect();
  }, [value, options]);
  return { containerRef, indicator };
}

export function CoreSegmentedControl<T extends string>({
  ariaLabel,
  options,
  value,
  onValueChange,
  disabled = false,
  className = "",
  labels = "visible",
}: CoreSegmentedControlProps<T>) {
  const { containerRef, indicator } = useSlidingSelection<HTMLDivElement>(value, options);
  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={ariaLabel}
      data-sliding={indicator ? "true" : undefined}
      className={`core-segmented-control ${labels === "active" ? "core-sliding-tabs" : labels === "hidden" ? "core-icon-segmented-control" : ""} core-control-label ${className}`}
    >
      {indicator ? <span aria-hidden="true" className="core-segmented-control-indicator" style={{ transform: `translate(${indicator.x}px, ${indicator.y}px)`, width: indicator.width, height: indicator.height }} /> : null}
      {options.map((option) => {
        const button = (
          <button
            type="button"
            aria-pressed={value === option.value}
            aria-label={labels === "visible" ? undefined : option.label}
            disabled={disabled || option.disabled}
            onClick={() => onValueChange(option.value)}
            className="core-segmented-control-option"
          >
            {option.icon ? <option.icon size={18} aria-hidden="true" /> : null}
            {labels === "active" ? <span className={value === option.value ? "truncate" : "sr-only"}>{option.label}</span> : labels === "visible" ? option.label : null}
          </button>
        );
        return <React.Fragment key={option.value}>{labels === "hidden" ? <CoreTooltip label={option.label}>{button}</CoreTooltip> : button}</React.Fragment>;
      })}
    </div>
  );
}

export function CoreSlidingTabs<T extends string>(props: Omit<CoreSegmentedControlProps<T>, "labels" | "options"> & {
  options: ReadonlyArray<CoreSegmentedControlOption<T> & { icon: LucideIcon }>;
}) {
  return <CoreSegmentedControl {...props} labels="active" />;
}

export function CoreIconSegmentedControl<T extends string>(props: Omit<CoreSegmentedControlProps<T>, "labels" | "options" | "size"> & {
  options: ReadonlyArray<CoreSegmentedControlOption<T> & { icon: LucideIcon }>;
}) {
  return <CoreSegmentedControl {...props} labels="hidden" />;
}

export type CoreTriState = "in" | "" | "out";

export function CoreTriStateControl({ label, description, value, onValueChange }: {
  label: string;
  /** Plural phrase, e.g. `überfällige Karten`. */
  description: string;
  value: CoreTriState;
  onValueChange: (value: CoreTriState) => void;
}) {
  const options: ReadonlyArray<{ value: CoreTriState; label: string; icon: LucideIcon; iconSize?: number }> = [
    { value: "in", label: `${label}: nur ${description} zeigen`, icon: Plus },
    { value: "", label: `${label}: nicht filtern`, icon: Circle, iconSize: 11 },
    { value: "out", label: `${label}: ${description} ausblenden`, icon: Minus },
  ];
  return (
    <div role="radiogroup" aria-label={label} className="core-segmented-control core-tri-state-control" data-tri-value={value || "any"} style={{ "--core-tri-index": options.findIndex((option) => option.value === value) } as React.CSSProperties}>
      <span aria-hidden="true" className="core-tri-state-indicator" />
      {options.map((option) => (
        <CoreTooltip key={option.label} label={option.label}>
          <button type="button" role="radio" aria-checked={value === option.value} aria-label={option.label} className="core-tri-state-option" onClick={() => onValueChange(option.value)}>
            <option.icon size={option.iconSize ?? 16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
          </button>
        </CoreTooltip>
      ))}
    </div>
  );
}

const VERDICT_OPTIONS: ReadonlyArray<{ value: boolean; label: string; icon: LucideIcon }> = [
  { value: true, label: "Richtig", icon: Check },
  { value: false, label: "Falsch", icon: X },
];

export function CoreVerdictControl({ label, describedBy, value, onValueChange, disabled = false }: {
  label: string;
  /** ID of the statement that is judged. */
  describedBy?: string;
  value: boolean | null;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const index = VERDICT_OPTIONS.findIndex((option) => option.value === value);

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const next = radios.findIndex((radio) => radio !== event.target);
    event.preventDefault();
    // The card preview turns its cards with the same keys.
    event.stopPropagation();
    radios[next].focus();
    onValueChange(VERDICT_OPTIONS[next].value);
  }

  return (
    <div role="radiogroup" aria-label={label} aria-describedby={describedBy} className="core-segmented-control core-verdict-control" data-decided={value !== null} style={{ "--core-verdict-index": Math.max(index, 0) } as React.CSSProperties} onKeyDown={handleKeyDown}>
      <span aria-hidden="true" className="core-verdict-indicator" />
      {VERDICT_OPTIONS.map((option, position) => (
        <button key={option.label} type="button" role="radio" aria-checked={value === option.value} tabIndex={position === Math.max(index, 0) ? 0 : -1} disabled={disabled} className="core-verdict-option" onClick={() => onValueChange(option.value)}>
          <option.icon size={18} aria-hidden="true" />{option.label}
        </button>
      ))}
    </div>
  );
}

export function CoreModeControl({ value, onChange }: { value: CoreMode; onChange: (value: CoreMode) => void }) {
  return <CoreSwitch aria-label="CoRe" checked={value === "on"} onCheckedChange={(on) => onChange(on ? "on" : "off")} />;
}

export function CardMarkButton({ marked, onMarkedChange, disabled = false }: {
  marked: boolean;
  onMarkedChange: (marked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={marked}
      aria-label={marked ? "Markierung entfernen" : "Karte markieren"}
      disabled={disabled}
      onClick={() => onMarkedChange(!marked)}
      className="grid size-control shrink-0 place-items-center rounded-control text-core-warning transition hover:bg-core-subtle disabled:cursor-not-allowed disabled:opacity-60"
    >
      <Star size={22} fill={marked ? "currentColor" : "none"} aria-hidden="true" />
    </button>
  );
}
