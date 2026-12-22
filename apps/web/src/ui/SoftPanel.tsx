import React, { type HTMLAttributes, type ReactNode } from "react";

interface SoftPanelProps extends HTMLAttributes<HTMLElement> {
  children?: ReactNode;
  ref?: React.Ref<HTMLElement>;
}

export function SoftPanel({ children, className = "", ...props }: SoftPanelProps) {
  return (
    <section {...props} className={`core-surface-raised min-w-0 rounded-panel ${className}`}>
      {children}
    </section>
  );
}
