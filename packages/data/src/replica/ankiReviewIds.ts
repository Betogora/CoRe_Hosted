import { ankiReviewId } from "#core/ids.ts";
import { outboxTarget } from "./outboxMutations.ts";
import { putMeta, readMeta } from "./replicaRows.ts";
import { idList, type SqlSession } from "./sqlDatabase.ts";

/**
 * Imported Anki reviews had IDs of 32 bits, which now and then met. Gives those of this device the ID the cloud has
 * given them, once; an unsent one keeps its place in the outbox.
 */
export async function renameAnkiReviews(session: SqlSession) {
  if (await readMeta(session, "ankiReviewIds") !== null) return;
  const rows = await session.all("SELECT id, json_extract(body, '$.flags.ankiCardId'), json_extract(body, '$.flags.ankiReviewId') FROM review_events WHERE json_extract(body, '$.flags.source') = 'anki_revlog'");
  const renamed = rows.map(([id, cardId, reviewId]) => ({ id: id as string, next: ankiReviewId(cardId as string, reviewId as string) })).filter(({ id, next }) => next !== id);
  if (renamed.length) {
    await session.run("UPDATE OR REPLACE review_events SET id = ?, body = json_set(body, '$.id', ?) WHERE id = ?", renamed.map(({ id, next }) => [next, next, id]));
    const target = (entityId: string) => outboxTarget({ type: "entity-mutation", table: "review_events", entityId });
    const byTarget = new Map(renamed.map(({ id, next }) => [target(id), next]));
    const unsent = await session.all("SELECT seq, target, body FROM outbox WHERE target IN (SELECT value FROM json_each(?))", [idList(byTarget.keys())]);
    await session.run("UPDATE outbox SET target = ?, body = ? WHERE seq = ?", unsent.map(([seq, former, body]) => {
      const entityId = byTarget.get(former as string)!;
      return [target(entityId), JSON.stringify({ ...JSON.parse(body as string), entityId }), seq];
    }));
  }
  await putMeta(session, { ankiReviewIds: true });
}
