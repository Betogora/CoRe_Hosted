import React from "react";
import { Database } from "lucide-react";
import { ActionButton } from "./ui/actionUi.tsx";
import { CoreWordmark } from "./ui/CoreWordmark.tsx";
import { SoftPanel } from "./ui/SoftPanel.tsx";

export function LoadingScreen({ message = "CoRe wird geladen.", onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <main className="core-centered-viewport grid min-h-dvh min-w-0 place-items-center bg-core-surface px-6 py-10 text-core-text">
      <SoftPanel className="w-full max-w-md p-6">
        <div className="flex items-center gap-3">
          <Database size={22} className="shrink-0 text-core-action" aria-hidden="true" />
          <div>
            <h1 className="core-heading-2"><CoreWordmark /></h1>
            <p className="mt-1 core-body text-core-muted" role="status" aria-live="polite">
              {message}
            </p>
            {onRetry ? <ActionButton variant="primary" className="mt-4" onClick={onRetry}>Erneut versuchen</ActionButton> : null}
          </div>
        </div>
      </SoftPanel>
    </main>
  );
}
