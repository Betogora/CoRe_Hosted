import type { AnkiPackage } from "#core/apkgImportInternal.ts";
import { createImportGraphChunks, describeTranslatedPackage, encodeTranslationPart } from "#core/apkgImportGraph.ts";
import { translateAnkiPackage, type ApkgImportGraph } from "#core/apkgNoteTranslation.ts";
import { createDefaultDeckSettings, shownMedia } from "#core/coreModel.ts";
import { createCoreRepository } from "#core/coreRepository.ts";
import type { Card, Note } from "#core/coreTypes.ts";
import { notePlainText, renderCard, renderNoteChoiceOptions, type NotePresentationTheme } from "#core/notePresentation.ts";
import { visibleTemplate } from "#core/safeTemplate.ts";
import { noteText } from "#data/replica/replicaRows.ts";
import { accountFile, createTestDevice, createTestImportGraph, openTestRepository } from "./localReplica.ts";

const THEME: NotePresentationTheme = { mode: "light", colors: { surface: "#ffffff", "surface-muted": "#edf1f6", text: "#181d25", "text-muted": "#667492", border: "#d5dbe5", "border-interactive": "#6f7e9e", success: "#177a4c", "success-surface": "#d8f1e1", danger: "#b3261e", "danger-surface": "#fbe0dc", "action-primary": "#003049", "action-soft": "#dcebf3" } };

/** One defect of an imported package; `subject` names the note or card by its Anki id. */
export interface ApkgFinding { problem: string; notetype: string; subject: string; detail: string }

const MEDIA = /<(?:img|source|audio|video)\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')|\[sound:([^\]]+)\]/gi;
const RAW_MARKUP = /\{\{(?:c\d+(?:,\d+)*::|[#^/]?[\p{L}][^{}]{0,60}\}\})|\[latex\]|\[\/?\$\$?\]|\[sound:|\[\[type:/u;
const words = (html: string) => notePlainText(html).normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const cardBody = (srcdoc: string) => srcdoc.replace(/^[\s\S]*?<body[^>]*>/, "").replace(/<\/body>[\s\S]*$/, "");

function grouped<Item>(items: Item[], key: (item: Item) => string) {
  const groups = new Map<string, Item[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

/** What the front must not show yet: a solution of its own that no other text of the note holds. */
function solutions(note: Note, card: Card): string[] {
  const { interaction, fields } = note.content;
  if (interaction.kind === "cloze") {
    const ordinal = card.promptKey.split(":")[1];
    return fields.flatMap(({ html }) => [...html.matchAll(/\{\{c([\d,]+)::([^{}]*?)(?:::[^{}]*)?\}\}/g)].filter(([, ordinals]) => ordinals.split(",").includes(ordinal)).map(([, , text]) => text));
  }
  if (interaction.kind !== "reveal") return fields.filter(({ role }) => role === "extra").map(({ html }) => html);
  const answers = interaction.prompts.find(({ key }) => key === card.promptKey)?.answerFieldIds ?? [];
  return fields.filter(({ id }) => answers.includes(id)).map(({ html }) => html);
}

/**
 * Checks every note and card of a package against its own raw data, without Anki: contents, media, study state, and
 * what both sides show. Whether a card looks as in Anki only a comparison with Anki tells.
 */
export async function checkImportedPackage(source: AnkiPackage, graph: ApkgImportGraph): Promise<ApkgFinding[]> {
  const findings: ApkgFinding[] = [];
  // Notes of one package may share a GUID, so their cards name them first.
  const notes = new Map(graph.notes.map((note) => [note.ankiGuid, note]));
  const noteOfCard = new Map(graph.cards.map((card) => [card.ankiCardId, card.noteId]));
  const noteById = new Map(graph.notes.map((note) => [note.id, note]));
  const cards = grouped(graph.cards, (card) => card.noteId);
  const rawCards = grouped(source.cards, (card) => String(card.nid));
  const media = new Map(source.media.files.map((file) => [file.name.normalize("NFC"), file.sha1]));
  const noteTypes = new Map(graph.noteTypeSources.map((noteType) => [noteType.id, noteType]));
  const reports = new Map(graph.report.notetypes.map((report) => [report.ankiNotetypeId, report]));
  const decks = new Map(graph.decks.map((deck) => [deck.id, deck.hierarchyPath.join("::")]));
  for (const raw of source.notes) {
    const own = rawCards.get(String(raw.id)) ?? [];
    if (!own.length) continue;
    const model = source.models[String(raw.mid)];
    const add = (problem: string, subject: string, detail = "") => { findings.push({ problem, notetype: String(model?.name ?? raw.mid), subject, detail: detail.slice(0, 200) }); };
    const note = noteById.get(own.map((card) => noteOfCard.get(String(card.id))).find(Boolean) ?? "") ?? notes.get(raw.guid);
    if (!note) { add("Notiz fehlt", String(raw.id)); continue; }
    if (note.translator?.id === "field-list") add("Nur als Feldliste", String(raw.id));

    const { interaction } = note.content;
    const stored = [...note.content.fields.map(({ html }) => html), ...(interaction.kind === "choice" ? interaction.options.map(({ html }) => html) : [])].join("\n");
    const storedWords = new Set(words(stored));
    const roles = reports.get(String(raw.mid))?.fieldRoles ?? {};
    const values = String(raw.flds).split("\u001f");
    values.forEach((value, ordinal) => {
      const name = String(model?.flds?.[ordinal]?.name ?? ordinal);
      const lost = roles[name] === "consumed" && note.translator?.id !== "field-list" ? [] : words(value).filter((word) => !storedWords.has(word));
      if (lost.length) add("Feldinhalt fehlt", String(raw.id), `${name}: ${lost.join(" ")}`);
      for (const [, double, single, sound] of value.matchAll(MEDIA)) {
        const file = notePlainText(double ?? single ?? sound).normalize("NFC");
        const sha1 = media.get(file);
        if (sha1 && interaction.kind !== "image-occlusion" && !Object.values(note.media).includes(sha1)) add("Medium fehlt", String(raw.id), file);
      }
    });

    const made = cards.get(note.id) ?? [];
    for (const rawCard of own) {
      const card = made.find(({ ankiCardId }) => String(ankiCardId) === String(rawCard.id));
      const studied = Number(rawCard.type) > 0;
      if (!card) { add(studied ? "Gelernte Karte fehlt" : "Karte fehlt", String(rawCard.id), `Vorlage ${Number(rawCard.ord) + 1}`); continue; }
      if ((card.study.state === "new") === studied || (studied && (card.study.reps !== Number(rawCard.reps) || card.study.lapses !== Number(rawCard.lapses)))
        || (card.status === "suspended") !== (Number(rawCard.queue) === -1) || card.ankiFlag !== (Number(rawCard.flags ?? 0) & 7)) add("Lernstand weicht ab", String(rawCard.id));
    }
    const options = (await renderNoteChoiceOptions(note, THEME)).map(({ html }) => html).join(" ");
    for (const card of made) {
      const subject = String(card.ankiCardId ?? `${raw.id} ${card.promptKey}`);
      const shown = { question: "", answer: "" };
      try {
        for (const side of ["question", "answer"] as const) {
          const result = await renderCard({ note, card, side, surface: "preview", theme: THEME, noteTypeSource: noteTypes.get(note.noteTypeSourceId ?? "") ?? null, deckName: decks.get(card.deckId) });
          shown[side] = `${cardBody(result.srcdoc)} ${options}`;
          for (const { message, detail } of result.diagnostics) add("Hinweis beim Anzeigen", subject, detail ?? message);
        }
      } catch (error) { add("Anzeige gescheitert", subject, String(error)); continue; }
      // The original layout leaves it to the CSS to hide a part.
      const front = notePlainText(visibleTemplate(shown.question, noteTypes.get(note.noteTypeSourceId ?? "")?.css ?? "", 0));
      if (!front && !/<(?:img|svg|audio|video)\b/i.test(shown.question)) add("Vorderseite leer", subject);
      for (const text of [front, notePlainText(shown.answer)]) {
        const markup = /<(?:pre|code)\b/i.test(shown.answer) ? null : RAW_MARKUP.exec(text);
        if (markup) { add("Roher Vorlagentext", subject, text.slice(Math.max(0, markup.index - 40), markup.index + 80)); break; }
      }
      for (const solution of solutions(note, card).map(notePlainText)) {
        const elsewhere = stored.split(solution).length > 2 || !/\p{L}{4}|\d{3}/u.test(solution);
        if (!elsewhere && front.includes(solution)) add("Lösung steht vorn", subject, solution);
      }
      for (const [, name] of shown.answer.matchAll(/<img\b[^>]*?\ssrc="([^":]*)"/g)) {
        const file = notePlainText(name);
        if (media.has(file.normalize("NFC")) && !(file in shownMedia(note, noteTypes.get(note.noteTypeSourceId ?? "")))) add("Medium nicht zugeordnet", subject, file);
      }
    }
  }
  return findings;
}

/** Imports a package twice into an empty account; null when the second import changes nothing. */
export async function checkSecondImport(source: AnkiPackage, graph: ApkgImportGraph): Promise<string | null> {
  const userId = "apkg-check";
  const device = createTestDevice();
  const repository = await openTestRepository({ userId, device, initialState: createCoreRepository().getState() });
  const { sqlite } = accountFile(userId, device);
  const commit = async (imported: ApkgImportGraph) => {
    const translated = { ...imported, mediaFiles: [], parts: [await encodeTranslationPart({ ...imported, ...imported.report, usedMedia: [] }, noteText, false)] };
    const { counts } = await describeTranslatedPackage(translated);
    await repository.commitImportGraph(createTestImportGraph(counts, () => createImportGraphChunks(translated)), { deckSettings: createDefaultDeckSettings() });
    return ["notes", "cards", "review_events", "decks"].map((table) => JSON.stringify(sqlite.prepare(`SELECT id${table === "cards" ? ", body" : ""} FROM ${table} ORDER BY id`).all()));
  };
  const first = await commit(graph);
  const second = await commit(await translateAnkiPackage(source));
  const changed = first.findIndex((rows, table) => rows !== second[table]);
  return changed < 0 ? null : `Der zweite Import ändert ${["Notizen", "Karten", "Lernverlauf", "Stapel"][changed]}.`;
}
