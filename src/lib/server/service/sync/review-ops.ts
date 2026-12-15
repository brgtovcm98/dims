/**
 * Sync handlers for review, reset and undo ops (F 5절, C 8~9절, I 5절).
 *
 * Card schedule columns are recalculated by the server: a review whose
 * `review_time` is newer than every valid review and whose `*_before` snapshot
 * matches the server card is applied through `core/scheduler.review`; anything
 * else is replayed from the logs. Undo restores a snapshot only when the undone
 * review is still the latest valid one.
 */
import { and, desc, eq } from 'drizzle-orm';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { replayCard } from '../../../core/scheduler/replay.js';
import { reviewCard } from '../../../core/scheduler/review.js';
import {
  isEarlierThanReset,
  restoreCardFromLog,
  MAX_UNDO_STREAK
} from '../../../core/study/undo.js';
import { createResetLog, resetCardState } from '../../../core/study/reset.js';
import type {
  ReviewLogRecord,
  ReviewLogSeed,
  StudyCard,
  StudySettings
} from '../../../core/study/types.js';
import { nextDayStart } from '../../../core/time/day.js';
import type { ReviewLogRow, SettingsRow } from '../../db/schema.js';
import { card, reviewLog, reviewUndo, settings } from '../../db/schema.js';
import { nextServerSeq } from '../../db/seq.js';
import { toReviewLogRecord, toStudyCard, toStudySettings } from '../study/mappers.js';
import { replayCardInTransaction } from '../study/review.js';
import type { SyncExecutor } from './cascade.js';
import type { OpResult, SyncContext } from './types.js';
import type { ResetPayload, ReviewPayload, UndoPayload } from '../../../shared/schema/sync.js';

function settingsOf(tx: SyncExecutor): { row: SettingsRow; study: StudySettings } {
  const row = tx.select().from(settings).get();
  if (!row) throw new Error('settings row is missing');
  return { row, study: toStudySettings(row) };
}

function logValues(
  ctx: SyncContext,
  deviceSeq: number,
  log: ReviewLogSeed
): Omit<ReviewLogRow, 'id' | 'serverSeq'> {
  return {
    cardId: log.cardId,
    kind: log.kind,
    rating: log.rating,
    reviewTime: log.reviewTime,
    stateBefore: log.stateBefore,
    dueBefore: log.dueBefore,
    lastReviewBefore: log.lastReviewBefore,
    stabilityBefore: log.stabilityBefore,
    stabilityFastBefore: log.stabilityFastBefore,
    difficultyBefore: log.difficultyBefore,
    stepBefore: log.stepBefore,
    repsBefore: log.repsBefore,
    lapsesBefore: log.lapsesBefore,
    durationMs: log.durationMs,
    deviceId: ctx.deviceId,
    deviceSeq,
    serverReceivedAt: ctx.now,
    modelVersion: log.modelVersion,
    weightsVersion: log.weightsVersion,
    buriedCardIds: log.buriedCardIds
  };
}

function reviewLogIdConflict(
  tx: SyncExecutor,
  ctx: SyncContext,
  deviceSeq: number,
  explicitId?: string
): OpResult | null {
  if (!explicitId) return null;
  const existing = tx
    .select({ deviceId: reviewLog.deviceId, deviceSeq: reviewLog.deviceSeq })
    .from(reviewLog)
    .where(eq(reviewLog.id, explicitId))
    .get();
  if (!existing) return null;
  if (existing.deviceId === ctx.deviceId && existing.deviceSeq === deviceSeq) {
    return { status: 'duplicate' };
  }
  return { status: 'rejected', reason: 'review_id_conflict' };
}

function reviewUndoIdConflict(
  tx: SyncExecutor,
  ctx: SyncContext,
  deviceSeq: number,
  explicitId?: string
): OpResult | null {
  if (!explicitId) return null;
  const existing = tx
    .select({ deviceId: reviewUndo.deviceId, deviceSeq: reviewUndo.deviceSeq })
    .from(reviewUndo)
    .where(eq(reviewUndo.id, explicitId))
    .get();
  if (!existing) return null;
  if (existing.deviceId === ctx.deviceId && existing.deviceSeq === deviceSeq) {
    return { status: 'duplicate' };
  }
  return { status: 'rejected', reason: 'review_undo_id_conflict' };
}

function insertLog(
  tx: SyncExecutor,
  ctx: SyncContext,
  deviceSeq: number,
  log: ReviewLogSeed,
  explicitId?: string
): string {
  // B 1절: review_log ids are device-created UUIDv7s. Preserve the id sent by
  // the device so its local row and the pulled server row merge by id; legacy
  // ops without an id still get a server-generated UUIDv7.
  const id = explicitId ?? uuidv7(ctx.now);
  const seq = nextServerSeq(tx);
  tx.insert(reviewLog)
    .values({ ...logValues(ctx, deviceSeq, log), id, serverSeq: seq })
    .run();
  return id;
}

function undoneReviewIds(tx: SyncExecutor, cardId: string): Set<string> {
  return new Set(
    tx
      .select({ reviewId: reviewUndo.reviewId })
      .from(reviewUndo)
      .innerJoin(reviewLog, eq(reviewUndo.reviewId, reviewLog.id))
      .where(eq(reviewLog.cardId, cardId))
      .all()
      .map((row) => row.reviewId)
  );
}

function snapshotMatches(cardValue: StudyCard, payload: ReviewPayload): boolean {
  return (
    cardValue.state === payload.state_before &&
    cardValue.dueAt === payload.due_before &&
    cardValue.lastReviewAt === payload.last_review_before &&
    cardValue.stability === payload.stability_before &&
    cardValue.stabilityFast === payload.stability_fast_before &&
    cardValue.difficulty === payload.difficulty_before &&
    cardValue.step === payload.step_before &&
    cardValue.reps === payload.reps_before &&
    cardValue.lapses === payload.lapses_before
  );
}

function logSnapshotMatches(cardValue: StudyCard, log: ReviewLogRecord): boolean {
  return (
    cardValue.state === log.stateBefore &&
    cardValue.dueAt === log.dueBefore &&
    cardValue.lastReviewAt === log.lastReviewBefore &&
    cardValue.stability === log.stabilityBefore &&
    cardValue.stabilityFast === log.stabilityFastBefore &&
    cardValue.difficulty === log.difficultyBefore &&
    cardValue.step === log.stepBefore &&
    cardValue.reps === log.repsBefore &&
    cardValue.lapses === log.lapsesBefore
  );
}

function initialCardFor(cardValue: StudyCard): StudyCard {
  return {
    ...cardValue,
    state: 0,
    dueAt: cardValue.createdAt,
    lastReviewAt: null,
    stability: null,
    stabilityFast: null,
    difficulty: null,
    step: 0,
    reps: 0,
    lapses: 0,
    buriedUntil: null
  };
}

function logComesBefore(
  left: Pick<ReviewLogRecord, 'reviewTime' | 'id'>,
  right: Pick<ReviewLogRecord, 'reviewTime' | 'id'>
): boolean {
  if (left.reviewTime !== right.reviewTime) return left.reviewTime < right.reviewTime;
  return left.id.localeCompare(right.id) < 0;
}

/**
 * Replays the valid server timeline strictly before `target` (C 9절). Used to
 * normalize snapshots written by the replay path and to verify an undo
 * snapshot before restoring it.
 */
function replayBeforeLog(
  cardValue: StudyCard,
  logs: readonly ReviewLogRecord[],
  target: Pick<ReviewLogRecord, 'reviewTime' | 'id'>,
  undone: ReadonlySet<string>,
  settings: StudySettings
): StudyCard {
  const precedingLogs = logs.filter(
    (entry) => !undone.has(entry.id) && logComesBefore(entry, target)
  );
  return replayCard({
    initialCard: initialCardFor(cardValue),
    storedCard: cardValue,
    logs: precedingLogs,
    undoIds: undone,
    settings
  });
}

/**
 * C 5절: only other active cards of the reviewed card's note are siblings.
 * Invalid/foreign ids from a buggy or malicious client are ignored before they
 * reach `review_log.buried_card_ids` or card rows.
 */
function validSiblingCardIds(
  tx: SyncExecutor,
  reviewedCardId: string,
  cardIds: readonly string[]
): string[] {
  if (cardIds.length === 0) return [];
  const reviewed = tx
    .select({ noteId: card.noteId })
    .from(card)
    .where(eq(card.id, reviewedCardId))
    .get();
  if (!reviewed) return [];

  const valid: string[] = [];
  for (const id of new Set(cardIds)) {
    if (id === reviewedCardId) continue;
    const row = tx
      .select({ noteId: card.noteId, deletedAt: card.deletedAt })
      .from(card)
      .where(eq(card.id, id))
      .get();
    if (!row || row.deletedAt !== null || row.noteId !== reviewed.noteId) continue;
    valid.push(id);
  }
  return valid;
}

function buryCards(
  tx: SyncExecutor,
  ctx: SyncContext,
  settingsRow: SettingsRow,
  cardIds: readonly string[],
  reviewedCardId: string,
  reviewTime: number
): void {
  if (cardIds.length === 0) return;
  const reviewed = tx
    .select({ noteId: card.noteId })
    .from(card)
    .where(eq(card.id, reviewedCardId))
    .get();
  if (!reviewed) return;
  // F 5절 5단: the bury horizon follows the review time, not the server
  // receive time, so a late offline review buries siblings exactly as the
  // device did.
  const until = nextDayStart(reviewTime, settingsRow.timezone, settingsRow.dayStartHour);
  for (const id of new Set(cardIds)) {
    if (id === reviewedCardId) continue;
    const row = tx.select().from(card).where(eq(card.id, id)).get();
    if (!row || row.deletedAt !== null || row.noteId !== reviewed.noteId) continue;
    const seq = nextServerSeq(tx);
    tx.update(card)
      .set({
        buriedUntil: until,
        updatedAt: ctx.now,
        deviceId: ctx.deviceId,
        serverSeq: seq
      })
      .where(eq(card.id, id))
      .run();
  }
}

function updateCardFromResult(tx: SyncExecutor, ctx: SyncContext, result: StudyCard): void {
  const seq = nextServerSeq(tx);
  tx.update(card)
    .set({
      state: result.state,
      dueAt: result.dueAt,
      stability: result.stability,
      stabilityFast: result.stabilityFast,
      difficulty: result.difficulty,
      step: result.step,
      reps: result.reps,
      lapses: result.lapses,
      lastReviewAt: result.lastReviewAt,
      suspended: result.suspended,
      buriedUntil: result.buriedUntil,
      modelVersion: result.modelVersion,
      updatedAt: ctx.now,
      deviceId: ctx.deviceId,
      serverSeq: seq
    })
    .where(eq(card.id, result.id))
    .run();
}

export function handleReview(
  tx: SyncExecutor,
  ctx: SyncContext,
  deviceSeq: number,
  payload: ReviewPayload
): OpResult {
  const idConflict = reviewLogIdConflict(tx, ctx, deviceSeq, payload.id);
  if (idConflict) return idConflict;
  const { row: settingsRow, study: studySettings } = settingsOf(tx);
  const cardRow = tx.select().from(card).where(eq(card.id, payload.card_id)).get();
  const buriedCardIds = validSiblingCardIds(tx, payload.card_id, payload.buried_card_ids);

  // F 5절: a review that arrives after the note was deleted is only logged.
  if (!cardRow || cardRow.deletedAt !== null) {
    insertLog(
      tx,
      ctx,
      deviceSeq,
      {
        cardId: payload.card_id,
        kind: 'review',
        rating: payload.rating,
        reviewTime: payload.review_time,
        stateBefore: payload.state_before,
        dueBefore: payload.due_before,
        lastReviewBefore: payload.last_review_before,
        stabilityBefore: payload.stability_before,
        stabilityFastBefore: payload.stability_fast_before,
        difficultyBefore: payload.difficulty_before,
        stepBefore: payload.step_before,
        repsBefore: payload.reps_before,
        lapsesBefore: payload.lapses_before,
        durationMs: payload.duration_ms,
        modelVersion: studySettings.model,
        weightsVersion: studySettings.weightsVersion,
        buriedCardIds
      },
      payload.id
    );
    return { status: 'applied' };
  }

  const undone = undoneReviewIds(tx, payload.card_id);
  const validLogs = tx
    .select()
    .from(reviewLog)
    .where(and(eq(reviewLog.cardId, payload.card_id), eq(reviewLog.kind, 'review')))
    .orderBy(desc(reviewLog.reviewTime))
    .all()
    .map(toReviewLogRecord)
    .filter((entry) => !undone.has(entry.id));

  const latestTime = validLogs.reduce((max, entry) => Math.max(max, entry.reviewTime), -1);
  const before = toStudyCard(cardRow);

  let createdLog: ReviewLogSeed;
  let resultCard: StudyCard;

  if (payload.review_time > latestTime && snapshotMatches(before, payload)) {
    const applied = reviewCard({
      card: before,
      rating: payload.rating as 1 | 2 | 3 | 4,
      now: payload.review_time,
      durationMs: payload.duration_ms,
      settings: studySettings
    });
    createdLog = {
      ...applied.log,
      reviewTime: payload.review_time,
      modelVersion: studySettings.model,
      weightsVersion: studySettings.weightsVersion,
      buriedCardIds
    };
    resultCard = applied.card;
  } else {
    // Two devices reviewed the same card offline, or the review is older:
    // keep the append-only log and replay every valid review (C 9절). The
    // stored snapshot must describe the server timeline before this log, not
    // the device's stale local card, or a later undo would roll back another
    // device's review.
    const logId = payload.id ?? uuidv7(ctx.now);
    const allLogs = tx
      .select()
      .from(reviewLog)
      .where(eq(reviewLog.cardId, payload.card_id))
      .all()
      .map(toReviewLogRecord);
    const timelineBefore = replayBeforeLog(
      before,
      allLogs,
      { reviewTime: payload.review_time, id: logId },
      undone,
      studySettings
    );
    createdLog = {
      cardId: payload.card_id,
      kind: 'review',
      rating: payload.rating,
      reviewTime: payload.review_time,
      stateBefore: timelineBefore.state,
      dueBefore: timelineBefore.dueAt,
      lastReviewBefore: timelineBefore.lastReviewAt,
      stabilityBefore: timelineBefore.stability,
      stabilityFastBefore: timelineBefore.stabilityFast,
      difficultyBefore: timelineBefore.difficulty,
      stepBefore: timelineBefore.step,
      repsBefore: timelineBefore.reps,
      lapsesBefore: timelineBefore.lapses,
      durationMs: payload.duration_ms,
      modelVersion: studySettings.model,
      weightsVersion: studySettings.weightsVersion,
      buriedCardIds
    };

    insertLog(tx, ctx, deviceSeq, createdLog, logId);
    replayCardInTransaction(tx, payload.card_id, ctx.now, {
      persist: true,
      deviceId: ctx.deviceId
    });
    buryCards(tx, ctx, settingsRow, buriedCardIds, payload.card_id, payload.review_time);
    return { status: 'applied' };
  }

  insertLog(tx, ctx, deviceSeq, createdLog, payload.id);
  updateCardFromResult(tx, ctx, resultCard);
  buryCards(tx, ctx, settingsRow, buriedCardIds, payload.card_id, payload.review_time);
  return { status: 'applied' };
}

export function handleReset(
  tx: SyncExecutor,
  ctx: SyncContext,
  deviceSeq: number,
  payload: ResetPayload
): OpResult {
  const idConflict = reviewLogIdConflict(tx, ctx, deviceSeq, payload.id);
  if (idConflict) return idConflict;
  const { study } = settingsOf(tx);
  const cardRow = tx.select().from(card).where(eq(card.id, payload.card_id)).get();
  if (!cardRow) {
    return { status: 'rejected', reason: 'card_missing' };
  }

  const before = toStudyCard(cardRow);
  const reviewTime = payload.review_time ?? ctx.now;
  const resetLogId = insertLog(
    tx,
    ctx,
    deviceSeq,
    createResetLog(before, reviewTime, study),
    payload.id
  );

  // C 8절: on a deleted card the reset is only logged (same as reviews that
  // arrive after a delete); schedule columns are untouched.
  if (cardRow.deletedAt !== null) {
    return { status: 'applied' };
  }

  // A reset that arrives late does not erase reviews that happened after it.
  const undone = undoneReviewIds(tx, payload.card_id);
  const laterReview = tx
    .select()
    .from(reviewLog)
    .where(and(eq(reviewLog.cardId, payload.card_id), eq(reviewLog.kind, 'review')))
    .all()
    .some(
      (entry) =>
        !undone.has(entry.id) &&
        (entry.reviewTime > reviewTime ||
          (entry.reviewTime === reviewTime && entry.id > resetLogId))
    );

  if (laterReview) {
    replayCardInTransaction(tx, payload.card_id, ctx.now, {
      persist: true,
      deviceId: ctx.deviceId
    });
    return { status: 'applied' };
  }

  const after = resetCardState(before, reviewTime);
  updateCardFromResult(tx, ctx, after);
  return { status: 'applied' };
}

export function handleUndo(
  tx: SyncExecutor,
  ctx: SyncContext,
  deviceSeq: number,
  payload: UndoPayload
): OpResult {
  const idConflict = reviewUndoIdConflict(tx, ctx, deviceSeq, payload.id);
  if (idConflict) return idConflict;
  const cardRow = tx.select().from(card).where(eq(card.id, payload.card_id)).get();
  if (!cardRow) {
    return { status: 'rejected', reason: 'card_missing' };
  }

  const undoRows = tx
    .select({ reviewId: reviewUndo.reviewId })
    .from(reviewUndo)
    .innerJoin(reviewLog, eq(reviewUndo.reviewId, reviewLog.id))
    .where(eq(reviewLog.cardId, payload.card_id))
    .all();
  if (undoRows.length >= MAX_UNDO_STREAK) {
    return { status: 'rejected', reason: 'undo_limit' };
  }

  const undone = new Set(undoRows.map((row) => row.reviewId));
  const logs = tx
    .select()
    .from(reviewLog)
    .where(eq(reviewLog.cardId, payload.card_id))
    .orderBy(desc(reviewLog.reviewTime), desc(reviewLog.id))
    .all()
    .map(toReviewLogRecord);

  const target = payload.review_id
    ? logs.find((entry) => entry.id === payload.review_id)
    : logs.find((entry) => entry.kind === 'review' && !undone.has(entry.id));

  if (!target || target.kind !== 'review') {
    return { status: 'rejected', reason: 'undo_not_found' };
  }
  if (undone.has(target.id)) {
    return { status: 'rejected', reason: 'already_undone' };
  }

  // C 8절: a review earlier than the card's last reset cannot be undone.
  const lastReset = tx
    .select({ reviewTime: reviewLog.reviewTime })
    .from(reviewLog)
    .where(and(eq(reviewLog.cardId, payload.card_id), eq(reviewLog.kind, 'reset')))
    .orderBy(desc(reviewLog.reviewTime))
    .get();
  if (isEarlierThanReset(target, lastReset?.reviewTime ?? null)) {
    return { status: 'rejected', reason: 'already_reset' };
  }

  const seq = nextServerSeq(tx);
  tx.insert(reviewUndo)
    .values({
      id: payload.id ?? uuidv7(ctx.now),
      reviewId: target.id,
      createdAt: payload.created_at ?? ctx.now,
      deviceId: ctx.deviceId,
      deviceSeq,
      serverSeq: seq
    })
    .run();

  // C 8절: unbury the siblings this review buried, even when replaying.
  const unburyIds = new Set(target.buriedCardIds);
  for (const id of unburyIds) {
    const sibling = tx.select().from(card).where(eq(card.id, id)).get();
    if (
      !sibling ||
      sibling.deletedAt !== null ||
      sibling.buriedUntil === null ||
      sibling.noteId !== cardRow.noteId
    ) {
      continue;
    }
    const unburySeq = nextServerSeq(tx);
    tx.update(card)
      .set({
        buriedUntil: null,
        updatedAt: ctx.now,
        deviceId: ctx.deviceId,
        serverSeq: unburySeq
      })
      .where(eq(card.id, id))
      .run();
  }

  // C 8절: on a deleted card the undo is only logged (same as reviews that
  // arrive after a delete); the card row itself stays untouched.
  if (cardRow.deletedAt !== null) {
    return { status: 'applied' };
  }

  const isLatest = !logs.some(
    (entry) =>
      entry.kind === 'review' &&
      entry.id !== target.id &&
      !undone.has(entry.id) &&
      (entry.reviewTime > target.reviewTime ||
        (entry.reviewTime === target.reviewTime && entry.id > target.id))
  );

  if (isLatest) {
    const currentCard = toStudyCard(cardRow);
    const expectedBefore = replayBeforeLog(
      currentCard,
      logs,
      { reviewTime: target.reviewTime, id: target.id },
      undone,
      settingsOf(tx).study
    );
    if (logSnapshotMatches(expectedBefore, target)) {
      updateCardFromResult(tx, ctx, restoreCardFromLog(currentCard, target, ctx.now));
      return { status: 'applied' };
    }
  }

  replayCardInTransaction(tx, payload.card_id, ctx.now, {
    persist: true,
    deviceId: ctx.deviceId
  });

  return { status: 'applied' };
}
