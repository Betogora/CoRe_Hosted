import { noteText } from "./replicaRows.ts";
import type { ImportGraphChunk } from "./replicaImport.ts";
import type { ImportGraphPort, ImportMediaFile } from "../workspaceRepository.ts";

type PortAnswer = { chunk: ImportGraphChunk } | { done: true } | { error: string };

/**
 * Hands a translated package to the database, which may live in another thread, one chunk per request, so neither side
 * holds more than two. A failure reaches the reader in its place between the chunks. Search texts are computed here, next to
 * the parsed contents.
 */
export async function serveImportGraph(
  port: ImportGraphPort,
  chunks: AsyncIterable<ImportGraphChunk | { kind: "media"; files: ImportMediaFile[] }> | Iterable<ImportGraphChunk | { kind: "media"; files: ImportMediaFile[] }>,
  saveMedia: (files: ImportMediaFile[]) => Promise<void>,
) {
  let requests = 0;
  let requested: (() => void) | null = null;
  port.onmessage = () => {
    requests += 1;
    requested?.();
  };
  const answer = async (message: PortAnswer) => {
    if (!requests) await new Promise<void>((resolve) => { requested = resolve; });
    requested = null;
    requests -= 1;
    port.postMessage(message);
  };
  try {
    for await (const chunk of chunks) {
      if (chunk.kind === "media") await saveMedia(chunk.files);
      else await answer({ chunk: chunk.kind === "notes" ? { ...chunk, texts: chunk.notes.map(noteText) } : chunk });
    }
    await answer({ done: true });
  } catch (error) {
    port.postMessage({ error: error instanceof Error ? error.message : "Der Import konnte nicht gespeichert werden." } satisfies PortAnswer);
  }
}

/** The other end: requests the next chunk while the one before is being stored. */
export function readImportGraph(port: ImportGraphPort): { chunks: AsyncIterable<ImportGraphChunk>; cancel(reason: Error): void } {
  const answers: PortAnswer[] = [];
  let arrived: (() => void) | null = null;
  let cancelled: Error | null = null;
  port.onmessage = (event) => {
    answers.push(event.data as PortAnswer);
    arrived?.();
  };
  async function* chunks() {
    try {
      port.postMessage("next");
      while (true) {
        if (!answers.length && !cancelled) await new Promise<void>((resolve) => { arrived = resolve; });
        if (cancelled) throw cancelled;
        const answer = answers.shift()!;
        if ("error" in answer) throw new Error(answer.error);
        if ("done" in answer) return;
        port.postMessage("next");
        yield answer.chunk;
      }
    } finally {
      port.close();
    }
  }
  return {
    chunks: chunks(),
    cancel(reason) {
      cancelled = reason;
      arrived?.();
    },
  };
}
