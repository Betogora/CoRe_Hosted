import { createContext, useCallback, useContext, useEffect, useRef, useState, type AnimationEvent, type HTMLAttributes, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CircleAlert, CircleCheck, Info, RotateCcw, TriangleAlert, type LucideIcon } from "lucide-react";
import { CloseButton } from "./actionUi.tsx";

export interface StatusMessageProps extends HTMLAttributes<HTMLDivElement> {
  tone: "info" | "success" | "warning" | "error";
  announce?: false | "polite" | "assertive";
  icon?: LucideIcon;
}

const defaultIcons: Record<StatusMessageProps["tone"], LucideIcon> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  error: CircleAlert,
};

export function StatusMessage({
  tone,
  announce = false,
  icon,
  className = "",
  children,
  ...props
}: StatusMessageProps) {
  const Icon = icon ?? defaultIcons[tone];
  const accessibility = announce === "assertive"
    ? { role: "alert" as const }
    : announce === "polite"
      ? { role: "status" as const, "aria-live": "polite" as const }
      : {};

  return (
    <div {...props} {...accessibility} className={`core-status-${tone} flex items-start gap-3 ${className}`}>
      <Icon className="mt-0.5 shrink-0" size={16} aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export type ToastTone = "success" | "info" | "error";

export interface ToastAction {
  label: string;
  onAction: () => void;
}

export interface ToastOptions {
  tone?: ToastTone;
  /** Offers `Rückgängig`; the toast closes before the undo runs. */
  undo?: () => void;
  action?: ToastAction;
}

export interface ToastProps extends Omit<HTMLAttributes<HTMLDivElement>, "role">, ToastOptions {
  onDismiss: () => void;
  dismissLabel?: string;
}

const toastIcons: Record<ToastTone, LucideIcon> = { success: CircleCheck, info: Info, error: CircleAlert };
/** Pointer travel before a press becomes a swipe, so the buttons inside stay clickable. */
const SWIPE_SLOP = 8;
/** Characters of a name in „…“ that still fit one toast line beside `Rückgängig`. */
const NAME_LIMIT = 36;

function shortenNames(message: string) {
  return message.replace(/„([^“]+)“/g, (quote, name: string) => {
    if (name.length <= NAME_LIMIT) return quote;
    const words = name.slice(0, NAME_LIMIT + 1).split(" ").slice(0, -1);
    // Initials, bullets and dashes at the cut read as part of the ellipsis („A.…“).
    while (words.length > 1 && words[words.length - 1].length < 3) words.pop();
    const kept = words.join(" ").replace(/[\s,.:;•–-]+$/, "");
    return `„${kept || name.slice(0, NAME_LIMIT)}…“`;
  });
}

export function Toast({
  onDismiss,
  dismissLabel = "Meldung schließen",
  tone = "success",
  undo,
  action,
  onAnimationEnd,
  className = "",
  children,
  ...props
}: ToastProps) {
  const Icon = toastIcons[tone];
  const swipe = useRef<{ pointerId: number; x: number; y: number; time: number; active: boolean } | null>(null);
  const [offset, setOffset] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  const hasAction = Boolean(undo || action);

  const handleAnimationEnd = (event: AnimationEvent<HTMLDivElement>) => {
    onAnimationEnd?.(event);
    if (event.currentTarget === event.target) onDismiss();
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || leaving) return;
    swipe.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, active: false };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = swipe.current;
    if (!current || current.pointerId !== event.pointerId) return;
    // A release outside the toast never reaches it before the capture starts; without a pressed button there is no swipe.
    if (!event.buttons) {
      swipe.current = null;
      return;
    }
    const dx = event.clientX - current.x;
    if (!current.active) {
      if (Math.abs(dx) < SWIPE_SLOP) return;
      if (Math.abs(event.clientY - current.y) > Math.abs(dx)) {
        swipe.current = null;
        return;
      }
      current.active = true;
      // Captured, the release clicks the toast itself and never the button the swipe started on.
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setOffset(dx);
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const current = swipe.current;
    swipe.current = null;
    if (!current?.active) return;
    const dx = event.clientX - current.x;
    const speed = Math.abs(dx) / Math.max(1, event.timeStamp - current.time);
    if (Math.abs(dx) < event.currentTarget.offsetWidth / 3 && speed < 0.6) {
      setOffset(null);
      return;
    }
    setOffset(Math.sign(dx) * event.currentTarget.offsetWidth * 1.1);
    setLeaving(true);
  };

  const handlePointerCancel = () => {
    swipe.current = null;
    setOffset(null);
  };

  const toast = (
    <div
      {...props}
      role={tone === "error" ? "alert" : "status"}
      aria-live={tone === "error" ? undefined : "polite"}
      data-toast-region="true"
      data-tone={tone}
      data-duration={tone === "error" ? "until-closed" : hasAction ? "long" : "short"}
      data-swiping={offset !== null && !leaving ? "true" : undefined}
      data-leaving={leaving ? "true" : undefined}
      style={offset === null ? undefined : { transform: `translateX(${offset}px)`, opacity: Math.max(0, 1 - Math.abs(offset) / 320) }}
      onAnimationEnd={handleAnimationEnd}
      onTransitionEnd={(event) => {
        if (leaving && event.currentTarget === event.target && event.propertyName === "transform") onDismiss();
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      // Below the navigation head (--shell-offset is 0 while it is hidden by scrolling) and flush with its edges, so its navigation stays reachable.
      className={`core-toast pointer-events-auto fixed right-2 top-[calc(var(--shell-offset,4.5rem)+0.5rem)] z-[95] flex !w-fit max-w-[calc(100vw-1rem)] items-start gap-2.5 rounded-panel py-1.5 pl-3.5 pr-1.5 shadow-raised max-sm:left-2 max-sm:!w-auto sm:max-w-[min(40rem,calc(100vw-4rem))] sm:items-center xl:right-[max(1rem,calc((100%-80rem)/2))] ${className}`}
    >
      <Icon className="shrink-0 max-sm:mt-[calc((var(--core-button-height)-1.125rem)/2)]" size={18} aria-hidden="true" />
      {/* On a phone the action takes its own line below the message, so the message never breaks inside a word. */}
      <div className="flex min-w-0 flex-1 items-start gap-3 max-sm:flex-wrap max-sm:gap-y-1 sm:items-center">
        <div className="min-w-0 flex-1 break-words py-[calc((var(--core-button-height)-var(--core-leading-body))/2)] core-body font-medium max-sm:basis-[calc(100%-3.5rem)]">{typeof children === "string" ? shortenNames(children) : children}</div>
        {action ? (
          <button type="button" className="core-toast-action core-control-label max-sm:order-last max-sm:mb-1" onClick={() => {
            onDismiss();
            action.onAction();
          }}>{action.label}</button>
        ) : null}
        {undo ? (
          <button type="button" className="core-toast-action core-control-label max-sm:order-last max-sm:mb-1" onClick={() => {
            onDismiss();
            undo();
          }}><RotateCcw size={16} aria-hidden="true" />Rückgängig</button>
        ) : null}
        <CloseButton label={dismissLabel} className="shrink-0" onClick={onDismiss} />
      </div>
    </div>
  );

  return typeof document === "undefined" ? toast : createPortal(toast, document.body);
}

type ToastSetter = (message: string, options?: ToastOptions) => void;
const ToastContext = createContext<ToastSetter>(() => {
  throw new Error("ToastProvider fehlt.");
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastOptions & { id: number; message: string } | null>(null);
  // Counted apart from the state: a toast shown right after the previous one closed still remounts and restarts its timer.
  const nextId = useRef(0);
  const show = useCallback((message: string, options?: ToastOptions) => {
    setToast(message ? { ...options, id: ++nextId.current, message } : null);
  }, []);
  const undo = toast?.undo, toastId = toast?.id;
  useEffect(() => {
    if (!undo) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "z" || event.repeat) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && (target.isContentEditable || ["TEXTAREA", "SELECT"].includes(target.tagName) || (target instanceof HTMLInputElement && target.type !== "checkbox"))) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      // Runs after every other listener of this key, so an undo of the screen itself takes precedence.
      window.setTimeout(() => {
        if (event.defaultPrevented) return;
        setToast((current) => current?.id === toastId ? null : current);
        undo();
      });
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [undo, toastId]);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast ? (
        <Toast
          key={toast.id}
          tone={toast.tone}
          undo={toast.undo}
          action={toast.action}
          onDismiss={() => setToast((current) => current?.id === toast.id ? null : current)}
        >
          {toast.message}
        </Toast>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
