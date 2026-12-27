import type { CardScriptInput } from "#core/cardScriptProtocol.ts";
import { createCardScriptEngine } from "./cardScriptEngine.ts";
import engineUrl from "./cardScriptEngine.wasm?url";

const scope = globalThis as unknown as { onmessage: ((event: MessageEvent<CardScriptInput>) => void) | null; postMessage(message: unknown): void };

async function start() {
  const response = await fetch(engineUrl);
  if (!response.ok) throw new Error(`Der Script-Interpreter konnte nicht geladen werden: ${response.status}`);
  const run = createCardScriptEngine(await WebAssembly.compile(await response.arrayBuffer()));
  scope.onmessage = ({ data }) => {
    const outcome = run(data);
    scope.postMessage("result" in outcome ? outcome.result : null);
  };
}

// Not awaited at the top level: WebKit then never finishes the worker.
void start().then(() => scope.postMessage(true), () => scope.postMessage(false));
