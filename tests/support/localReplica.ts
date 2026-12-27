import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { MessageChannel } from "node:worker_threads";
import { normalizeCoreDeck } from "#core/coreModel.ts";
import { createCoreRepository } from "#core/coreRepository.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { withGlobalSchedulerPreferences } from "#core/deckSettings.ts";
import { normalizeUiPreferences } from "#core/uiPreferences.ts";
import { readImportGraph, serveImportGraph, type ImportGraphStreams } from "#data/replica/importGraphPort.ts";
import { createReplicaRepository, type ReplicaConnection } from "#data/replica/replicaRepository.ts";
import { createReplicaStore, type ReplicaMessage } from "#data/replica/replicaStore.ts";
import { createSqlQueue, runTransaction, type SqlDatabase, type SqlRow, type SqlSession } from "#data/replica/sqlDatabase.ts";
import { createWorkspaceHydrationService, type WorkspaceHydrationService } from "#data/workspaceHydrationService.ts";
import type { ImportGraph, ImportGraphPort, WorkspaceRepository } from "#data/workspaceRepository.ts";

/** The account's database file on one device, shared by its tabs. */
interface AccountFile {
  sqlite: DatabaseSync;
  session: SqlSession;
  database: SqlDatabase;
  tabs: Set<(message: ReplicaMessage) => void>;
  exclusive: ReturnType<typeof createSqlQueue>;
}

export type TestDevice = Map<string, AccountFile>;

export const createTestDevice = (): TestDevice => new Map();
const sharedDevice = createTestDevice();

export function accountFile(userId: string, device = sharedDevice): AccountFile {
  const known = device.get(userId);
  if (known) return known;
  const sqlite = new DatabaseSync(":memory:");
  const statements = new Map<string, ReturnType<DatabaseSync["prepare"]>>();
  const prepare = (sql: string) => {
    const known = statements.get(sql);
    if (known) return known;
    const statement = sqlite.prepare(sql);
    (statement as unknown as { setReturnArrays(enabled: boolean): void }).setReturnArrays(true);
    statements.set(sql, statement);
    return statement;
  };
  const session: SqlSession = {
    async all(sql, params = []) { return prepare(sql).all(...params as SQLInputValue[]) as unknown as SqlRow[]; },
    async run(sql, rows) { for (const row of rows) prepare(sql).run(...row as SQLInputValue[]); },
  };
  const queue = createSqlQueue();
  const file: AccountFile = {
    sqlite,
    session,
    database: { read: (work) => queue(() => runTransaction(session, "read", work)), write: (work) => queue(() => runTransaction(session, "write", work)), isAwaited: queue.isAwaited, close: async () => {} },
    tabs: new Set(),
    exclusive: createSqlQueue(),
  };
  device.set(userId, file);
  return file;
}

/** One tab: every value passes a structured clone, as it does between the app and its worker. */
export function connectReplica({ userId, initialState, device }: { userId: string; initialState: WorkspaceState; device?: TestDevice }): ReplicaConnection {
  const file = accountFile(userId, device);
  let listener: Parameters<ReplicaConnection["onDelta"]>[0] = () => {};
  const store = createReplicaStore({
    database: file.database,
    userId,
    publish(message) {
      listener(structuredClone(message.delta), false);
      for (const tab of file.tabs) if (tab !== heard) tab(structuredClone(message));
    },
  });
  const heard = (message: ReplicaMessage) => {
    store.changedElsewhere(message);
    listener(message.delta, true);
  };
  file.tabs.add(heard);
  return {
    open: async () => structuredClone(await store.open(structuredClone(initialState))),
    call: async (operation, ...args) => structuredClone(await (store.operations[operation] as (...values: unknown[]) => Promise<any>)(...structuredClone(args))),
    async importGraph(graph, settings, { onMedia = async () => {}, onCommittedCards = () => {} }) {
      const { port1, port2 } = new MessageChannel();
      const reader = readImportGraph(port1 as unknown as ImportGraphPort);
      const serving = graph.serve(port2 as unknown as ImportGraphPort, onMedia);
      serving.catch((error) => reader.cancel(error));
      const result = await store.commitImport(reader.chunks, structuredClone(settings), onCommittedCards);
      return structuredClone(result);
    },
    onDelta(next) { listener = next; },
    exclusive: file.exclusive,
    close: () => { file.tabs.delete(heard); },
  };
}

/** Fills what a test leaves out of its state. */
function completeState(state: WorkspaceState): WorkspaceState {
  return {
    ...state,
    profile: withGlobalSchedulerPreferences({ ...createCoreRepository().getState().profile, ...state.profile, uiPreferences: normalizeUiPreferences(state.profile.uiPreferences) }),
    decks: state.decks.map(normalizeCoreDeck),
  };
}

/** The production repository on an in-memory SQLite database with the same SQL as in the browser. */
export const openTestRepository = ({ userId, initialState, device }: { userId: string; initialState: WorkspaceState; device?: TestDevice }) => (
  createReplicaRepository({ userId, connection: connectReplica({ userId, initialState: completeState(initialState), device }) })
);

export function createTestImportGraph(counts: Partial<Omit<ImportGraph, "serve" | "dispose">>, chunks: () => ImportGraphStreams["chunks"], media: ImportGraphStreams["media"] = []): ImportGraph {
  return {
    deckCount: 0, noteCount: 0, cardCount: 0, reviewEventCount: 0, mediaCount: 0, ankiGuids: [], ...counts,
    serve: (port, saveMedia) => serveImportGraph(port, { chunks: chunks(), media }, saveMedia),
    dispose() {},
  };
}

/** The cloud holds nothing beyond this repository, so its answers stand in for the cloud's. */
export const localHydration = (repository: WorkspaceRepository): WorkspaceHydrationService => ({
  ...createWorkspaceHydrationService({ client: null, repository, mediaStore: () => null }),
  listCardIds: ({ deckIds }) => repository.listCardIds(deckIds),
  loadNoteGraph: async (noteId) => (await repository.loadNoteGraph(noteId))!,
  openCards: repository.loadCardBodies,
  prepareReimport: async () => ({ notes: [], cards: [], noteTypeSources: [] }),
  prepareStudyWindow: async (deckIds, options) => ({ ...await repository.loadReviewSession(deckIds, { ...options, limit: 50 }), bufferSize: 50 }),
  queryCardPage: async (request) => ({ ...await repository.listCardPage(request.deckIds ?? request.deckId, request), limitedToLocalCatalog: false }),
});
