import React from "react";
import { ActionDialog } from "./coreUi.tsx";

export interface ShortcutGroup {
  title: string;
  /** Keys as printed on the keyboard, and what they do. */
  shortcuts: ReadonlyArray<readonly [keys: string, action: string]>;
}

/** The command key as the keyboard prints it. */
export const MOD_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Strg";

export function ShortcutsDialog({ open, groups, onClose, restoreFocus }: {
  open: boolean;
  groups: readonly ShortcutGroup[];
  onClose: () => void;
  restoreFocus?: () => void;
}) {
  return (
    <ActionDialog
      open={open}
      title="Tastenkürzel"
      cancelLabel="Schließen"
      onCancel={onClose}
      restoreFocus={restoreFocus}
      description={(
        <div className="grid gap-4" data-testid="shortcuts-overview">
          {groups.map(({ title, shortcuts }) => (
            <section key={title} className="grid gap-2">
              <h3 className="core-heading-3">{title}</h3>
              <dl className="grid grid-cols-[9rem_minmax(0,1fr)] gap-x-4 gap-y-1">
                {shortcuts.map(([keys, action]) => (
                  <React.Fragment key={keys}>
                    <dt className="core-body font-semibold">{keys}</dt>
                    <dd className="core-body text-core-muted">{action}</dd>
                  </React.Fragment>
                ))}
              </dl>
            </section>
          ))}
        </div>
      )}
    />
  );
}
