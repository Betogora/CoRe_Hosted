import React from "react";
import type { SettingsDraftGuard, SettingsSaveOutcome, SettingsSaveScope } from "../appScreenProps.ts";
import { rebaseSettingsDraft, settingsDraftsEqual } from "#core/settingsDraft.ts";
import { useStableCallback } from "../ui/useStableCallback.ts";

interface DraftState<Draft> {
  identity: string | null;
  baseline: Draft;
  draft: Draft;
}

/** Untouched fields follow the newly persisted value; another `identity` starts over. */
export function followPersistedDraft<Draft extends object | null>(state: DraftState<Draft>, identity: string | null, persisted: Draft): DraftState<Draft> {
  const draft = state.identity === identity && state.draft && state.baseline && persisted
    ? rebaseSettingsDraft(state.draft, state.baseline, persisted)
    : persisted;
  return { identity, baseline: persisted, draft };
}

export function useSettingsDraft<Draft extends object | null>({ persisted, identity = null, save, onDiscard, onDraftStateChange }: {
  persisted: Draft;
  /** What the draft belongs to, where one page edits different things in turn. */
  identity?: string | null;
  save: (scope?: SettingsSaveScope) => Promise<SettingsSaveOutcome>;
  onDiscard: () => void;
  onDraftStateChange: (guard: SettingsDraftGuard | null) => void;
}) {
  const [state, setState] = React.useState<DraftState<Draft>>({ identity, baseline: persisted, draft: persisted });
  // Until the effect below runs, the state still belongs to the previous identity.
  const { baseline, draft }: { baseline: Draft; draft: Draft } = state.identity === identity ? state : { baseline: persisted, draft: persisted };

  React.useEffect(() => {
    setState((current) => followPersistedDraft(current, identity, persisted));
  }, [identity, JSON.stringify(persisted)]);

  const dirty = !settingsDraftsEqual(draft, baseline);
  const stableSave = useStableCallback(save);
  const discard = useStableCallback(() => {
    setState({ identity, baseline, draft: baseline });
    onDiscard();
  });
  React.useEffect(() => {
    onDraftStateChange(dirty ? { save: stableSave, discard } : null);
    return () => onDraftStateChange(null);
  }, [dirty, discard, onDraftStateChange, stableSave]);

  return {
    baseline,
    draft,
    changeDraft: (change: (current: NonNullable<Draft>) => Draft) => setState((current) => current.draft ? { ...current, draft: change(current.draft) } : current),
    commitDraft: (saved: Draft) => setState({ identity, baseline: saved, draft: saved }),
  };
}
