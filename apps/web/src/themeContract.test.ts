import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { tintColor } from "#core/colorMath.ts";
import { COLOR_PICKER_PRESETS } from "./ui/ColorPicker.tsx";

const styles = readFileSync("apps/web/src/styles.css", "utf8").replace(/\r\n/g, "\n");
const lightTokens = styles.match(/:root\s*\{([\s\S]*?)\n\}/)![1];
const darkTokens = styles.match(/\[data-core-theme="dark"\]\s*\{([\s\S]*?)\n\}/)![1];

function tokenColor(name: string, tokens: string): string {
  const declaration = new RegExp(`--core-${name}:\\s*([^;]+);`);
  const value = (tokens.match(declaration) ?? lightTokens.match(declaration))?.[1];
  assert.ok(value, `missing color ${name}`);
  const reference = value.match(/^var\(--core-([\w-]+)\)$/);
  if (reference) return tokenColor(reference[1], tokens);
  assert.match(value, /^#[0-9a-f]{6}$/i);
  return value.slice(1);
}

function relativeLuminance(hex: string) {
  const channels = hex.match(/[0-9a-f]{2}/gi)?.map((value) => Number.parseInt(value, 16) / 255) ?? [];
  return channels.reduce((sum, value, index) => {
    const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][index];
  }, 0);
}

function contrastRatio(first: string, second: string) {
  const [lighter, darker] = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

function productionFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return productionFiles(path);
    return entry.name.endsWith(".tsx") && !entry.name.includes(".test.") ? [path] : [];
  });
}

test("dark theme overrides every semantic role and both themes declare their color scheme", () => {
  for (const role of ["canvas", "surface", "surface-raised", "surface-muted", "group-depth-0", "group-depth-1", "group-depth-2", "group-depth-3", "group-depth-4", "group-depth-5", "text", "text-secondary", "text-muted", "border", "border-interactive", "focus", "action-primary", "action-primary-hover", "action-primary-active", "info", "success", "warning", "danger", "danger-hover", "info-surface", "success-surface", "warning-surface", "danger-surface"]) {
    assert.match(darkTokens, new RegExp(`--core-${role}:`), `missing dark role ${role}`);
  }
  assert.match(lightTokens, /color-scheme:\s*light/);
  assert.match(darkTokens, /color-scheme:\s*dark/);
});

test("six group depths darken in light mode, lighten in dark mode and color their deck rows", () => {
  for (const [tokens, direction] of [[lightTokens, -1], [darkTokens, 1]] as const) {
    const channels = Array.from({ length: 6 }, (_, depth) => tokenColor(`group-depth-${depth}`, tokens).match(/../g)!.map((channel) => Number.parseInt(channel, 16)));
    for (let depth = 1; depth < 6; depth += 1) {
      for (let channel = 0; channel < 3; channel += 1) {
        assert.ok(Math.sign(channels[depth][channel] - channels[depth - 1][channel]) === direction, `depth ${depth} channel ${channel}`);
      }
    }
  }
  for (let depth = 0; depth <= 5; depth += 1) {
    assert.match(styles, new RegExp(`\\.core-deck-summary-row\\[data-deck-depth="${depth}"\\]\\s*\\{\\s*background-color:\\s*var\\(--core-group-depth-${depth}\\)`));
  }
});

test("color picker quick colors are the chromatic CoRe brand colors above their 55 % tint", () => {
  const brand = [
    tokenColor("brand-primary", lightTokens),
    tokenColor("info", lightTokens),
    tokenColor("brand-primary", darkTokens),
    tokenColor("help-stack-border", lightTokens),
    tokenColor("brand-accent", darkTokens),
    tokenColor("brand-accent", lightTokens),
  ].map((hex) => `#${hex.toLowerCase()}`);
  assert.deepEqual(COLOR_PICKER_PRESETS, [...brand, ...brand.map((color) => tintColor(color, 0.55))]);
});

test("primary actions keep AA text contrast in both themes", () => {
  for (const tokens of [lightTokens, darkTokens]) {
    assert.ok(contrastRatio(tokenColor("action-primary", tokens), tokenColor("text-on-accent", tokens)) >= 4.5);
  }
});

test("review rating labels keep AA contrast on their fill in both themes", () => {
  for (const tokens of [lightTokens, darkTokens]) {
    for (const rating of ["again", "hard", "good", "easy"]) {
      assert.ok(contrastRatio(tokenColor(`rating-${rating}-surface`, tokens), tokenColor(`rating-${rating}-text`, tokens)) >= 4.5, rating);
    }
  }
});

test("product UI consumes the shared geometry scale instead of independent utility values", () => {
  for (const file of ["apps/web/src/App.tsx", "apps/web/src/AppErrorBoundary.tsx", ...productionFiles("apps/web/src/screens"), ...productionFiles("apps/web/src/ui"), "scripts/uiCatalogDemos.tsx"]) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, /\brounded(?:-[trbl])?-(?:sm|md|lg|xl|[23]xl|full|\[[^\]]+\])/, file);
    assert.doesNotMatch(source, /\bshadow-(?:sm|md|lg|xl|2xl|inner|\[)/, file);
    assert.doesNotMatch(source, /\btext-\[(?:\d|clamp\()/, file);
    assert.doesNotMatch(source, /\bborder-(?:[248]|\[\d)/, file);
    assert.doesNotMatch(source, /\bborder-(?:black|white)(?:\/|\b)/, file);
  }
  assert.doesNotMatch(styles, /border-radius:\s*(?:\d|\.)/);
});

test("productive TSX does not reintroduce the replaced palette or named status utilities", () => {
  const source = ["apps/web/src/App.tsx", "apps/web/src/AppErrorBoundary.tsx", ...productionFiles("apps/web/src/screens"), ...productionFiles("apps/web/src/ui")]
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
  assert.doesNotMatch(source, /#(?:17214f|66709a|4f5eb1|dfe4f5|4e5b8c|eef1fb|f8f9fe)/i);
  assert.doesNotMatch(source, /(?:bg|text|border|from|via|to|ring)-(?:red|green|amber|yellow|orange|teal|emerald|sky|blue|indigo|violet|purple|pink|rose)-\d+/);
  assert.doesNotMatch(styles, /--core-palette-|--core-status-(?:info|success|warning|error)-(?:border|bg|text)/);
});

test("pointer focus stays frameless while keyboard focus shows one outline", () => {
  const source = ["apps/web/src/App.tsx", "apps/web/src/AppErrorBoundary.tsx", ...productionFiles("apps/web/src/screens"), ...productionFiles("apps/web/src/ui")]
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
  assert.match(styles, /:focus\s*\{[\s\S]*?outline:\s*none\s*!important;[\s\S]*?--tw-ring-shadow:\s*0 0 #0000\s*!important;/);
  assert.match(styles, /\[tabindex\]:not\(\[tabindex="-1"\]\)\):focus-visible\s*\{\s*outline:\s*2px solid var\(--core-focus\)\s*!important;/);
  assert.doesNotMatch(styles, /core-deck-summary-row:has\([^)]*:focus-visible/);
  assert.doesNotMatch(source, /focus-within:(?:border|outline|ring|shadow)/);
  assert.doesNotMatch(source, /focus(?:-visible)?:(?:border|shadow)/);
});

test("weights separate label, action and heading; only floating layers cast shadows; metrics run proportionally (ADR-051)", () => {
  for (const [role, weight] of [["body", 450], ["control", 550], ["emphasis", 600], ["heading", 680]] as const) {
    assert.match(lightTokens, new RegExp(`--core-weight-${role}:\\s*${weight};`), role);
  }
  assert.match(styles, /\.core-heading-3\s*\{\s*font:\s*var\(--core-weight-heading\)/);
  for (const tokens of [lightTokens, darkTokens]) for (const [, role] of tokens.matchAll(/--core-shadow-([a-z-]+):/g)) assert.ok(["raised", "floating", "selection"].includes(role), `Schatten nur für Schwebendes und Auswahl: ${role}`);
  const metric = styles.match(/\.core-metric\s*\{[^}]*\}/)![0];
  assert.match(metric, /letter-spacing:\s*-0\.01em;/);
  assert.doesNotMatch(metric, /tabular-nums/);
  const source = ["apps/web/src/App.tsx", ...productionFiles("apps/web/src/screens"), ...productionFiles("apps/web/src/ui")].map((path) => readFileSync(path, "utf8")).join("\n");
  assert.doesNotMatch(source, /["`][^"`\n]*\bcore-heading-[123]\b[^"`\n]*\bfont-(?:semibold|bold)\b/, "Überschriften tragen ihr Gewicht selbst");
  assert.doesNotMatch(source, /["`][^"`\n]*\bfont-(?:semibold|bold)\b[^"`\n]*\bcore-heading-[123]\b/, "Überschriften tragen ihr Gewicht selbst");
});

test("the UI catalog lists every canonical shared export", () => {
  const catalog = readFileSync("apps/web/src/ui/README.md", "utf8");
  for (const name of ["SoftPanel", "PageHeader", "EmptyState", "ActionDialog", "StatTile", "SectionHeader", "MetricRow", "Steps", "CoreTabs", "CoreTabPanel", "DialogFrame", "DailyReviewProgress", "CoreModeControl", "ActionButton", "IconButton", "StatusMessage", "Toast", "ToastProvider", "useToast"]) {
    assert.match(catalog, new RegExp(`\\b${name}\\b`));
  }
});

test("alle zwanzig Prüfungsfarben sind eindeutig und tragen kontrastreiche Beschriftungen", () => {
  const colors = Array.from({ length: 20 }, (_, index) => tokenColor(`exam-color-${index + 1}`, lightTokens));
  assert.equal(new Set(colors).size, 20);
  for (const color of colors) assert.ok(contrastRatio(color, tokenColor("exam-on-color", lightTokens)) >= 4.5);
});

test("flags, danger text and the marked surface keep their contrast in both themes", () => {
  for (const tokens of [lightTokens, darkTokens]) {
    const flags = Array.from({ length: 7 }, (_, index) => tokenColor(`flag-${index + 1}`, tokens));
    assert.equal(new Set(flags).size, 7);
    for (const surface of ["surface", "marked-surface"]) {
      for (const flag of flags) assert.ok(contrastRatio(flag, tokenColor(surface, tokens)) >= 3, `flag on ${surface}`);
      assert.ok(contrastRatio(tokenColor("danger-text", tokens), tokenColor(surface, tokens)) >= 4.5, `danger text on ${surface}`);
    }
    for (const text of ["text", "text-secondary", "marked-text-muted"]) {
      assert.ok(contrastRatio(tokenColor(text, tokens), tokenColor("marked-surface", tokens)) >= 4.5, `${text} on marked surface`);
    }
  }
});
