import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cloudAccountExists, deleteCloudAccount } from "#data/accountDeletion.ts";
import { exportAccount } from "#data/accountExport.ts";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import type { Database } from "#data/database.types.ts";
import { createBasicNote, createCoreDeck } from "#core/coreModel.ts";
import { createCoreRepository } from "#core/coreRepository.ts";
import type { ReviewEvent } from "#core/coreTypes.ts";
import { readZipArchive } from "#core/zipReader.ts";
import { isLocalSupabaseUrl } from "../../scripts/localE2EEnvironment.ts";
import { seedAccountState } from "../support/seedAccountState.ts";

const TABLES = [
  "profiles", "decks", "notes", "note_sources", "note_type_sources", "cards", "card_variants", "review_events", "deck_study_summaries", "review_statistics_daily",
  "media_files", "note_media", "sync_devices", "sync_conflicts", "learning_summaries", "learning_mind_maps", "learning_quizzes",
] as const;
const BUCKETS = ["core-media", "learning-mind-map-images"];

function environment(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} fehlt für den lokalen Löschtest.`);
  return value;
}

test("ein Datenabruf enthält alles, eine Kontolöschung hinterlässt keine Zeile und keine Datei, auch nicht über ein zweites Gerät, und lässt andere Konten unberührt", async () => {
  const url = environment("VITE_SUPABASE_URL");
  assert.equal(isLocalSupabaseUrl(url), true, "Der Test darf nur gegen lokales Supabase laufen.");
  const connect = (key: string, headers = {}) => createClient<Database>(url, key, { global: { headers }, auth: { persistSession: false, autoRefreshToken: false } });
  const admin = connect(environment("SUPABASE_SECRET_KEY"));
  const password = "Loeschtest-lokal-2026!";
  const openAccount = async (name: string) => {
    const email = `loeschung-${name}-${randomUUID()}@core.local`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error) throw created.error;
    const client = connect(environment("VITE_SUPABASE_PUBLISHABLE_KEY"), CORE_API_HEADERS);
    const signedIn = await client.auth.signInWithPassword({ email, password });
    if (signedIn.error) throw signedIn.error;
    const deviceId = randomUUID();
    const deck = createCoreDeck({ name: "Löschtest", source: "manual" });
    const { note, cards } = createBasicNote(deck.id, "Frage", "Antwort", { createdAt: "2026-12-20T10:00:00.000Z" });
    const event: ReviewEvent = {
      id: randomUUID(), userId: created.data.user.id, deckId: deck.id, cardId: cards[0].id, variantId: null, rating: "good", answeredAt: "2026-12-21T10:00:00.000Z",
      responseTimeMs: 1_000, schedulerBefore: null, schedulerAfter: null, flags: {}, createdAt: "2026-12-21T10:00:00.000Z",
    };
    await seedAccountState(client, { ...createCoreRepository().getState(), decks: [{ ...deck, cards, reviewEvents: [event] }], notes: [note] }, deviceId);
    for (const bucket of BUCKETS) {
      const { error } = await client.storage.from(bucket).upload(`${created.data.user.id}/${"a".repeat(40)}`, new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), { contentType: "image/png" });
      if (error) throw error;
    }
    const media = await client.from("media_files").insert([["a", "Karte: Frage.png"], ["b", "verloren.png"]].map(([digit, name]) => ({
      user_id: created.data.user.id, sha1: digit.repeat(40), original_name: name, mime_type: "image/png", size: 3, storage_path: `${created.data.user.id}/${digit.repeat(40)}`,
    })));
    if (media.error) throw media.error;
    return { id: created.data.user.id, email, client };
  };
  const rowsOf = async (userId: string) => Object.fromEntries(await Promise.all(TABLES.map(async (table) => {
    const { count, error } = await (admin as SupabaseClient).from(table).select("*", { count: "exact", head: true }).eq(table === "profiles" ? "id" : "user_id", userId);
    if (error) throw error;
    return [table, count];
  })));
  const filesOf = async (userId: string) => (await Promise.all(BUCKETS.map(async (bucket) => (await admin.storage.from(bucket).list(userId)).data?.length))).join();

  const leaving = await openAccount("geht");
  const staying = await openAccount("bleibt");
  try {
    const before = await rowsOf(leaving.id);
    assert.ok(before.cards && before.review_events && before.profiles, "das Konto hat Zeilen, die verschwinden können");
    assert.equal(await filesOf(leaving.id), "1,1");
    const untouched = await rowsOf(staying.id);

    const { file, missingMedia } = await exportAccount(leaving.client, leaving.id, { localMedia: async () => new Map(), onProgress: () => undefined, signal: new AbortController().signal });
    const archive = await readZipArchive(file), read = (name: string) => archive.getEntry(name)!.readBytes();
    const rowsIn = async (name: string) => JSON.parse(new TextDecoder().decode(await read(`Daten/${name}.json`))) as Record<string, unknown>[];
    assert.deepEqual([(await rowsIn("Karten")).length, (await rowsIn("Bewertungen"))[0].rating, (await rowsIn("Profil"))[0].email], [before.cards, "good", leaving.email]);
    assert.deepEqual([...await read("Medien/Karte_ Frage.png")], [1, 2, 3]);
    assert.deepEqual([...await read(`Mindmap-Bilder/${"a".repeat(40)}.png`)], [1, 2, 3]);
    assert.equal(missingMedia, 1, "eine in der Cloud fehlende Datei hält den Abruf nicht auf");

    const otherDevice = connect(environment("VITE_SUPABASE_PUBLISHABLE_KEY"), CORE_API_HEADERS);
    await otherDevice.auth.signInWithPassword({ email: leaving.email, password });
    await assert.rejects(deleteCloudAccount(leaving.client, leaving.email, { password: "falsches Passwort" }));
    assert.equal((await otherDevice.rpc("delete_own_account")).error?.code, "55006", "vor den Dateien geht das Konto nicht");
    assert.deepEqual(await rowsOf(leaving.id), before);

    await deleteCloudAccount(leaving.client, leaving.email, { password });

    assert.deepEqual(Object.entries(await rowsOf(leaving.id)).filter(([, count]) => count), []);
    assert.equal(await filesOf(leaving.id), "0,0");
    assert.ok((await otherDevice.storage.from(BUCKETS[0]).upload(`${leaving.id}/${"b".repeat(40)}`, new Blob([new Uint8Array([1])]))).error, "ein noch gültiges Token legt nichts mehr ab");
    const signedOut = connect(environment("VITE_SUPABASE_PUBLISHABLE_KEY"));
    assert.deepEqual([await cloudAccountExists(signedOut, leaving.id), await cloudAccountExists(signedOut, staying.id)], [false, true]);
    assert.deepEqual(await rowsOf(staying.id), untouched);
    assert.equal(await filesOf(staying.id), "1,1");
  } finally {
    await deleteCloudAccount(staying.client, staying.email, { password });
  }
});
