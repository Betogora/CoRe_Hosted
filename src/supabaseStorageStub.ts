import type { StorageClient as RealStorageClient } from "@supabase/storage-js";

type StorageClientArguments = ConstructorParameters<typeof RealStorageClient>;

/**
 * Stands in for `@supabase/storage-js` in the browser build (alias in `vite.config.ts`). `createClient` builds its
 * storage client at once; the real one loads only when a bucket is first used, so it stays out of the start graph.
 * Every method of `from(bucket)` returns a promise, also those that are synchronous in the real client.
 */
export class StorageClient {
  private real: Promise<RealStorageClient> | null = null;
  private readonly settings: StorageClientArguments;

  constructor(...settings: StorageClientArguments) {
    this.settings = settings;
  }

  from(bucket: string) {
    const load = () => this.real ??= import("@supabase/storage-js/dist/index.mjs").then((module) => new module.StorageClient(...this.settings));
    return new Proxy({}, {
      // Without `then` the result is no thenable, as in the real client.
      get: (_target, method) => method === "then" ? undefined : async (...args: unknown[]) => {
        let api: Record<PropertyKey, (...callArgs: unknown[]) => unknown>;
        try {
          api = (await load()).from(bucket) as unknown as typeof api;
        } catch (error) {
          // Like a failed request of the real client: the caller gets `{ error }`, and the next call loads again.
          this.real = null;
          return { data: null, error };
        }
        return api[method](...args);
      },
    });
  }
}

/** Only re-exported by supabase-js; CoRe classifies storage errors by their message. */
export class StorageApiError extends Error {}
