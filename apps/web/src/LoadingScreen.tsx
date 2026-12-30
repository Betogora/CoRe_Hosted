import React from "react";
import { ActionButton } from "./ui/actionUi.tsx";
import { CoreWordmark } from "./ui/CoreWordmark.tsx";
import { LoadingLines } from "./ui/LoadingLines.tsx";

export function LoadingScreen({ message = "CoRe wird geladen.", onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <main className="core-centered-viewport grid min-h-dvh min-w-0 place-items-center bg-core-surface px-6 py-10 text-core-text">
      <div className="grid w-full max-w-[30rem] justify-items-center gap-8 text-center">
        {onRetry ? null : <LoadingLines label={message} />}
        <h1 className="core-heading-1"><CoreWordmark /></h1>
        {onRetry ? (
          <div className="grid justify-items-center gap-4">
            <p className="core-body text-core-secondary" role="status">{message}</p>
            <ActionButton variant="primary" onClick={onRetry}>Erneut versuchen</ActionButton>
          </div>
        ) : null}
      </div>
    </main>
  );
}
