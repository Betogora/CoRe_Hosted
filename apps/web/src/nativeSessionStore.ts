interface DeviceStore {
  write: (entry: { key: string; value: string }) => Promise<void>;
  remove: (entry: { key: string }) => Promise<void>;
}

/** Answers like `localStorage`, at once and from memory; the encrypted copy on the device follows. */
export function createNativeSessionStore(entries: Record<string, string>, stored: DeviceStore) {
  // Unstored, the sign-in still holds until the app ends.
  const report = (error: unknown) => console.error("Sitzung nicht gespeichert.", error);
  const methods = {
    getItem: (key: string) => Object.hasOwn(store, key) ? store[key] : null,
    setItem: (key: string, value: string) => {
      store[key] = value;
      return stored.write({ key, value }).catch(report);
    },
    removeItem: (key: string) => {
      delete store[key];
      return stored.remove({ key }).catch(report);
    },
  };
  const store: Record<string, string> = Object.assign(Object.create(methods), entries);
  return store as typeof store & typeof methods;
}
