import { expect, test, type BrowserContext } from "@playwright/test";

const ROW_BYTES = 200_000;
/** Twice the page cache of `replicaSqlite.ts`, so SQLite writes to the file before the transaction ends. */
const ROWS = 640;
const CONFIRMED = 5_000;

/** Runs the app's database module; the page passes its requests on. */
const WORKER = `
  if (location.search) delete FileSystemFileHandle.prototype.createSyncAccessHandle;
  const opening = import("/src/replicaSqlite.ts").then(({ openReplicaDatabase }) => openReplicaDatabase("crash.db"));
  const operations = {
    open: async () => { await opening; },
    create: async () => (await opening).write(async (session) => {
      await session.all("CREATE TABLE confirmed (id INTEGER PRIMARY KEY, body TEXT)");
      await session.all("CREATE TABLE filler (body BLOB)");
      await session.run("INSERT INTO confirmed (body) VALUES (?)", Array.from({ length: ${CONFIRMED} }, () => ["bestätigt"]));
    }),
    add: async (body) => (await opening).write((session) => session.run("INSERT INTO confirmed (body) VALUES (?)", [[body]])),
    interrupt: () => new Promise((halfway, failed) => {
      opening.then((database) => database.write(async (session) => {
        await session.all("UPDATE confirmed SET body = 'halb'");
        for (let index = 0; index < ${ROWS}; index += 1) await session.run("INSERT INTO filler (body) VALUES (randomblob(?))", [[${ROW_BYTES}]]);
        halfway();
        await new Promise(() => {});
      })).catch(failed);
    }),
    check: async () => (await opening).read(async (session) => ({
      integrity: (await session.all("PRAGMA integrity_check")).flat(),
      confirmed: await session.all("SELECT body, count(*) FROM confirmed GROUP BY body ORDER BY body"),
      filler: (await session.all("SELECT count(*) FROM filler")).flat(),
    })),
  };
  onmessage = ({ data: [operation, value] }) => operations[operation](value).then((result) => postMessage({ result }), (error) => postMessage({ error: String(error) }));
`;

/** A tab with its own connection to one database file; a private Safari window has no site files. */
async function openTab(context: BrowserContext, { siteFiles = true } = {}) {
  const page = await context.newPage();
  await page.goto("/replica-crash.html");
  await page.evaluate((url) => {
    const worker = new Worker(url, { type: "module" });
    Object.assign(globalThis, {
      ask: (...request: unknown[]) => new Promise((resolve, reject) => {
        worker.onerror = (event) => reject(new Error(event.message || "Der Worker startet nicht."));
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.result);
        worker.postMessage(request);
      }),
    });
  }, siteFiles ? "/replica-crash.js" : "/replica-crash.js?ohne-dateien");
  return {
    page,
    ask: (...request: unknown[]) => page.evaluate((values) => (globalThis as unknown as { ask(...input: unknown[]): Promise<unknown> }).ask(...values), request),
    /** Bytes of the database file and its journal. */
    fileSizes: () => page.evaluate(async () => {
      const directory = await navigator.storage.getDirectory();
      const size = async (name: string) => (await (await directory.getFileHandle(name)).getFile()).size;
      return { database: await size("crash.db"), journal: await size("crash.db-journal") };
    }),
  };
}

test.beforeEach(async ({ context }) => {
  await context.route("**/replica-crash.html", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Replica</title>" }));
  await context.route("**/replica-crash.js*", (route) => route.fulfill({ contentType: "text/javascript", body: WORKER }));
});

test("ein Tab, der mitten in einer großen Transaktion endet, hinterlässt den anderen eine heile Datenbank", async ({ context }) => {
  test.setTimeout(120_000);
  // Open before the crash and without cached pages, so it reads the file and has to find the other tab's journal.
  const surviving = await openTab(context);
  await surviving.ask("open");
  const dying = await openTab(context);
  await dying.ask("create");
  await dying.ask("interrupt");
  const sizes = await surviving.fileSizes();
  expect(sizes.database, "die Transaktion muss schon in der Datei stehen").toBeGreaterThan(1_000_000);
  expect(sizes.journal).toBeGreaterThan(0);
  await dying.page.close();

  expect(await surviving.ask("check")).toEqual({ integrity: ["ok"], confirmed: [["bestätigt", CONFIRMED]], filler: [0] });
  await surviving.ask("add", "danach");
  const reopened = await openTab(context);
  await reopened.ask("open");
  expect(await reopened.ask("check")).toEqual({ integrity: ["ok"], confirmed: [["bestätigt", CONFIRMED], ["danach", 1]], filler: [0] });
});

test("ohne Dateispeicher (privates Safari-Fenster) teilen sich zwei Tabs die Datenbank in IndexedDB", async ({ context }) => {
  const first = await openTab(context, { siteFiles: false });
  await first.ask("create");
  const second = await openTab(context, { siteFiles: false });
  await second.ask("add", "danach");
  const expected = { integrity: ["ok"], confirmed: [["bestätigt", CONFIRMED], ["danach", 1]], filler: [0] };
  expect(await first.ask("check")).toEqual(expected);
  await first.page.close();
  await second.page.reload();
  const reopened = await openTab(context, { siteFiles: false });
  expect(await reopened.ask("check")).toEqual(expected);
});
