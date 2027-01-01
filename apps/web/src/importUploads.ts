import type { CreationWorkflow } from "./creationWorkflow.ts";

type CommittedImport = Pick<Awaited<ReturnType<CreationWorkflow["commitApkgPreview"]>>, "cloudTask" | "mediaTask">;

/** The cards are learnable already; cloud confirmation and media upload go on, and a failure there still reaches the learner on another screen. */
export function reportImportUploads({ cloudTask, mediaTask }: CommittedImport, showToast: (message: string, options: { tone: "error" | "info" }) => void) {
  cloudTask.subscribe((cloudResult) => { if (cloudResult.status === "blocked") showToast(cloudResult.message, { tone: "error" }); });
  void mediaTask?.result.then(
    (mediaResult) => { if (mediaResult.status !== "cloud-ready") showToast(mediaResult.message, { tone: mediaResult.status === "local-pending" || mediaResult.status === "paused" ? "info" : "error" }); },
    () => { if (cloudTask.status !== "blocked") showToast("Bilder und Töne sind auf diesem Gerät und werden später hochgeladen.", { tone: "info" }); },
  );
}
