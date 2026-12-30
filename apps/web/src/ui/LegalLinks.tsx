/** Pages of their own beside the app (`apps/web/legal/`); they also open without a sign-in. */
export const LEGAL_PAGES = [
  { href: "/impressum.html", label: "Impressum" },
  { href: "/datenschutz.html", label: "Datenschutz" },
] as const;

/** In a new tab, so that an unsaved draft or a study session stays open. */
export const LEGAL_LINK_PROPS = { target: "_blank", rel: "noopener" } as const;

export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <nav aria-label="Rechtliches" className={`flex flex-wrap justify-center gap-x-2 ${className}`.trim()}>
      {LEGAL_PAGES.map(({ href, label }) => (
        <a key={href} href={href} {...LEGAL_LINK_PROPS} className="inline-flex min-h-control items-center rounded-control px-2 core-caption text-core-muted underline-offset-4 hover:underline">{label}<span className="sr-only"> in neuem Tab</span></a>
      ))}
    </nav>
  );
}
