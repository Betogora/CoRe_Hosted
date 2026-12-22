import type { CardEditorServices, ManualNoteSaveInput } from "#data/cardCommands.ts";
import type { DeckSettingsSaveScope, GlobalLearningSettingsSaveScope } from "#data/deckCommands.ts";
import type { DecksCardPageRequest } from "#data/workspaceStore.ts";
import type { SelectionVariantActions } from "./screens/cardList/VariantSelectionDialog.tsx";
import type { DeckVariantActions } from "./ui/DeckOptionsMenu.tsx";
import type { CardSearchContext } from "#core/cardSearchQuery.ts";
import type { CardBatchAction, CardBatchResult, TextReplaceSession } from "#data/cardBatchActions.ts";
import type { HitStudyOrder } from "#core/hitStudySession.ts";
import type { Dispatch, SetStateAction } from "react";
import type { AppRoute, AppViewId, CardEditorTab, CreationCompletionKind, DeckContentTab, createViewRoute } from "./appNavigation.ts";
import type { ApkgImportSession, ImportCompletion } from "./apkgImportSession.ts";
import type { DeckMutationResult } from "#core/coreWorkspace.ts";
import type { SimilarNote } from "#data/cloudRepositoryValidation.ts";
import type { Card, CardStudyStatePatch, CoreMode, Deck, Note, NoteContent, ReviewEvent, SavedCardSearch } from "#core/coreTypes.ts";
import type { TagDirectoryEntry } from "#core/tagDirectory.ts";
import type { CardTableSort } from "#core/libraryModel.ts";
import type { AccountMediaStore } from "./mediaStore.ts";
import type { ImportCommands } from "#data/importCommands.ts";
import type { ExistingTextImportNote, TextImportSaveInput } from "#core/textImport.ts";
import type { CreationMethod } from "./useAppNavigation.ts";
import type { CardCatalogEntry, NoteGraph } from "#core/workspaceReplica.ts";

export type NavigateToView = (
  viewId: AppViewId | undefined,
  fields?: Parameters<typeof createViewRoute>[1],
  options?: { replace?: boolean },
) => AppRoute;
export type CreateDeckInput = { name?: string; parentDeckId?: string | null; description?: string; deckSettings?: Partial<Deck["deckSettings"]> };
export type CardDraftGuard = { focus: () => void } & ({ save: () => Promise<boolean> } | { leave: { title: string; description: string } });

/** `invalid` means the draft was rejected with feedback at the field; only `failed` is a failed save. */
export type SettingsSaveOutcome = "saved" | "invalid" | "failed";

export interface SettingsDraftGuard {
  save: (scope?: SettingsSaveScope) => Promise<SettingsSaveOutcome>;
  discard: () => void;
}

export type SettingsSaveScope = DeckSettingsSaveScope | GlobalLearningSettingsSaveScope;

export interface CreationScreenProps {
  decks: Deck[];
  mediaStore: AccountMediaStore | null;
  importActions: Pick<ImportCommands, "commitImport" | "getInterruptedImport">;
  apkgImportSession: ApkgImportSession;
  onApkgImportSessionChange: Dispatch<SetStateAction<ApkgImportSession>>;
  isApkgImportSessionCurrent: (version: number) => boolean;
  onResetApkgImportSession: (disposeWorker?: boolean) => void;
  initialMethod: CreationMethod;
  initialTargetDeckId: string;
  completedDeckId: string;
  completedCount: number;
  completionKind: CreationCompletionKind | "";
  onMethodChange: (method: CreationMethod) => unknown;
  onTargetDeckChange: (deckId: string, options?: { replace?: boolean }) => unknown;
  onSaveManualNote: (input: ManualNoteSaveInput) => Promise<{ deck: Deck; cardIds: string[] } | null>;
  listDeckContents: (deckId: string) => Promise<ExistingTextImportNote[]>;
  onImportTextNotes: (input: TextImportSaveInput) => Promise<{ deck: Deck; cardCount: number } | null>;
  listTagDirectory: () => Promise<TagDirectoryEntry[]>;
  onDraftStateChange: (dirty: boolean, focusDraft: (() => void) | null, saving: boolean) => void;
  onSessionCompleted: (completion: { deckId: string; createdCount: number; kind: CreationCompletionKind; imported?: Pick<ImportCompletion, "rootDeckIds" | "allDueVariants"> }) => void;
  onStartDeck: (deck: Deck) => void;
  onReviewDeck: (deckId?: string | null) => void;
  onOpenDeck: (deckId: string) => void;
}

export interface DeckTreeScreenProps {
  onStartDeck: (deck: Deck) => void;
  /** Absent while the card catalog is unavailable. */
  onPracticeDeck?: (deck: Deck, returnFocus: HTMLElement | null) => void;
  deckVariants?: DeckVariantActions;
  onSetDeckCoreMode: (deckId: string, coreMode: CoreMode) => unknown;
  onOpenDeckSettings: (deckId: string) => unknown;
}

export interface DecksScreenProps extends DeckTreeScreenProps {
  decks: Deck[];
  learningContentAccount?: import("./learningSummaries.ts").LearningContentAccount | null;
  onGenerateSummary?: (input: import("./aiLearningSummary.ts").SummaryGenerationInput, signal: AbortSignal) => Promise<import("./aiLearningSummary.ts").SummaryGenerationResult>;
  quiz?: import("./screens/DeckQuizPanel.tsx").QuizPanelServices;
  contentDeckId?: string | null;
  contentTab?: DeckContentTab;
  cardQuery?: string;
  onOpenDeckContent: (deckId: string, tab?: DeckContentTab) => unknown;
  now: string;
  dayStartHour?: number;
  learnAheadMinutes?: number;
  timeZone?: string;
  mediaStore: AccountMediaStore | null;
  onSaveNote: (graph: NoteGraph, content: NoteContent) => Promise<NoteGraph | null>;
  onSetCardStudyState: (deckId: string, cardId: string, patch: CardStudyStatePatch) => Promise<NoteGraph | null>;
  onDuplicateNote: (graph: NoteGraph) => Promise<NoteGraph | null>;
  onGenerateVariant: (deckId: string, cardId: string) => Promise<unknown>;
  /** Absent while generation is unavailable or already running. */
  selectionVariants?: SelectionVariantActions;
  onRunCardBatch?: (cardIds: string[], action: CardBatchAction) => Promise<CardBatchResult>;
  onPrepareTextReplace?: (cardIds: string[]) => Promise<TextReplaceSession>;
  /** The ids are already free of suspended and buried cards. */
  onStudyHits?: (cardIds: string[], order: HitStudyOrder) => Promise<void>;
  onLoadPracticeCards?: (cardIds: string[]) => Promise<Array<{ card: Card; note: Note }>>;
  /** Cards of the surplus duplicates among the hits of an `is:duplicate` search. */
  onListSurplusDuplicateIds?: (request: { deckIds: string[]; query: string; searchContext: CardSearchContext }) => Promise<string[]>;
  onListHitCardIds?: (request: { deckIds: string[]; query: string; searchContext: CardSearchContext; sort?: CardTableSort }) => Promise<string[]>;
  selectedDeckId: string | null;
  selectedCardId: string | null;
  cardEditorTab: CardEditorTab;
  onCardEditorTabChange: (tab: CardEditorTab) => unknown;
  cardEditor: CardEditorServices;
  onSelectDeck: (deckId: string | null, cardId?: string | null, tab?: CardEditorTab) => unknown;
  /** Present only when the editor was opened from a session. */
  onCloseSelectedCard?: () => unknown;
  onOpenLearn: (deckId?: string | null) => unknown;
  onOpenCardSettings: () => unknown;
  onMoveDeck: (deckId: string, parentDeckId?: string | null) => DeckMutationResult | null;
  onDeleteDeck: (deckId: string) => Promise<boolean>;
  onDraftStateChange: (guard: CardDraftGuard | null) => void;
  savedSearches: readonly SavedCardSearch[];
  onSavedSearchesChange: (searches: SavedCardSearch[]) => unknown;
  /** Resolves false when the answer was dropped (replaced or aborted), so the list asks again. */
  onRequestCardPage?: (request: DecksCardPageRequest) => Promise<boolean | undefined> | void;
}
