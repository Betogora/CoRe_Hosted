export type SqlValue = string | number | null;
export type SqlRow = SqlValue[];

export interface SqlSession {
  all(sql: string, params?: readonly SqlValue[]): Promise<SqlRow[]>;
  /** Runs one statement for every row of parameters. */
  run(sql: string, rows: readonly (readonly SqlValue[])[]): Promise<void>;
}

/**
 * One connection to the account's file. Calls run one after another in the order they were made, so a read sees every
 * write requested before it. Each is one transaction: a read sees no half of another tab's write, and a failed write
 * leaves nothing behind.
 */
export interface SqlDatabase {
  read<T>(work: (session: SqlSession) => Promise<T>): Promise<T>;
  write<T>(work: (session: SqlSession) => Promise<T>): Promise<T>;
  /** Whether another call waits behind the running one; long work ends its transaction then and goes on after it. */
  isAwaited(): Promise<boolean>;
  close(): Promise<void>;
}

/** The device cannot keep changes at the moment; its message is meant for the user. */
export class LocalStorageError extends Error {
  override name = "LocalStorageError";
}

/** Raised by the platform's database when the device has no room left. */
export class StorageFullError extends LocalStorageError {
  override name = "StorageFullError";
  constructor() {
    super("Auf diesem Gerät ist kein Speicherplatz mehr frei. Gib Speicher frei und versuche es erneut.");
  }
}

/** Runs `work` calls one after another; the connection knows only one transaction at a time. */
export function createSqlQueue() {
  let last: Promise<unknown> = Promise.resolve();
  let open = 0;
  const run = <T>(work: () => Promise<T>): Promise<T> => {
    open += 1;
    const result = last.then(work);
    last = result.catch(() => undefined).then(() => { open -= 1; });
    return result;
  };
  return Object.assign(run, {
    async isAwaited() {
      // Lets calls from outside arrive, which long work holds back.
      await new Promise((resolve) => setTimeout(resolve, 0));
      return open > 1;
    },
  });
}

export async function runTransaction<T>(session: SqlSession, kind: "read" | "write", work: (session: SqlSession) => Promise<T>): Promise<T> {
  await session.all(kind === "write" ? "BEGIN IMMEDIATE" : "BEGIN");
  try {
    const result = await work(session);
    await session.all("COMMIT");
    return result;
  } catch (error) {
    // SQLite has already ended the transaction after some errors, such as a full disk.
    await session.all("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/** For `IN (SELECT value FROM json_each(?))`, which takes any number of ids with one prepared statement. */
export const idList = (ids: Iterable<string>) => JSON.stringify([...new Set(ids)]);
