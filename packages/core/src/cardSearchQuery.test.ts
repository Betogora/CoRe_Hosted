import assert from "node:assert/strict";
import test from "node:test";
import { tagSearchKeys } from "./coreModel.ts";
import {
  anyTagSearch,
  cardSearchConflicts,
  cardSearchContextTerms,
  cardSearchGroupMembers,
  cardSearchTermState,
  cardSearchTermStates,
  cardSearchTerms,
  cardSearchText,
  deckPatternMatches,
  findsOnlyDuplicates,
  matchesCardSearch,
  namePatternMatches,
  noteTypeSearchTerm,
  parseCardSearchQuery,
  tagSearchTerm,
  searchesDuplicates,
  unsupportedCardSearchTerms,
  withCardSearchDeck,
  withCardSearchTermState,
  withCardSearchText,
  withoutCardSearchItem,
  type CardSearchContext,
} from "./cardSearchQuery.ts";

type Entry = Parameters<typeof matchesCardSearch>[0];
const entry = (overrides: Partial<Entry> = {}): Entry => ({
  noteId: "note-a",
  normalizedSearchText: "die mitochondrien liefern energie",
  ankiFlag: 0,
  tagKeys: [] as string[],
  leeched: false,
  marked: false,
  reviewable: true,
  scheduleState: "review",
  maturityBand: "young",
  dueAt: "2026-11-05T08:00:00.000Z",
  hasActiveVariants: false,
  deckId: "deck-a",
  ...overrides,
});
const TODAY = { todayStart: Date.parse("2026-11-05T04:00:00.000Z") };

test("Suchbegriffe in Anki-Schreibweise werden zu Filtern, der Rest bleibt Text", () => {
  assert.deepEqual(parseCardSearchQuery("  Mitochondrien flag:2 -tag:#AK::Herz tag:none TAG:Leech tag:marked -is:suspended flag:9 is:frisch "), {
    text: "mitochondrien",
    terms: [
      { kind: "flag", value: 2, negated: false },
      { kind: "tag", value: "#ak::herz", negated: true },
      { kind: "tag-none", negated: false },
      { kind: "leech", negated: false },
      { kind: "marked", negated: false },
      { kind: "suspended", negated: true },
      { kind: "text", value: "flag:9", negated: false },
      { kind: "text", value: "is:frisch", negated: false },
    ],
  }, "jedes Wort zählt einzeln; das längste filtert vor");
});

test("Offline-Suche wertet Text und Begriffe wie der Server aus", () => {
  const herz = entry({ tagKeys: ["#ak", "#ak::herz", "#ak::herz::klappen"], ankiFlag: 2 });
  assert.equal(matchesCardSearch(herz, parseCardSearchQuery("tag:#AK::Herz")), true, "Kinder zählen mit");
  assert.equal(matchesCardSearch(herz, parseCardSearchQuery("tag:#AK::He")), false, "kein Teilwort");
  assert.equal(matchesCardSearch(herz, parseCardSearchQuery("flag:2 energie")), true);
  assert.equal(matchesCardSearch(herz, parseCardSearchQuery("-flag:2")), false);
  assert.equal(matchesCardSearch(herz, parseCardSearchQuery("tag:none")), false);
  assert.equal(matchesCardSearch(entry(), parseCardSearchQuery("tag:none flag:0")), true);
  assert.equal(matchesCardSearch(entry({ leeched: true, reviewable: false }), parseCardSearchQuery("tag:leech is:suspended")), true);
  assert.equal(matchesCardSearch(entry(), parseCardSearchQuery("tag:marked")), false);
});

test("Mit, Egal und Ohne schreiben einen Begriff und lassen Text und andere Begriffe stehen", () => {
  let query = "herz -flag:2";
  assert.equal(cardSearchTermState(query, "flag:2"), "out");
  assert.equal(cardSearchTermState(query, "is:due"), "");
  query = withCardSearchTermState(query, "is:due", "in");
  query = withCardSearchTermState(query, "flag:2", "in");
  assert.equal(query, "herz is:due flag:2");
  assert.equal(withCardSearchTermState(query, "IS:DUE", ""), "herz flag:2", "ohne Rücksicht auf Groß-/Kleinschreibung");
  assert.deepEqual(cardSearchTerms("herz is:due -tag:x ursprung:scaleni"), ["is:due", "-tag:x", "ursprung:scaleni"]);
  assert.equal(cardSearchText("herz is:due  lunge"), "herz lunge");
});

test("Ein Stapel ersetzt jede bisherige Stapelbedingung und lässt den Rest stehen", () => {
  assert.equal(withCardSearchDeck("herz did:a flag:1", "b"), "herz flag:1 did:b");
  assert.equal(withCardSearchDeck("herz -did:a (did:b or did:c) flag:1", "d"), "herz flag:1 did:d");
  assert.equal(withCardSearchDeck("herz did:a flag:1", null), "herz flag:1");
});

test("Getippte Begriffe wandern beim Leerzeichen aus dem Suchfeld zu den Filtern", () => {
  assert.deepEqual(withCardSearchText("flag:1", "herz is:du"), { query: "flag:1 herz is:du", input: "herz is:du" }, "unfertig bleibt im Feld");
  assert.deepEqual(withCardSearchText("flag:1", "herz is:due "), { query: "flag:1 is:due herz", input: "herz " });
  assert.deepEqual(withCardSearchText("", "is:new lunge"), { query: "is:new lunge", input: "lunge" });
  const type = (text: string, start = "") => [...text].reduce(({ query, input }, character) => withCardSearchText(query, input + character, input), { query: start, input: "" });
  assert.deepEqual(type("-tag:Unsicher", "is:due"), { query: "is:due -tag:Unsicher", input: "-tag:Unsicher" }, "getippte Filter hinterlassen keine Zwischenstände");
  assert.deepEqual(type("deck:\"Ana x\" y"), { query: "deck:\"Ana x\" y", input: "y" }, "Leerzeichen in offenen Anführungszeichen beendet den Filter nicht");
  assert.deepEqual(withCardSearchText("herz tag:herz", "herz ", "herz"), { query: "tag:herz herz", input: "herz " }, "Weitertippen lässt gesetzte Filter stehen");
  assert.deepEqual(withCardSearchText("tag:Her did:X1", "tag:Herz", "tag:Her"), { query: "did:X1 tag:Herz", input: "tag:Herz" }, "auch hinter einem später gesetzten Filter");
  assert.deepEqual(type("is:due", "is:due flag:1"), { query: "is:due flag:1 is:due", input: "is:due" });
});

test("Zustand, Reife, Varianten, Stapel und Fälligkeit werten den Lernstand aus", () => {
  const context = { ...TODAY, deckSubtrees: { "deck-a": ["deck-a", "deck-a1"] } };
  assert.equal(matchesCardSearch(entry({ scheduleState: "relearning" }), parseCardSearchQuery("is:learn", context)), true);
  assert.equal(matchesCardSearch(entry({ scheduleState: "new" }), parseCardSearchQuery("is:new -is:review", context)), true);
  assert.equal(matchesCardSearch(entry({ maturityBand: "mature" }), parseCardSearchQuery("is:mature", context)), true);
  assert.equal(matchesCardSearch(entry({ hasActiveVariants: true }), parseCardSearchQuery("-has:variant", context)), false);
  assert.equal(matchesCardSearch(entry({ deckId: "deck-a1" }), parseCardSearchQuery("did:deck-a", context)), true, "Unterstapel zählen mit");
  assert.equal(matchesCardSearch(entry({ deckId: "deck-b" }), parseCardSearchQuery("did:deck-a", context)), false);
  assert.deepEqual(cardSearchContextTerms("did:deck-a -did:deck-b did:deck-a deck:Bio::* note:Basic herz"), { deckIds: ["deck-a", "deck-b"], deckNames: ["bio::*"], noteTypeNames: ["basic"] });
  // Today runs from 04:00 to 04:00 the next day.
  assert.equal(matchesCardSearch(entry({ dueAt: "2026-11-06T03:59:00.000Z" }), parseCardSearchQuery("is:due", context)), true);
  assert.equal(matchesCardSearch(entry({ dueAt: "2026-11-06T04:00:00.000Z" }), parseCardSearchQuery("is:due", context)), false);
  assert.equal(matchesCardSearch(entry({ reviewable: false }), parseCardSearchQuery("is:due", context)), false, "ausgesetzt ist nicht fällig");
  assert.equal(matchesCardSearch(entry({ scheduleState: "new" }), parseCardSearchQuery("is:due", context)), false, "neu ist nicht fällig");
  assert.equal(matchesCardSearch(entry({ dueAt: "2026-11-03T08:00:00.000Z" }), parseCardSearchQuery("prop:due<0", context)), true, "überfällig");
  assert.equal(matchesCardSearch(entry({}), parseCardSearchQuery("prop:due<0", context)), false);
  assert.equal(matchesCardSearch(entry({ dueAt: "2026-11-06T09:00:00.000Z" }), parseCardSearchQuery("prop:due=1", context)), true, "morgen");
  assert.deepEqual(parseCardSearchQuery("prop:due>=2", context).terms, [{ kind: "due", from: "2026-11-07T04:00:00.000Z", to: null, reviewableOnly: false, negated: false }]);
});

test("Nicht unterstützte Anki-Begriffe werden benannt, normaler Text mit Doppelpunkt nicht", () => {
  assert.deepEqual(unsupportedCardSearchTerms("is:due -card:Vorderseite flag:9 prop:r>3 Ursprung:scaleni https://x.de flag:1 tag:herz is:suspended has:x"), ["-card:Vorderseite", "flag:9", "prop:r>3", "has:x"]);
  assert.deepEqual(unsupportedCardSearchTerms(""), []);
});

test("Feld:Text sucht nur im genannten Feld, verneint auch außerhalb", () => {
  const search = parseCardSearchQuery("Ursprung:Scaleni -Back_Extra:merke muskel");
  assert.deepEqual(search, {
    text: "muskel",
    terms: [
      { kind: "field", name: "ursprung", value: "scaleni", negated: false },
      { kind: "field", name: "back_extra", value: "merke", negated: true },
    ],
  });
  const card = { ...entry(), normalizedSearchText: "muskel scaleni", searchFields: [{ name: "ursprung", text: "mm. scaleni" }, { name: "back_extra", text: "nichts" }] };
  assert.equal(matchesCardSearch(card, search), true);
  assert.equal(matchesCardSearch({ ...card, searchFields: [{ name: "ansatz", text: "mm. scaleni" }] }, search), false, "anderes Feld");
  assert.equal(matchesCardSearch({ ...card, searchFields: undefined }, parseCardSearchQuery("ursprung:scaleni")), false, "ohne Feldtexte kein Treffer");
});

test("Zeitraum, Werte und Inhaltsform werten Verlauf und Katalogwerte aus", () => {
  const search = (query: string) => parseCardSearchQuery(query, TODAY);
  // Today starts at 04:00 UTC; `n` days are today and the n - 1 days before.
  assert.deepEqual(search("rated:7:1").terms, [{ kind: "since", field: "rated", rating: "again", from: "2026-10-30T04:00:00.000Z", negated: false }]);
  assert.equal(matchesCardSearch(entry({ createdAt: "2026-11-05T05:00:00.000Z" }), search("added:1")), true);
  assert.equal(matchesCardSearch(entry({ createdAt: "2026-11-05T03:59:00.000Z" }), search("added:1")), false, "gestern zählt nicht zu added:1");
  assert.equal(matchesCardSearch(entry({ createdAt: "2026-11-04T05:00:00.000Z" }), search("added:2")), true);
  assert.equal(matchesCardSearch(entry({ editedAt: "2026-11-05T09:00:00+00:00" }), search("edited:1")), true, "Zeitstempel der Cloud");
  assert.equal(matchesCardSearch(entry({ firstReviewedAt: "2026-10-01T09:00:00.000Z" }), search("introduced:30")), false);
  const answered = entry({ lastAgainAt: "2026-11-01T09:00:00.000Z", lastGoodAt: "2026-11-05T09:00:00.000Z" });
  assert.equal(matchesCardSearch(answered, search("rated:1")), true, "jede Bewertung zählt");
  assert.equal(matchesCardSearch(answered, search("rated:1:1")), false, "heute kein Nochmal");
  assert.equal(matchesCardSearch(answered, search("rated:7:1")), true);
  assert.equal(matchesCardSearch(entry(), search("rated:1")), false, "ohne Verlauf kein Treffer");
  assert.equal(matchesCardSearch(entry(), search("-rated:1")), true);

  assert.equal(matchesCardSearch(entry({ intervalDays: 21 }), search("prop:ivl>=21")), true);
  assert.equal(matchesCardSearch(entry({ difficulty: 7.5 }), search("prop:d>7")), true);
  assert.equal(matchesCardSearch(entry({ scheduleState: "new", intervalDays: 0 }), search("prop:ivl<1")), false, "neue Karten haben kein Intervall");
  assert.equal(matchesCardSearch(entry({ lapses: 0 }), search("prop:lapses!=0")), false);
  assert.equal(matchesCardSearch(entry({ durabilityDays: 120 }), search("prop:s>=90")), true);
  assert.equal(matchesCardSearch(entry({ durabilityDays: 30 }), search("prop:s>=90")), false);
  assert.equal(matchesCardSearch(entry({ durabilityDays: null }), search("prop:s<90")), false, "noch ohne Haltbarkeit");
  assert.equal(matchesCardSearch(entry({ durabilityDays: null }), search("-prop:s<90")), true);
  assert.equal(matchesCardSearch(entry({ scheduleState: "new", durabilityDays: 0 }), search("prop:s<1")), false, "neue Karten haben keine Haltbarkeit");
  assert.equal(matchesCardSearch(entry({ scheduleState: "new", reps: 0 }), search("prop:reps=0")), true);
  assert.equal(matchesCardSearch(entry({ contentKind: "image-occlusion" }), search("is:occlusion -is:cloze")), true);
  assert.deepEqual(unsupportedCardSearchTerms("prop:s>3 prop:r<0.9 is:buried added:0 edited:3:1 rated:2:4"), ["prop:r<0.9", "added:0", "edited:3:1"]);
});

test("deck: findet Stapel nach Pfad wie Anki, samt Unterstapeln und Platzhaltern", () => {
  assert.equal(deckPatternMatches("biologie", "Biologie"), true);
  assert.equal(deckPatternMatches("biologie", "Biologie::Zellbiologie"), true, "Unterstapel");
  assert.equal(deckPatternMatches("zellbiologie", "Biologie::Zellbiologie"), false, "nur der volle Pfad");
  assert.equal(deckPatternMatches("*zell*", "Biologie::Zellbiologie"), true);
  assert.equal(deckPatternMatches("anatomie_1.", "Anatomie 1. Semester"), false);
  assert.equal(deckPatternMatches("anatomie_1.*", "Anatomie 1. Semester"), true, "_ steht für ein Zeichen, auch das Leerzeichen");
  const context = { ...TODAY, deckMatches: { "bio*": ["deck-a", "deck-a1"] } };
  assert.equal(matchesCardSearch(entry({ deckId: "deck-a1" }), parseCardSearchQuery("deck:Bio*", context)), true);
  assert.equal(matchesCardSearch(entry({ deckId: "deck-a1" }), parseCardSearchQuery("deck:physik", context)), false, "unbekannter Stapel trifft nichts");
});

test("note:, mid: und has:outdated prüfen Notiztyp und veraltete Varianten", () => {
  const context = { ...TODAY, noteTypeMatches: { "basic*": ["nt-1", "nt-3"] } };
  assert.equal(matchesCardSearch(entry({ noteTypeId: "nt-3" }), parseCardSearchQuery("note:Basic*", context)), true);
  assert.equal(matchesCardSearch(entry({ noteTypeId: null }), parseCardSearchQuery("note:Basic*", context)), false, "eigene Inhalte haben keinen Notiztyp");
  assert.equal(matchesCardSearch(entry({ noteTypeId: null }), parseCardSearchQuery("-note:Basic*", context)), true);
  assert.equal(matchesCardSearch(entry({ noteTypeId: "nt-2" }), parseCardSearchQuery("mid:nt-2", context)), true);
  assert.equal(matchesCardSearch(entry({ hasOutdatedVariants: true }), parseCardSearchQuery("has:outdated", context)), true);
  assert.equal(matchesCardSearch(entry(), parseCardSearchQuery("has:outdated", context)), false, "ein alter Katalogeintrag ohne Feld trifft nicht");
  assert.equal(matchesCardSearch(entry({ variantRefused: true }), parseCardSearchQuery("is:unrephrasable", context)), true);
  assert.equal(matchesCardSearch(entry(), parseCardSearchQuery("-is:unrephrasable", context)), true);
  assert.equal(namePatternMatches("basic", "Basic (and reversed)"), false, "ohne Platzhalter nur der ganze Name");
  assert.equal(namePatternMatches("basic_(and_reversed)", "Basic (and reversed)"), true);
});

test("card:N prüft die Abfragenummer, is:buried das heutige manuelle Zurückstellen", () => {
  const search = (query: string) => parseCardSearchQuery(query, TODAY);
  assert.equal(matchesCardSearch(entry({ promptOrdinal: 2 }), search("card:2")), true);
  assert.equal(matchesCardSearch(entry({ promptOrdinal: null }), search("card:1")), false, "unbekannter Abfrageschlüssel");
  assert.equal(matchesCardSearch(entry({ lastBuriedAt: "2026-11-05T09:00:00.000Z" }), search("is:buried")), true);
  assert.equal(matchesCardSearch(entry({ lastBuriedAt: "2026-11-05T09:00:00.000Z", lastUnburiedAt: "2026-11-05T10:00:00.000Z" }), search("is:buried")), false, "wieder hervorgeholt");
  assert.equal(matchesCardSearch(entry({ lastBuriedAt: "2026-11-05T09:00:00.000Z", lastUnburiedAt: "2026-11-04T10:00:00.000Z" }), search("is:buried")), true);
  assert.equal(matchesCardSearch(entry({ lastBuriedAt: "2026-11-05T03:00:00.000Z" }), search("is:buried")), false, "gestern zurückgestellt gilt heute nicht mehr");
});

test("is:duplicate prüft die Duplikat-Inhalte des Kontos und gilt ohne sie für keine Karte", () => {
  const duplicates = new Set(["note-a"]);
  assert.deepEqual(parseCardSearchQuery("-is:Duplicate").terms, [{ kind: "duplicate", negated: true }]);
  assert.equal(searchesDuplicates(parseCardSearchQuery("tag:a or is:duplicate")), true);
  assert.equal(searchesDuplicates(parseCardSearchQuery("is:due")), false);
  assert.equal(searchesDuplicates(parseCardSearchQuery("-is:duplicate")), true, "auch das Ausschließen braucht die Duplikat-Inhalte");
  assert.equal(findsOnlyDuplicates(parseCardSearchQuery("herz is:duplicate")), true);
  assert.equal(findsOnlyDuplicates(parseCardSearchQuery("tag:a or is:duplicate")), false, "eine Oder-Gruppe findet auch Nicht-Duplikate");
  assert.equal(findsOnlyDuplicates(parseCardSearchQuery("-is:duplicate")), false);
  assert.equal(matchesCardSearch(entry(), parseCardSearchQuery("is:duplicate"), duplicates), true);
  assert.equal(matchesCardSearch(entry({ noteId: "note-b" }), parseCardSearchQuery("is:duplicate"), duplicates), false);
  assert.equal(matchesCardSearch(entry({ noteId: "note-b" }), parseCardSearchQuery("-is:duplicate"), duplicates), true);
  assert.equal(matchesCardSearch(entry(), parseCardSearchQuery("is:duplicate")), false, "die Cloud kennt keine Duplikate");
});

test("or, Klammern, Verneinung und Phrasen werden zu Klauseln, von denen alle zutreffen müssen (KV2d)", () => {
  const search = (query: string, context: CardSearchContext = TODAY) => parseCardSearchQuery(query, context);
  assert.deepEqual(search("(flag:1 or flag:2) herz -(tag:a or tag:b)"), {
    text: "herz",
    terms: [
      { kind: "any", terms: [{ kind: "flag", value: 1, negated: false }, { kind: "flag", value: 2, negated: false }], negated: false },
      { kind: "tag", value: "a", negated: true },
      { kind: "tag", value: "b", negated: true },
    ],
  });
  assert.deepEqual(search("-(is:new tag:x)").terms, [{ kind: "any", terms: [{ kind: "state", value: "new", negated: true }, { kind: "tag", value: "x", negated: true }], negated: false }], "nicht beides zugleich");
  assert.deepEqual(search("(herz lunge) or niere").terms.map((clause) => clause.kind === "any" ? clause.terms.map((term) => (term as { value: string }).value) : []), [["herz", "niere"], ["lunge", "niere"]]);
  assert.deepEqual(search('"herz und lunge" -"vena cava"'), { text: "herz und lunge", terms: [{ kind: "text", value: "vena cava", negated: true }] });
  const deckContext = { ...TODAY, deckMatches: { "anatomie 1": ["deck-a"] } };
  for (const query of ['"deck:Anatomie 1"', 'deck:"Anatomie 1"']) {
    assert.deepEqual(search(query, deckContext).terms, [{ kind: "deck", ids: ["deck-a"], negated: false }], query);
  }
  assert.equal(search("herz OR lunge and niere").terms.length, 2, "or bindet schwächer als das Nebeneinander: (herz or lunge) (herz or niere); and ist erlaubt");

  const card = entry({ ankiFlag: 2, tagKeys: ["c"], normalizedSearchText: "das herz und die lunge" });
  assert.equal(matchesCardSearch(card, search("(flag:1 or flag:2) herz -(tag:a or tag:b)")), true);
  assert.equal(matchesCardSearch(card, search("(flag:1 or flag:3) herz")), false);
  assert.equal(matchesCardSearch(card, search("niere or lunge")), true);
  assert.equal(matchesCardSearch(card, search('"herz die"')), false, "eine Phrase gilt am Stück");
  const tooNested = Array.from({ length: 12 }, (_, index) => `(a${index} b${index})`).join(" or ");
  assert.equal(matchesCardSearch(card, search(tooNested)), false, "eine zu verschachtelte Suche trifft nichts");
  assert.deepEqual(unsupportedCardSearchTerms("(prop:r>3 or herz) -is:buried"), ["prop:r>3"]);
});

test("Menü und Suchfeld schreiben Gruppen einer Kategorie und lassen freie Kombinationen im Feld (KV2d)", () => {
  const flags = ["flag:1", "flag:2", "flag:3"];
  let query = withCardSearchTermState("herz flag:1", "flag:2", "in", flags);
  assert.equal(query, "herz (flag:1 or flag:2)");
  assert.equal(cardSearchTermState(query, "flag:2"), "in");
  query = withCardSearchTermState(query, "flag:3", "in", flags);
  assert.equal(query, "herz (flag:1 or flag:2 or flag:3)");
  assert.equal(withCardSearchTermState(query, "flag:1", "", flags), "herz (flag:2 or flag:3)");
  assert.equal(withCardSearchTermState("herz (flag:1 or flag:2)", "flag:1", "out", flags), "herz flag:2 -flag:1");
  assert.equal(withCardSearchTermState("flag:1", "is:new", "in"), "flag:1 is:new", "ohne Geschwister bleibt es beim Nebeneinander");
  assert.deepEqual(cardSearchTerms("herz (flag:1 or flag:2) -tag:x"), ["(flag:1 or flag:2)", "-tag:x"]);
  assert.deepEqual(cardSearchGroupMembers("(flag:1 or flag:2)"), { members: ["flag:1", "flag:2"], negated: false });
  assert.equal(cardSearchGroupMembers("(herz or lunge)"), null, "nur Gruppen aus Begriffen sind Menügruppen");
  assert.equal(withoutCardSearchItem("herz (flag:1 or flag:2) tag:x", "(flag:1 or flag:2)"), "herz tag:x");
  assert.deepEqual(withCardSearchText("", "herz or tag:x "), { query: "herz or tag:x", input: "herz or tag:x " }, "mit or bleibt alles im Feld");
  assert.deepEqual(withCardSearchText("", "(flag:1 or flag:2) herz"), { query: "(flag:1 or flag:2) herz", input: "herz" }, "eine fertige Gruppe wird ein Filter");
  assert.equal(cardSearchText('herz "deck:Anatomie 1" (lunge'), "herz (lunge", "eine offene Klammer bleibt Text, bis sie geschlossen ist");
});

test("Abfrage hin und zurück: Filter und Text ergeben zusammen dieselbe Suche, ein Begriff aus und wieder an auch", () => {
  const sorted = ({ text, terms }: ReturnType<typeof parseCardSearchQuery>) => ({ text, terms: terms.map((clause) => JSON.stringify(clause)).sort() });
  const same = (left: string, right: string, message: string) => assert.deepEqual(sorted(parseCardSearchQuery(left, TODAY)), sorted(parseCardSearchQuery(right, TODAY)), message);
  for (const query of ['herz (flag:1 or flag:2) -tag:x "vena cava"', "-(is:new tag:x) lunge did:a ursprung:scaleni", 'herz -did:a ((did:b or did:c) is:due) "deck:Anatomie 1" prop:r>3', "herz ) is:new (lunge"]) {
    same([...cardSearchTerms(query), cardSearchText(query)].join(" "), query, query);
    for (const term of cardSearchTerms(query).filter((source) => cardSearchTermState(query, source) === "in")) {
      same(withCardSearchTermState(withCardSearchTermState(query, term, ""), term, "in"), query, `${query} ohne und mit ${term}`);
    }
  }
});

test("der Zustand vieler Begriffe stimmt mit dem einzeln gesuchten überein", () => {
  const same = (left: string, right: string) => left.toLocaleLowerCase("und") === right.toLocaleLowerCase("und");
  /** Durchläuft die Suche für jeden Begriff neu; die erste passende Stelle entscheidet. */
  const single = (query: string, term: string) => {
    for (const source of cardSearchTerms(query)) {
      const group = cardSearchGroupMembers(source);
      if (!group && same(source, term)) return "in";
      if (!group && same(source, `-${term}`)) return "out";
      if (group && !group.negated && group.members.some((member) => same(member, term))) return "in";
    }
    return "";
  };
  const terms = ["tag:Herz", "tag:herz::klappen", "-tag:herz", "tag:\"a(b)\"", "tag:a(b)", "flag:1", "flag:2", "is:due", "did:Deck-1", "tag:ΑΣ", "herz"];
  const queries = [
    "", "herz", "TAG:HERZ", "-tag:herz", "tag:herz -tag:herz", "-tag:herz tag:herz", "(tag:Herz or flag:1)", "-(tag:Herz or flag:1)", "(tag:herz or flag:1) -flag:1 -flag:2",
    "(tag:herz flag:1)", "(tag:herz or (flag:1 or flag:2))", "(tag:herz or flag:1", "tag:\"a(b)\" is:due", "-tag:\"A(B)\"", "tag:ας or is:due", "did:deck-1 --tag:herz", "tag:herz) flag:2",
  ];
  for (const query of queries) {
    const stateOf = cardSearchTermStates(query);
    for (const term of terms) {
      assert.equal(stateOf(term), single(query, term), `${term} in ${query}`);
      assert.equal(cardSearchTermState(query, term), single(query, term));
    }
  }
});

/** Tags mit Zeichen und Namen, die in der Suchsprache etwas anderes bedeuten. */
const SPECIAL_TAGS = [
  'a"b', '"a"', 'a"', 'a""b', "none", "None", "None::x", "leech", "Marked", "a(b)", "a\\b", "a\\", "\\none", "\\\\none", 'a\\"b', 'a\\\\"b', 'x(a"b)', 'x(b)\\', 'x(b)\\"',
  "-minus", "or", "and", "x:y", "ab", "b", "\\frac{a}{b}",
];
const taggedEntry = (tag: string | null) => entry({ tagKeys: tag === null ? [] : tagSearchKeys([tag]), leeched: false, marked: false });
const tagHits = (search: Parameters<typeof parseCardSearchQuery>[0]) => {
  const parsed = parseCardSearchQuery(search);
  return [...SPECIAL_TAGS, null].filter((tag) => matchesCardSearch(taggedEntry(tag), parsed));
};
/** Das Tag selbst und seine Untertags, ohne Rücksicht auf die Schreibung. */
const covered = (...tags: string[]) => SPECIAL_TAGS.filter((candidate) => tags.some((tag) => `${candidate.toLowerCase()}::`.startsWith(`${tag.toLowerCase()}::`)));

test("jedes Tag findet über seinen Suchbegriff genau sich und seine Untertags", () => {
  for (const tag of SPECIAL_TAGS) {
    const term = tagSearchTerm(tag);
    assert.deepEqual(parseCardSearchQuery(term), { text: "", terms: [{ kind: "tag", value: tag.toLowerCase(), negated: false }] }, term);
    assert.deepEqual(tagHits(term), covered(tag), term);
    assert.deepEqual(parseCardSearchQuery(`-${term} herz`).terms, [{ kind: "tag", value: tag.toLowerCase(), negated: true }], term);
    assert.deepEqual(tagHits(anyTagSearch([tag])), covered(tag), tag);
    for (const other of SPECIAL_TAGS) {
      assert.deepEqual(tagHits(`${term} or ${tagSearchTerm(other)}`), covered(tag, other), `${tag} oder ${other}`);
      assert.deepEqual(tagHits(anyTagSearch([tag, other])), covered(tag, other), `${tag}, ${other}`);
    }
  }
  assert.deepEqual([...["Herz", 'a"b', "none", "a(b)", "a\\b"].map(tagSearchTerm)], ["tag:Herz", 'tag:a\\"b', "tag:\\none", 'tag:"a(b)"', "tag:a\\b"]);
  assert.deepEqual(tagHits(anyTagSearch([])), [], "ohne Tags kein Treffer");
});

test("Notiztypen mit Klammern, Anführungszeichen und mehreren Leerzeichen sind über ihren Begriff zu finden", () => {
  const names = ["Basic", "Basic (optional reversed card)", "Basic (and reversed card)", 'Lücke "neu"', "Zwei  Leerzeichen", "Ende\\", "Ende (x)\\"];
  const noteTypeHits = (query: string) => {
    const noteTypeMatches = Object.fromEntries(cardSearchContextTerms(query).noteTypeNames.map((pattern) => [pattern, names.filter((name) => namePatternMatches(pattern, name))]));
    const search = parseCardSearchQuery(query, { todayStart: 0, noteTypeMatches });
    return names.filter((name) => matchesCardSearch(entry({ noteTypeId: name }), search));
  };
  for (const name of names) {
    assert.deepEqual(noteTypeHits(noteTypeSearchTerm(name)), [name], name);
    assert.deepEqual(noteTypeHits(`-${noteTypeSearchTerm(name)}`), names.filter((other) => other !== name), name);
  }
  assert.deepEqual(noteTypeHits(`${noteTypeSearchTerm(names[1])} or ${noteTypeSearchTerm(names[2])}`), [names[1], names[2]]);
  assert.equal(noteTypeSearchTerm("CoRe Lückentext"), "note:CoRe_Lückentext", "gespeicherte Suchen bleiben gültig");
});

test("tag:none, tag:leech und tag:marked bleiben Zustände, in jeder Schreibung", () => {
  for (const query of ["tag:none", "tag:None", 'tag:"none"', '"tag:NONE"']) assert.deepEqual(tagHits(query), [null], query);
  assert.deepEqual(["tag:leech", "tag:Marked"].map((query) => parseCardSearchQuery(query).terms), [[{ kind: "leech", negated: false }], [{ kind: "marked", negated: false }]]);
  assert.deepEqual(cardSearchConflicts("tag:none tag:\\none"), [["tag:none", "tag:\\none"]]);
});

test("Backslashes zählen nur direkt vor einem Anführungszeichen", () => {
  const text = (query: string) => parseCardSearchQuery(query).text;
  assert.equal(text('"er sagt \\"ja\\" dazu"'), 'er sagt "ja" dazu');
  assert.equal(text('"ende\\\\" kurz'), "ende\\", "zwei Backslashes sind einer, das Anführungszeichen schließt");
  for (const plain of ["\\frac{a}{b}", "a\\\\b", "\\", "x\\", "\\\\"]) assert.equal(text(plain), plain, "ohne Anführungszeichen unverändert");
  assert.equal(text('"\\alpha \\\\ beta"'), "\\alpha \\\\ beta");
  assert.deepEqual(parseCardSearchQuery('tag:a"b').terms, [{ kind: "tag", value: "ab", negated: false }], "ohne Backslash klammert das Zeichen wie bisher");
  assert.deepEqual(parseCardSearchQuery('feld:a\\"b').terms, [{ kind: "field", name: "feld", value: 'a"b', negated: false }]);
});

test("Begriffe solcher Tags lassen sich setzen, tippen, gruppieren und entfernen", () => {
  const terms = SPECIAL_TAGS.filter((tag) => tag !== "None").map(tagSearchTerm);
  for (const term of terms) {
    for (const start of ["", "herz", "flag:1 -is:new"]) {
      for (const state of ["in", "out"] as const) {
        const query = withCardSearchTermState(start, term, state);
        assert.equal(cardSearchTermState(query, term), state, query);
        assert.equal(withCardSearchTermState(query, term, ""), start, query);
      }
    }
    const group = withCardSearchTermState(withCardSearchTermState("herz", "tag:Lunge", "in", ["tag:Lunge", term]), term, "in", ["tag:Lunge", term]);
    assert.deepEqual(cardSearchGroupMembers(cardSearchTerms(group)[0]), { members: ["tag:Lunge", term], negated: false }, group);
    let typed = { query: "", input: "" };
    for (const character of `${term} herz`) typed = withCardSearchText(typed.query, typed.input + character, typed.input);
    assert.deepEqual(typed, { query: `${term} herz`, input: "herz" }, term);
  }
  const all = terms.reduce((query, term) => withCardSearchTermState(query, term, "in", terms), "");
  assert.deepEqual(cardSearchGroupMembers(all)?.members, terms);
  assert.deepEqual(tagHits(all), SPECIAL_TAGS);
});
