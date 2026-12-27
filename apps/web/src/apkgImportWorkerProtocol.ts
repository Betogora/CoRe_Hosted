import * as v from "valibot";

/** Raised with every change of the messages: a tab of an older deploy must not drive a newer worker chunk, or the reverse. */
export const APKG_WORKER_PROTOCOL_VERSION = 5;

export const APKG_WORKER_VERSION_MESSAGE = "Es gibt eine neue Version von CoRe. Lade die Seite neu und starte den Import noch einmal.";
export const importStopped = (cause?: string) => new Error("Der Import wurde unerwartet beendet. Lade die Seite neu und versuche es erneut.", { cause });

const version = v.literal(APKG_WORKER_PROTOCOL_VERSION);

const parseRequestSchema = v.object({
  type: v.literal("parse"),
  version,
  requestId: v.string(),
  file: v.instance(Blob),
});

/** Asks for the translated package, chunk by chunk over `port`; its reader is the thread of the database. */
const serveRequestSchema = v.object({
  type: v.literal("serve"),
  version,
  requestId: v.string(),
  port: v.instance(MessagePort),
});

/** Answers `media`; the worker reports `error` only after the last card. */
const mediaSavedRequestSchema = v.object({
  type: v.literal("media-saved"),
  version,
  requestId: v.string(),
  error: v.nullable(v.string()),
});

const workerRequestSchema = v.variant("type", [parseRequestSchema, serveRequestSchema, mediaSavedRequestSchema]);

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

/** The next files for the media store; the worker waits until they are saved. */
const mediaResponseSchema = v.object({
  type: v.literal("media"),
  version,
  requestId: v.string(),
  files: v.array(v.looseObject({ name: v.string(), bytes: v.instance(Uint8Array) })),
});

const servedResponseSchema = v.object({
  type: v.literal("served"),
  version,
  requestId: v.string(),
});

const workerResponseSchema = v.variant("type", [progressResponseSchema, resultResponseSchema, errorResponseSchema, mediaResponseSchema, servedResponseSchema]);

export type ApkgWorkerRequest = v.InferOutput<typeof workerRequestSchema>;
export type ApkgWorkerResponse = v.InferOutput<typeof workerResponseSchema>;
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
