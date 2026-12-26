import React from "react";
import type { Note } from "#core/coreTypes.ts";
import { shownMedia } from "#core/coreModel.ts";
import { showsOwnTemplate } from "#core/originalLayout.ts";
import type { AccountMediaStore } from "../mediaStore.ts";
import { NoteLayoutContext, type NoteLayoutSource } from "./noteLayoutContext.ts";

interface NoteMediaState {
  urls: Record<string, string>;
  missing: Array<{ name: string; status: string }>;
}
type ResolvedMedia = Awaited<ReturnType<AccountMediaStore["resolveMedia"]>>;
interface MediaEntry { promise: Promise<ResolvedMedia>; value?: ResolvedMedia; holders: number; releaseTimer?: ReturnType<typeof setTimeout> }

const EMPTY_MEDIA: NoteMediaState = { urls: {}, missing: [] };
// Shared per store and media set: the current card and prefetched upcoming cards resolve each file once, and a card
// that becomes current finds its blob URLs ready. URLs are revoked shortly after the last holder lets go.
const mediaCache = new WeakMap<AccountMediaStore, Map<string, MediaEntry>>();
const RELEASE_DELAY_MS = 5000;

type MediaNote = Pick<Note, "media" | "translator" | "noteTypeSourceId">;

/** The note's own files and the note type whose template adds to them; "" without either. */
function mediaSignature(note: MediaNote | null | undefined): string {
  if (!note) return "";
  const media = Object.entries(note.media).sort(([left], [right]) => left.localeCompare(right));
  const noteTypeSourceId = showsOwnTemplate(note.translator?.id) ? note.noteTypeSourceId : null;
  return media.length || noteTypeSourceId ? JSON.stringify([media, noteTypeSourceId && note.translator, noteTypeSourceId]) : "";
}

async function resolveNoteMedia(mediaStore: AccountMediaStore, signature: string, layout: NoteLayoutSource): Promise<ResolvedMedia> {
  const [media, translator, noteTypeSourceId] = JSON.parse(signature) as [Array<[string, string]>, Note["translator"], string | null];
  const source = noteTypeSourceId ? await layout.loadNoteTypeSource(noteTypeSourceId).catch(() => null) : null;
  return mediaStore.resolveMedia(shownMedia({ media: Object.fromEntries(media), translator, noteTypeSourceId }, source));
}

function acquireMedia(mediaStore: AccountMediaStore, signature: string, layout: NoteLayoutSource): MediaEntry {
  let entries = mediaCache.get(mediaStore);
  if (!entries) mediaCache.set(mediaStore, entries = new Map());
  let entry = entries.get(signature);
  if (!entry) {
    const created: MediaEntry = { promise: resolveNoteMedia(mediaStore, signature, layout), holders: 0 };
    created.promise.then((value) => { created.value = value; }, () => entries.delete(signature));
    entries.set(signature, entry = created);
  }
  clearTimeout(entry.releaseTimer);
  entry.holders += 1;
  return entry;
}

function releaseMedia(mediaStore: AccountMediaStore, signature: string) {
  const entries = mediaCache.get(mediaStore);
  const entry = entries?.get(signature);
  if (!entries || !entry || --entry.holders > 0) return;
  entry.releaseTimer = setTimeout(() => {
    if (entry.holders > 0) return;
    entries.delete(signature);
    void entry.promise.then((value) => value.revoke(), () => undefined);
  }, RELEASE_DELAY_MS);
}

/** Prefetched media are available on the first render. */
export function useNoteMediaUrls(note: MediaNote | null | undefined, mediaStore?: AccountMediaStore | null): NoteMediaState {
  const layout = React.useContext(NoteLayoutContext);
  const signature = mediaSignature(note);
  const [resolved, setResolved] = React.useState<{ signature: string; state: NoteMediaState } | null>(null);

  React.useEffect(() => {
    if (!mediaStore || !signature) return undefined;
    let active = true;
    const entry = acquireMedia(mediaStore, signature, layout);
    entry.promise.then((value) => { if (active) setResolved({ signature, state: { urls: value.urls, missing: value.missing } }); }, () => undefined);
    return () => { active = false; releaseMedia(mediaStore, signature); };
  }, [mediaStore, signature, layout]);

  if (!mediaStore || !signature) return EMPTY_MEDIA;
  if (resolved?.signature === signature) return resolved.state;
  return mediaCache.get(mediaStore)?.get(signature)?.value ?? EMPTY_MEDIA;
}

export function useNoteMediaPrefetch(notes: readonly MediaNote[], mediaStore?: AccountMediaStore | null) {
  const layout = React.useContext(NoteLayoutContext);
  const signatures = [...new Set(notes.map(mediaSignature).filter(Boolean))].sort().join("\n");
  React.useEffect(() => {
    if (!mediaStore || !signatures) return undefined;
    const held = signatures.split("\n");
    for (const signature of held) void acquireMedia(mediaStore, signature, layout).promise.catch(() => undefined);
    return () => { for (const signature of held) releaseMedia(mediaStore, signature); };
  }, [mediaStore, signatures, layout]);
}
