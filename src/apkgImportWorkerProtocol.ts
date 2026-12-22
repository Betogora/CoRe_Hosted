import * as v from "valibot";

/** Raised with every change of the messages: a tab of an older deploy must not drive a newer worker chunk, or the reverse. */
export const APKG_WORKER_PROTOCOL_VERSION = 3;

export const APKG_WORKER_VERSION_MESSAGE = "Der Import passt nicht zu dieser App-Version. Lade die Seite neu und starte den Import erneut.";

const version = v.literal(APKG_WORKER_PROTOCOL_VERSION);

const parseRequestSchema = v.object({
  type: v.literal("parse"),
  version,
  requestId: v.string(),
  file: v.instance(Blob),
});

const commitRequestSchema = v.object({
  type: v.literal("commit"),
  version,
  requestId: v.string(),
  settings: v.looseObject({ userId: v.pipe(v.string(), v.minLength(1)), resume: v.boolean() }),
});

/** The main thread's answer to a call of the worker's commit. */
const replyRequestSchema = v.object({
  type: v.literal("reply"),
  version,
  requestId: v.string(),
  callId: v.number(),
  result: v.unknown(),
});

const workerRequestSchema = v.variant("type", [parseRequestSchema, commitRequestSchema, replyRequestSchema]);

const progressResponseSchema = v.object({
  type: v.literal("progress"),
  version,
  requestId: v.string(),
  step: v.string(),
});

const resultPayloadSchema = v.looseObject({
  rootDeckName: v.string(),
  ankiDeckIds: v.array(v.string()),
  report: v.looseObject({ errors: v.array(v.string()) }),
  samples: v.array(v.unknown()),
  counts: v.looseObject({ ankiGuids: v.array(v.string()) }),
});

const resultResponseSchema = v.object({
  type: v.literal("result"),
  version,
  requestId: v.string(),
  result: resultPayloadSchema,
});

const errorResponseSchema = v.object({
  type: v.literal("error"),
  version,
  requestId: v.string(),
  message: v.string(),
});

/** The commit in the worker asks the main thread for the write queue, the outbox, reimport targets and media. */
const callResponseSchema = v.object({
  type: v.literal("call"),
  version,
  requestId: v.string(),
  callId: v.number(),
  method: v.picklist(["lock", "stage", "release", "matches", "media", "cards"]),
  args: v.unknown(),
});

const commitDoneResponseSchema = v.object({
  type: v.literal("commit-done"),
  version,
  requestId: v.string(),
  result: v.looseObject({ scope: v.looseObject({ deckIds: v.array(v.string()) }) }),
});

const workerResponseSchema = v.variant("type", [progressResponseSchema, resultResponseSchema, errorResponseSchema, callResponseSchema, commitDoneResponseSchema]);

export type ApkgWorkerRequest = v.InferOutput<typeof workerRequestSchema>;
export type ApkgWorkerResponse = v.InferOutput<typeof workerResponseSchema>;
export type ApkgWorkerCallMethod = v.InferOutput<typeof callResponseSchema>["method"];
/** A message before the sender adds the protocol version. */
export type Unversioned<T> = T extends unknown ? Omit<T, "version"> : never;

export function isCurrentApkgWorkerMessage(input: unknown) {
  return (input as { version?: unknown } | null)?.version === APKG_WORKER_PROTOCOL_VERSION;
}

export function parseApkgWorkerRequest(input: unknown) {
  return v.safeParse(workerRequestSchema, input);
}

export function parseApkgWorkerResponse(input: unknown) {
  return v.safeParse(workerResponseSchema, input);
}
