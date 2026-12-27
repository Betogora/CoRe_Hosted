import { openAsBlob } from "node:fs";
import { parentPort } from "node:worker_threads";
import { performance } from "node:perf_hooks";
import { describeTranslatedPackage, readSampleMedia } from "#core/apkgImportGraph.ts";
import { translateFile } from "#web/apkgTranslation.ts";

if (!parentPort) throw new Error("APKG-Benchmark-Worker benötigt einen Parent-Port.");

let peakMemoryBytes = 0;
const sampleMemory = () => {
  const usage = process.memoryUsage();
  peakMemoryBytes = Math.max(peakMemoryBytes, usage.heapUsed + usage.arrayBuffers);
};
const sampler = setInterval(sampleMemory, 25);

// Like the app worker: the file is read lazily like a browser File and only the preview leaves the worker.
async function runNotes(path: string, name: string) {
  const file = Object.assign(await openAsBlob(path), { name });
  const graph = await translateFile(file, sampleMemory);
  sampleMemory();
  const description = await describeTranslatedPackage(graph);
  const preview = { ...description, sampleMedia: await readSampleMedia(graph.mediaFiles, description.samples) };
  return {
    cards: graph.report.imported.cards,
    mediaFiles: graph.mediaFiles.length,
    outputMediaBytes: graph.mediaFiles.reduce((sum, mediaFile) => sum + mediaFile.size, 0),
    sampleCards: description.samples.length,
    preview,
  };
}

parentPort.once("message", async ({ path, name }: { path: string; name: string }) => {
  const startedAt = performance.now();
  const { preview, ...counts } = await runNotes(path, name);
  const workerMs = performance.now() - startedAt;
  sampleMemory();
  clearInterval(sampler);
  parentPort!.postMessage({ type: "ready" });
  parentPort!.postMessage({ type: "result", counts, preview, workerMs, heapUsedBytes: process.memoryUsage().heapUsed, peakMemoryBytes });
});
