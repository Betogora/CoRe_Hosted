/** After this a request that hangs, as after a change of networks, no longer holds the catalog back. */
const LONGEST_PAUSE_MS = 10_000;

let awaited: Promise<void> = Promise.resolve();

/** Work a learner waits for: until it ends, the catalog neither requests nor stores another page. */
export function beforeCatalog<T>(work: Promise<T>): Promise<T> {
  const before = awaited;
  awaited = new Promise((resolve) => {
    const longest = setTimeout(resolve, LONGEST_PAUSE_MS);
    void Promise.allSettled([before, work]).then(() => {
      clearTimeout(longest);
      resolve();
    });
  });
  return work;
}

export const catalogMayGoOn = () => awaited;
