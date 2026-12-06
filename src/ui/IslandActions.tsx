import React from "react";
import { CoreIconSegmentedControl } from "./coreUi.tsx";
import type { ShellAction } from "./shellActions.ts";
import { CoreTooltip } from "./tooltipUi.tsx";

function IslandAction({ action }: { action: ShellAction }) {
  const name = action.count ? `${action.label}, ${action.count.label}` : action.label;
  const state = { "data-shell-action": action.id, "aria-label": name, "aria-pressed": action.pressed, "aria-controls": action.controls, "aria-expanded": action.expanded, disabled: action.disabled, onClick: action.onSelect };
  const count = action.count ? <span className="core-island-count core-caption" aria-hidden="true">{action.count.value}</span> : null;
  if (action.lead) {
    return (
      // A plain main action is the primary button; one with a state stays neutral and shows the state.
      <button type="button" className="core-island-lead core-floating-pill core-body" data-filled={action.pressed === undefined || undefined} {...state}>
        <action.icon size={16} aria-hidden="true" />
        <span className="core-island-lead-label">{action.label}</span>
        {count}
      </button>
    );
  }
  return (
    <CoreTooltip label={action.label} side="bottom">
      <button type="button" className="core-action-ghost core-island-button" {...state}>
        <action.icon size={16} aria-hidden="true" />
        {count}
      </button>
    </CoreTooltip>
  );
}

// The focused page action, so its replacement in the other part of the island can take the focus over.
let focusedAction: string | null = null;

/** Slides between its content's width and none; on the way out the last content fades with its space instead of vanishing at once. */
function IslandSlide<Content>({ content, instant, className, children }: { content: Content | null; instant: boolean; className: string; children: (content: Content) => React.ReactNode }) {
  const [shown, setShown] = React.useState(content);
  if (content !== null && content !== shown) setShown(content);
  const rowRef = React.useRef<HTMLDivElement>(null);
  // The row's own width, so the island can slide to it; unset until measured.
  const [width, setWidth] = React.useState<number>();
  React.useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return undefined;
    const measure = () => setWidth(row.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);
  const open = content !== null;
  React.useLayoutEffect(() => {
    // An action that moves between the island's parts is a new element; the keyboard focus follows it. The old one
    // fades out inert and may still hold the focus (the browser drops it only at the next frame).
    const focused = document.activeElement;
    if (open && focusedAction && (focused === document.body || focused?.closest("[inert]"))) {
      rowRef.current?.querySelector<HTMLElement>(`[data-shell-action="${focusedAction}"]`)?.focus();
    }
  }, [open, content]);
  return (
    <div className={`core-island-slide ${className}`} style={{ width: open ? width : 0 }} data-open={open || undefined} data-instant={instant || undefined} inert={!open}>
      <div
        ref={rowRef}
        className="core-island-slide-row"
        onFocus={(event) => { focusedAction = (event.target as HTMLElement).dataset.shellAction ?? null; }}
        onBlur={() => { focusedAction = null; }}
      >{shown === null ? null : children(shown)}</div>
    </div>
  );
}

function IslandChoice({ actions }: { actions: readonly ShellAction[] }) {
  return (
    <CoreIconSegmentedControl
      ariaLabel={actions[0].group ?? ""}
      className="core-island-choice"
      options={actions.map((action) => ({ value: action.id, label: action.label, icon: action.icon }))}
      value={actions.find((action) => action.pressed)?.id ?? actions[0].id}
      onValueChange={(id) => actions.find((action) => action.id === id)?.onSelect()}
    />
  );
}

/** The page's main action, or its choice of views, beside the island. */
export function IslandLead({ actions, instant }: { actions: readonly ShellAction[]; instant: boolean }) {
  const leads = React.useMemo(() => {
    const lead = actions.filter((action) => action.lead);
    return lead.length ? lead : null;
  }, [actions]);
  return <IslandSlide content={leads} instant={instant} className="core-island-lead-slot">{(shown) => shown[0].group ? <IslandChoice actions={shown} /> : <IslandAction action={shown[0]} />}</IslandSlide>;
}

/** The page's other actions inside the island, before sync and menu. */
export function IslandOthers({ actions, instant }: { actions: readonly ShellAction[]; instant: boolean }) {
  const others = React.useMemo(() => {
    const rest = actions.filter((action) => !action.lead);
    return rest.length ? rest : null;
  }, [actions]);
  return (
    <IslandSlide content={others} instant={instant} className="core-island-actions">
      {(shown) => <>
        {shown.map((action) => <IslandAction key={action.id} action={action} />)}
        <span className="core-island-divider" aria-hidden="true" />
      </>}
    </IslandSlide>
  );
}
