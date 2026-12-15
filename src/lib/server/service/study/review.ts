import { eq } from 'drizzle-orm';
import { replayCard } from '../../../core/scheduler/replay.js';
import type { StudyCard } from '../../../core/study/types.js';
import { nextServerSeq } from '../../db/seq.js';
import type { DbExecutor } from '../../db/client.js';
import { card, reviewLog, reviewUndo, settings } from '../../db/schema.js';
import { toReviewLogRecord, toStudyCard, toStudySettings } from './mappers.js';

function cardValues(studyCard: StudyCard) {
  return {
    state: studyCard.state,
    dueAt: studyCard.dueAt,
    stability: studyCard.stability,
    stabilityFast: studyCard.stabilityFast,
    difficulty: studyCard.difficulty,
    step: studyCard.step,
    reps: studyCard.reps,
    lapses: studyCard.lapses,
    lastReviewAt: studyCard.lastReviewAt,
    suspended: studyCard.suspended,
    buriedUntil: studyCard.buriedUntil,
    modelVersion: studyCard.modelVersion
  };
}

/**
 * Replay a card inside an existing transaction (used by the sync push handlers).
 * `core/scheduler.replay` is synchronous, so this stays inside better-sqlite3's
 * synchronous transaction contract.
 */
export function replayCardInTransaction(
  tx: DbExecutor,
  cardId: string,
  now: number,
  options: { persist?: boolean; deviceId?: string | null } = {}
): StudyCard {
  const settingsRow = tx.select().from(settings).get();
  if (!settingsRow) throw new Error('settings row is missing');
  const studySettings = toStudySettings(settingsRow);

  const cardRow = tx.select().from(card).where(eq(card.id, cardId)).get();
  if (!cardRow) throw new Error(`card not found: ${cardId}`);

  const stored = toStudyCard(cardRow);
  const initial: StudyCard = {
    ...stored,
    state: 0,
    dueAt: stored.createdAt,
    lastReviewAt: null,
    stability: null,
    stabilityFast: null,
    difficulty: null,
    step: 0,
    reps: 0,
    lapses: 0,
    buriedUntil: null
  };

  const logs = tx
    .select()
    .from(reviewLog)
    .where(eq(reviewLog.cardId, cardId))
    .all()
    .map(toReviewLogRecord);

  const undoIds = tx
    .select({ reviewId: reviewUndo.reviewId })
    .from(reviewUndo)
    .innerJoin(reviewLog, eq(reviewUndo.reviewId, reviewLog.id))
    .where(eq(reviewLog.cardId, cardId))
    .all()
    .map((row) => row.reviewId);

  const replayed = replayCard({
    initialCard: initial,
    storedCard: stored,
    logs,
    undoIds,
    settings: studySettings
  });

  if (options.persist) {
    const seq = nextServerSeq(tx);
    tx.update(card)
      .set({
        ...cardValues(replayed),
        updatedAt: now,
        deviceId: options.deviceId ?? null,
        serverSeq: seq
      })
      .where(eq(card.id, replayed.id))
      .run();
  }

  return replayed;
}
