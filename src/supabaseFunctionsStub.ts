/**
 * Stands in for `@supabase/functions-js` in the browser build (alias in `vite.config.ts`). CoRe calls no Supabase
 * Edge Functions; its server routes are Vercel Functions under `/api/ai/*`. A call fails loudly.
 */
export class FunctionsClient {
  setAuth(): void {}

  invoke(): never {
    throw new Error("Supabase Edge Functions sind in CoRe nicht eingebunden.");
  }
}

// Only re-exported by supabase-js.
export class FunctionsError extends Error {}
export class FunctionsFetchError extends FunctionsError {}
export class FunctionsHttpError extends FunctionsError {}
export class FunctionsRelayError extends FunctionsError {}
export const FunctionRegion = {};
