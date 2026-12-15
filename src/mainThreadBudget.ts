const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Splits long loops on the main thread into slices of at most `budgetMs`: call the returned function once per item and
 * await it; it yields to the browser only after the budget is used up, so input and rendering stay responsive. The
 * default leaves room for the work around a slice within the 50 ms of a long task.
 * Inside an IndexedDB transaction a timer would let the transaction commit; there `yieldTask` awaits the loop's latest
 * request instead, whose success event starts a new task in which the transaction is still active.
 */
export function createMainThreadBudget(budgetMs = 20) {
  const now = () => globalThis.performance?.now() ?? Date.now();
  let sliceStart = now();
  return async (yieldTask: () => Promise<unknown> = nextTask) => {
    if (now() - sliceStart < budgetMs) return;
    await yieldTask();
    sliceStart = now();
  };
}
