export {
  DECK_ICON_KEYS,
  REVIEW_RATINGS,
  createDefaultDeckSettings,
  normalizeDeckAppearance,
} from "./coreModel/coreValues.ts";
export {
  cardStudyFromReviewState,
  /** @internal */ createCardStudy,
  createReviewState,
  reviewStateFromCardStudy,
  updateVariantPerformance,
} from "./coreModel/reviewState.ts";
export {
  activeVariantRefusal,
  addCardVariant,
  createCardVariant,
  deactivateVariant,
  deleteVariant,
  editVariantText,
  getActiveVariants,
  isCardReviewBlocked,
  isEditedVariant,
  reactivateVariant,
  recordVariantOutcome,
  replaceOutdatedVariants,
  rescheduleCard,
  resetCardStudy,
  restoreCardStudy,
  setCardLeech,
  /** @internal */ setCardSuspended,
} from "./coreModel/cards.ts";
export {
  applyCardStudyStatePatch,
  cardHasStudy,
  createBasicNote,
  createNote,
  createNoteCard,
  duplicateNote,
  fieldSearchKey,
  noteTextIndex,
  type NoteTextIndex,
  outdateVariantsOfChangedSource,
  planImportedNoteUpdate,
  planNoteContentChange,
  planNoteDeletion,
  planNoteGraphContentChange,
  planNoteRestore,
  removeUnusedNoteMedia,
  /** @internal */ setNoteMarked,
  shownMedia,
} from "./coreModel/notes.ts";
export {
  clozeOrdinals,
  deriveNotePromptKeys,
  INVALID_NOTE_CONTENT_MESSAGE,
  noteContentMediaRefs,
  notePromptLabel,
  parseNoteContent,
} from "./coreModel/noteContent.ts";
export {
  addNoteField,
  /** @internal */ applyNoteEditorValue,
  canRemoveNoteField,
  isMovableNoteField,
  moveNoteField,
  noteBlocks,
  noteEditorValue,
  removeNoteField,
  renameNoteField,
  setNoteFieldRole,
  setNoteReverse,
  setNoteTypeIn,
  validateNoteEditorValue,
} from "./coreModel/noteEditor.ts";
export type { AddableFieldRole, NoteEditorErrors, NoteEditorValue } from "./coreModel/noteEditor.ts";
export {
  createManualNoteContent,
  validateManualNoteInput,
} from "./coreModel/creation.ts";
export type { ManualContentKind, ManualNoteErrors, ManualNoteInput } from "./coreModel/creation.ts";
export {
  addOcclusionMask,
  createOcclusionNoteContent,
  groupOcclusionMasks,
  moveOcclusionMasks,
  occlusionGroups,
  removeOcclusionMasks,
  setOcclusionMasksAlwaysOccluded,
  ungroupOcclusionMasks,
  updateOcclusionMaskShape,
  validateOcclusionInput,
} from "./coreModel/occlusion.ts";
export type { DrawnOcclusionShape, OcclusionMode } from "./coreModel/occlusion.ts";
export { planCardBatchEdit, planCardBatchUndo } from "./coreModel/batch.ts";
export type { CardBatchEdit } from "./coreModel/batch.ts";
export { changedFields, mergeEntity, mergeText, withMergeTexts, type MergeTable, type ShelvedText } from "./coreModel/merge.ts";
export { planTextReplace, planTextReplaceUndo } from "./coreModel/replace.ts";
export type { TextReplace, TextReplacePreview } from "./coreModel/replace.ts";
export { createCoreDeck, normalizeCoreDeck } from "./coreModel/decks.ts";
export { coveringTag, normalizeTags, splitAnkiSystemTags, tagSearchKeys } from "./coreModel/tags.ts";
