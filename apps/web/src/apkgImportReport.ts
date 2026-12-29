import type { ApkgImportWarning, ApkgNotetypeReport, ApkgTranslationReport } from "#core/apkgNoteTranslation.ts";

export interface ImportedNotetype {
  id: string;
  name: string;
  cards: string;
  /** What differs from a plain takeover, the problems first; empty for most note types. */
  findings: string[];
}

export interface ImportSummary {
  /** One line, such as `8 Karten, 1 Stapel, 2 Mediendateien`. */
  contents: string;
  /** Contents shown as a plain list of their fields, which loses nothing. */
  fieldLists: ApkgImportWarning | null;
  missingMedia: ApkgImportWarning | null;
  warnings: ApkgImportWarning[];
  /** Note types with a problem come first, otherwise in the order of the package. */
  notetypes: ImportedNotetype[];
}

const count = (value: number, one: string, many: string) => `${value.toLocaleString("de-DE")} ${value === 1 ? one : many}`;

/** `A, B und 3 weitere`; one name more than the limit is written out, since the rest would be as long. */
export function shortList(names: readonly string[], limit: number): string {
  const shown = names.length <= limit + 1 ? names : [...names.slice(0, limit), `${(names.length - limit).toLocaleString("de-DE")} weitere`];
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} und ${shown.at(-1)}`;
}

/** About two lines on a phone. */
const AFFECTED_LINE_LENGTH = 72;

/** `Betroffen: „A“ und „B“` with every name; null when several would not stay short. A single name always stands there. */
export function affectedLine(names: readonly string[]): string | null {
  const line = `Betroffen: ${shortList(names.map((name) => `„${name}“`), names.length)}`;
  return names.length === 1 || line.length <= AFFECTED_LINE_LENGTH ? line : null;
}

const EDITOR_FIELD_LIMIT = 5;

function problemsOf(notetype: ApkgNotetypeReport): string[] {
  return [
    notetype.missingMedia.length ? count(notetype.missingMedia.length, "Datei fehlt", "Dateien fehlen") : "",
    notetype.fallbackNotes ? `${count(notetype.fallbackNotes, "Inhalt", "Inhalte")} als Feldliste` : "",
    notetype.droppedCards ? `${count(notetype.droppedCards, "Karte", "Karten")} ohne Frage nicht übernommen` : "",
    notetype.untranslatableNotes ? `${count(notetype.untranslatableNotes, "leere Notiz", "leere Notizen")} übersprungen` : "",
    notetype.addedCards ? `${count(notetype.addedCards, "fehlende Karte", "fehlende Karten")} ergänzt` : "",
  ].filter(Boolean);
}

/** What the learner reads about a package, the same before and after the takeover. */
export function summarizeImport({ imported, notetypes, missingMedia, warnings }: ApkgTranslationReport): ImportSummary {
  const names = (affected: (notetype: ApkgNotetypeReport) => number) => [...new Set(notetypes.filter(affected).map(({ name }) => name))];
  const fallbackNotes = notetypes.reduce((sum, notetype) => sum + notetype.fallbackNotes, 0);
  const described = notetypes.map((notetype) => {
    const problems = problemsOf(notetype);
    // A plain field list shows every field.
    const editorOnly = notetype.fallbackNotes ? [] : notetype.editorOnlyFields;
    return {
      problems,
      id: notetype.ankiNotetypeId,
      name: notetype.name,
      cards: count(notetype.cards, "Karte", "Karten"),
      findings: [...problems, ...(editorOnly.length ? [`Nur beim Bearbeiten sichtbar: ${shortList(editorOnly, EDITOR_FIELD_LIMIT)}`] : [])],
    };
  });
  return {
    contents: [count(imported.cards, "Karte", "Karten"), `${imported.decks.toLocaleString("de-DE")} Stapel`, imported.mediaFiles ? count(imported.mediaFiles, "Mediendatei", "Mediendateien") : "keine Medien"].join(", "),
    fieldLists: fallbackNotes ? { message: `Bei ${count(fallbackNotes, "Inhalt", "Inhalten")} zeigt CoRe die Felder als Liste.`, notetypes: names((notetype) => notetype.fallbackNotes) } : null,
    missingMedia: missingMedia.length ? {
      message: `Im Paket ${missingMedia.length === 1 ? "fehlt 1 Datei" : `fehlen ${missingMedia.length.toLocaleString("de-DE")} Dateien`}. Auf manchen Karten kann deshalb Bild oder Ton fehlen.`,
      notetypes: names((notetype) => notetype.missingMedia.length),
    } : null,
    warnings,
    notetypes: [...described.filter(({ problems }) => problems.length), ...described.filter(({ problems }) => !problems.length)].map(({ problems: _problems, ...notetype }) => notetype),
  };
}
