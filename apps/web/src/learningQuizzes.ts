import { createLearningDocumentStore, type LearningContentAccount } from "./learningDocumentStore.ts";
import { readQuiz, type Quiz, type QuizAttempt } from "./quiz.ts";

/** Attempts of both versions, each once, in the order they were finished. */
function mergeAttempts(a: QuizAttempt[], b: QuizAttempt[]): QuizAttempt[] {
  const byTime = new Map([...a, ...b].map((attempt) => [`${attempt.startedAt}|${attempt.finishedAt}`, attempt]));
  return [...byTime.values()].sort((x, y) => x.finishedAt.localeCompare(y.finishedAt)).slice(-100);
}

const store = createLearningDocumentStore({
  table: "learning_quizzes",
  name: "core.learningQuizzes.v1",
  label: "Quizze",
  store: "quizzes",
  field: "quiz",
  read: readQuiz,
  saveFailure: "Die Quizze konnten nicht lokal gespeichert werden.",
  resolveConflict: (draft, cloud) => cloud && { ...cloud, attempts: mergeAttempts(cloud.attempts, draft.attempts) },
});

/** Newest first. */
export async function loadDeckQuizzes(account: LearningContentAccount, deckId: string): Promise<Quiz[]> {
  return (await store.load(account, [deckId])).documents.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

export async function saveDeckQuiz(account: LearningContentAccount, value: Quiz): Promise<Quiz> {
  const quiz = readQuiz(value);
  return (await store.save(account, quiz)).document ?? quiz;
}

export const deleteDeckQuiz = store.remove;
export const uploadPendingQuizzes = store.uploadPending;
