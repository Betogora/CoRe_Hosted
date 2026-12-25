import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import { readActiveAccountState, resetToFreshLocalState } from "./support/appState.ts";
import { loadE2EEnvironment } from "./support/e2eEnvironment.ts";

const run = promisify(execFile);
const fixturePath = path.join(process.cwd(), "test-results", "e2e-media.apkg");

test.beforeAll(async () => {
  await mkdir(path.dirname(fixturePath), { recursive: true });
  await run("python", [
    path.join(process.cwd(), "scripts", "create_world_capitals_apkg.py"),
    "--benchmark-output", fixturePath,
    "--benchmark-repeat", "1",
    "--benchmark-media-count", "1",
    "--benchmark-item-count", "1",
  ]);
});

test("@beta-core @hosted-core APKG-Medium wird nach dem Deck-Commit cloudbestätigt und als Signed URL gerendert", async ({ page }) => {
  test.setTimeout(180_000);
  await resetToFreshLocalState(page);

  const mainMenu = page.getByRole("navigation", { name: /Hauptmen/ });
  await mainMenu.getByRole("button", { name: "Erstellen" }).click();
  await page.getByRole("button", { name: /Import/ }).click();
  await page.locator('input[type="file"][accept=".apkg,.colpkg,.txt,.csv,.tsv"]').setInputFiles(fixturePath);
  await expect(page.getByRole("button", { name: "Import übernehmen" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("apkg-metrics").getByText("Medien", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Import übernehmen" }).click();
  await expect(page.getByRole("heading", { name: "Import erfolgreich" })).toBeVisible({ timeout: 60_000 });

  const state = await readActiveAccountState(page);
  const importedDeck = state.decks.find((deck: any) =>
    deck.source === "anki-apkg" && deck.cards?.some((card: any) => Object.keys(card.note?.media ?? {}).length > 0),
  );
  expect(importedDeck).toBeTruthy();
  const mediaCard = importedDeck.cards.find((card: any) => Object.keys(card.note?.media ?? {}).length > 0);
  const mediaSha1s = [...new Set(Object.values(mediaCard.note.media) as string[])];

  const environment = loadE2EEnvironment();
  const client = createClient(environment.supabaseUrl, environment.publishableKey, {
    global: { headers: CORE_API_HEADERS },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const login = await client.auth.signInWithPassword({ email: environment.email, password: environment.password });
  if (login.error || !login.data.user) throw login.error ?? new Error("E2E-Medienaccount fehlt.");
  try {
    // The import reports success once the cards are stored locally; the media upload follows in the background.
    await expect.poll(async () => {
      const { data, error } = await client.from("media_files").select("storage_path, sha1").eq("user_id", login.data.user!.id).in("sha1", mediaSha1s);
      if (error) throw error;
      return (data ?? []).filter((row) => row.storage_path === `${login.data.user!.id}/${row.sha1}`).map((row) => row.sha1).sort();
    }, { timeout: 60_000 }).toEqual([...mediaSha1s].sort());
  } finally {
    await client.auth.signOut({ scope: "local" }).catch(() => undefined);
    client.auth.dispose?.();
  }

  await page.goto(`/kartenstapel?deck=${encodeURIComponent(importedDeck.id)}&content=1&tab=cards`);
  await page.getByTestId(`deck-card-${mediaCard.id}`).click();
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  const preview = page.getByTestId("card-live-preview");
  await expect(preview.frameLocator('iframe[title="Frage"]').locator("img").first()).toHaveAttribute("src", /^blob:/, { timeout: 20_000 });
});
