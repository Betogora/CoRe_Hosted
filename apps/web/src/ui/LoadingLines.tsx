import React from "react";

/** Three shimmering lines of text in place of content that is on its way; `label` is only read out. */
export function LoadingLines({ label, "data-testid": testId }: { label: string; "data-testid"?: string }) {
  return (
    <div className="core-loading-lines" role="status" data-testid={testId}>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" /><span aria-hidden="true" /><span aria-hidden="true" />
    </div>
  );
}
