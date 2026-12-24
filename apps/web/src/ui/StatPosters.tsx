import type { CSSProperties } from "react";
import type { LucideIcon } from "lucide-react";

export interface StatPosterItem {
  label: string;
  value: string;
  unit?: string;
}

// Estimated width in em at the number's font size, so CSS can shrink long values to their tile: digit or letter 0.58, separator 0.3, unit at about half size.
function posterValueWidth(value: string, unit: string) {
  let width = 0;
  for (const char of value) width += /[\d\p{L}]/u.test(char) ? 0.58 : 0.3;
  if (unit) width += 0.16 + unit.length * 0.34;
  return Math.max(width, 0.6).toFixed(2);
}

export function StatPosters({ items, icon: Icon, iconActive, className = "", ...props }: { items: readonly StatPosterItem[]; icon: LucideIcon; iconActive?: boolean; className?: string; "data-testid"?: string }) {
  const leadDigits = items[0].value.replace(/\D/g, "").length;
  const style = { "--poster-lead": `minmax(0, ${Math.min(2.9, 1.5 + 0.2 * leadDigits)}fr)`, "--poster-soft-count": items.length - 2 } as CSSProperties;
  return (
    <div className={`core-stat-posters ${className}`.trim()} {...props}>
      <dl style={style}>
        {items.map(({ label, value, unit = "" }, index) => {
          const tone = index === 0 ? "lead" : index === items.length - 1 ? "accent" : "soft";
          return (
            <div key={label} className="core-stat-poster" data-tone={tone}>
              <dt className="core-stat-poster-label">{label}</dt>
              <dd style={{ "--poster-value-width": posterValueWidth(value, unit) } as CSSProperties}><b>{value}</b>{unit ? <small>{" "}{unit}</small> : null}</dd>
              {tone === "accent" ? <Icon className="core-stat-poster-icon" fill={iconActive ? "currentColor" : "none"} data-off={iconActive === false ? "" : undefined} aria-hidden="true" /> : null}
            </div>
          );
        })}
      </dl>
    </div>
  );
}
