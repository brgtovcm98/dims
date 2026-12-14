import { and, desc, eq } from 'drizzle-orm';
import type { Grade } from 'ts-fsrs';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { replayCard } from '../../../core/scheduler/replay.js';
import { nextDayStart } from '../../../core/time/day.js';
import { planUndo, isEarlierThanReset, MAX_UNDO_STREAK } from '../../../core/study/undo.js';
import { createResetLog, resetCardState } from '../../../core/study/reset.js';
import { planReview } from '../../../core/study/review.js';
import type { ReviewLogRecord, StudyCard } from '../../../core/study/types.js';
import { nextServerSeq } from '../../db/seq.js';
import type { DbExecutor } from '../../db/client.js';
import { card, noteTag, reviewLog, reviewUndo, settings } from '../../db/schema.js';
import { LEECH_TAG } from '../../../core/scheduler/leech.js';
import { toReviewLogRecord, toStudyCard, toStudySettings, type StudyContext } from './mappers.js';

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

export interface RecordReviewInput {
  cardId: string;
  rating: Grade;
  durationMs: number;
}

export interface RecordReviewResult {
  card: StudyCard;
  log: ReturnType<typeof planReview>['log'];
  buriedCards: StudyCard[];
  leech: ReturnType<typeof planReview>['leech'];
}

export function recordReview(ctx: StudyContext, input: RecordReviewInput): RecordReviewResult {
  return ctx.db.transaction((tx) => {
    const settingsRow = tx.select().from(settings).get();
    if (!settingsRow) throw new Error('settings row is missing');
    const studySettings = toStudySettings(settingsRow);

    const cardRow = tx.select().from(card).where(eq(card.id, input.cardId)).get();
    if (!cardRow || cardRow.deletedAt !== null) {
      throw new Error(`card not found: ${input.cardId}`);
    }

    const siblings = tx
      .select()
      .from(card)
      .where(eq(card.noteId, cardRow.noteId))
      .all()
      .map(toStudyCard);

    const plan = planReview({
      card: toStudyCard(cardRow),
      siblings,
      rating: input.rating,
      now: ctx.now,
      durationMs: input.durationMs,
      settings: studySettings,
      nextDayStart: nextDayStart(ctx.now, studySettings.timezone, studySettings.dayStartHour)
    });

    const reviewedSeq = nextServerSeq(tx);
    tx.update(card)
      .set({
        ...cardValues(plan.card),
        updatedAt: ctx.now,
        deviceId: ctx.deviceId,
        serverSeq: reviewedSeq
      })
      .where(eq(card.id, plan.card.id))
      .run();

    const logSeq = nextServerSeq(tx);
    tx.insert(reviewLog)
      .values({
        ...plan.log,
        id: uuidv7(ctx.now),
        deviceId: ctx.deviceId,
        deviceSeq: ctx.deviceSeq,
        serverSeq: logSeq,
        serverReceivedAt: ctx.now
      })
      .run();

    for (const buried of plan.buriedCards) {
      const seq = nextServerSeq(tx);
      tx.update(card)
        .set({
          buriedUntil: buried.buriedUntil,
          updatedAt: ctx.now,
          deviceId: ctx.deviceId,
          serverSeq: seq
        })
        .where(eq(card.id, buried.id))
        .run();
    }

    if (plan.leech.notify) {
      const existingTag = tx
        .select()
        .from(noteTag)
        .where(and(eq(noteTag.noteId, plan.card.noteId), eq(noteTag.tag, LEECH_TAG)))
        .get();
      const tagSeq = nextServerSeq(tx);

      if (existingTag) {
        tx.update(noteTag)
          .set({
            deletedAt: null,
            updatedAt: ctx.now,
            deviceId: ctx.deviceId,
            serverSeq: tagSeq
          })
          .where(and(eq(noteTag.noteId, plan.card.noteId), eq(noteTag.tag, LEECH_TAG)))
          .run();
      } else {
        tx.insert(noteTag)
          .values({
            noteId: plan.card.noteId,
            tag: LEECH_TAG,
            createdAt: ctx.now,
            updatedAt: ctx.now,
            deletedAt: null,
            deviceId: ctx.deviceId,
            serverSeq: tagSeq
          })
          .run();
      }
    }

    return {
      card: plan.card,
      log: plan.log,
      buriedCards: plan.buriedCards,
      leech: plan.leech
    };
  });
}

export interface UndoInput {
  cardId: string;
  /** Sync op may name the exact review; the UI path omits it (C 8절). */
  reviewId?: string;
}

export function undoLastReview(
  ctx: StudyContext,
  input: UndoInput
): { card: StudyCard; log: ReviewLogRecord; unburiedCards: StudyCard[] } {
  return ctx.db.transaction((tx) => {
    const cardRow = tx.select().from(card).where(eq(card.id, input.cardId)).get();
    if (!cardRow) throw new Error(`card not found: ${input.cardId}`);

    const undoneRows = tx
      .select({ reviewId: reviewUndo.reviewId })
      .from(reviewUndo)
      .innerJoin(reviewLog, eq(reviewUndo.reviewId, reviewLog.id))
      .where(eq(reviewLog.cardId, input.cardId))
      .all();

    if (undoneRows.length >= MAX_UNDO_STREAK) {
      throw new Error(`undo limit reached (${MAX_UNDO_STREAK})`);
    }

    const undone = new Set(undoneRows.map((row) => row.reviewId));
    const logs = tx
      .select()
      .from(reviewLog)
      .where(eq(reviewLog.cardId, input.cardId))
      .orderBy(desc(reviewLog.reviewTime), desc(reviewLog.id))
      .all()
      .map(toReviewLogRecord);

    const log = input.reviewId
      ? logs.find((entry) => entry.id === input.reviewId)
      : logs.find((entry) => entry.kind === 'review' && !undone.has(entry.id));

    if (!log || log.kind !== 'review' || undone.has(log.id)) {
      throw new Error('no review to undo');
    }

    // C 8절: a review earlier than the card's last reset cannot be undone.
    const lastReset = tx
      .select({ reviewTime: reviewLog.reviewTime })
      .from(reviewLog)
      .where(and(eq(reviewLog.cardId, input.cardId), eq(reviewLog.kind, 'reset')))
      .orderBy(desc(reviewLog.reviewTime))
      .get();
    if (isEarlierThanReset(log, lastReset?.reviewTime ?? null)) {
      throw new Error('already_reset');
    }

    const undoSeq = nextServerSeq(tx);
    tx.insert(reviewUndo)
      .values({
        id: uuidv7(ctx.now),
        reviewId: log.id,
        createdAt: ctx.now,
        deviceId: ctx.deviceId,
        deviceSeq: ctx.deviceSeq,
        serverSeq: undoSeq
      })
      .run();

    const siblings = tx
      .select()
      .from(card)
      .where(eq(card.noteId, cardRow.noteId))
      .all()
      .map(toStudyCard);

    // C 8절 / F 5절: only the server's latest valid review may be restored from
    // its snapshot. An older review is undone by replaying the remaining logs.
    const isLatest = !logs.some(
      (entry) =>
        entry.kind === 'review' &&
        !undone.has(entry.id) &&
        entry.id !== log.id &&
        (entry.reviewTime > log.reviewTime ||
          (entry.reviewTime === log.reviewTime && entry.id > log.id))
    );

    const unburiedCards = siblings.filter(
      (sibling) => log.buriedCardIds.includes(sibling.id) && sibling.buriedUntil !== null
    );
    for (const unburied of unburiedCards) {
      const seq = nextServerSeq(tx);
      tx.update(card)
        .set({
          buriedUntil: null,
          updatedAt: ctx.now,
          deviceId: ctx.deviceId,
          serverSeq: seq
        })
        .where(eq(card.id, unburied.id))
        .run();
    }

    // C 8절: on a deleted card the undo is only logged; the card row stays
    // untouched (same as reviews that arrive after a delete).
    if (cardRow.deletedAt !== null) {
      return { card: toStudyCard(cardRow), log, unburiedCards };
    }

    if (!isLatest) {
      const replayed = replayCardInTransaction(tx, input.cardId, ctx.now, {
        persist: true,
        deviceId: ctx.deviceId
      });
      return { card: replayed, log, unburiedCards };
    }

    const plan = planUndo({
      card: toStudyCard(cardRow),
      log,
      siblings,
      now: ctx.now,
      undoCountInSession: undoneRows.length
    });

    const cardSeq = nextServerSeq(tx);
    tx.update(card)
      .set({
        ...cardValues(plan.card),
        updatedAt: ctx.now,
        deviceId: ctx.deviceId,
        serverSeq: cardSeq
      })
      .where(eq(card.id, plan.card.id))
      .run();

    return { card: plan.card, log, unburiedCards };
  });
}

export function resetCard(
  ctx: StudyContext,
  input: { cardId: string }
): { card: StudyCard; log: ReturnType<typeof createResetLog> } {
  return ctx.db.transaction((tx) => {
    const settingsRow = tx.select().from(settings).get();
    if (!settingsRow) throw new Error('settings row is missing');
    const studySettings = toStudySettings(settingsRow);

    const cardRow = tx.select().from(card).where(eq(card.id, input.cardId)).get();
    if (!cardRow) throw new Error(`card not found: ${input.cardId}`);

    const before = toStudyCard(cardRow);
    const after = resetCardState(before, ctx.now);
    const log = createResetLog(before, ctx.now, studySettings);

    // C 8절: on a deleted card the reset is only logged (same as reviews
    // that arrive after a delete); schedule columns are untouched.
    const deleted = cardRow.deletedAt !== null;
    if (!deleted) {
      const cardSeq = nextServerSeq(tx);
      tx.update(card)
        .set({
          ...cardValues(after),
          updatedAt: ctx.now,
          deviceId: ctx.deviceId,
          serverSeq: cardSeq
        })
        .where(eq(card.id, after.id))
        .run();
    }

    const logSeq = nextServerSeq(tx);
    tx.insert(reviewLog)
      .values({
        ...log,
        id: uuidv7(ctx.now),
        deviceId: ctx.deviceId,
        deviceSeq: ctx.deviceSeq,
        serverSeq: logSeq,
        serverReceivedAt: ctx.now
      })
      .run();

    return { card: deleted ? before : after, log };
  });
}

export function replayCardState(
  ctx: StudyContext,
  input: { cardId: string; persist?: boolean }
): StudyCard {
  return ctx.db.transaction((tx) =>
    replayCardInTransaction(tx, input.cardId, ctx.now, {
      persist: input.persist ?? false,
      deviceId: ctx.deviceId
    })
  );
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
