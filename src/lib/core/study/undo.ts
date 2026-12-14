/** Undo snapshots and sibling unburying (C 8절). */
import type { OutboxOp, ReviewLogRecord, StudyCard } from './types.js';

export const MAX_UNDO_STREAK = 10;

export function assertUndoAllowed(undoCountInSession: number): void {
  if (undoCountInSession >= MAX_UNDO_STREAK) {
    throw new Error(`undo limit reached (${MAX_UNDO_STREAK})`);
  }
}

/**
 * C 8절: a review earlier than the card's last reset cannot be undone — the
 * reset is an intentional wipe, so restoring an older snapshot must not roll
 * it back. Callers reject with the `already_reset` reason.
 */
export function isEarlierThanReset(
  target: Pick<ReviewLogRecord, 'reviewTime'>,
  lastResetTime: number | null
): boolean {
  return lastResetTime !== null && target.reviewTime < lastResetTime;
}

/** Restores the card columns snapshot captured before the review. */
export function restoreCardFromLog(card: StudyCard, log: ReviewLogRecord, now: number): StudyCard {
  if (log.kind !== 'review') {
    throw new Error('only review logs can be undone');
  }

  return {
    ...card,
    state: log.stateBefore as StudyCard['state'],
    dueAt: log.dueBefore,
    lastReviewAt: log.lastReviewBefore,
    stability: log.stabilityBefore,
    stabilityFast: log.stabilityFastBefore,
    difficulty: log.difficultyBefore,
    step: log.stepBefore,
    reps: log.repsBefore,
    lapses: log.lapsesBefore,
    updatedAt: now
  };
}

export function planUndo(input: {
  card: StudyCard;
  log: ReviewLogRecord;
  siblings: StudyCard[];
  now: number;
  undoCountInSession: number;
}): { card: StudyCard; unburiedCards: StudyCard[]; ops: OutboxOp[] } {
  assertUndoAllowed(input.undoCountInSession);

  const card = restoreCardFromLog(input.card, input.log, input.now);
  const buriedIds = new Set(input.log.buriedCardIds);
  const unburiedCards: StudyCard[] = [];
  const ops: OutboxOp[] = [];

  for (const sibling of input.siblings) {
    if (!buriedIds.has(sibling.id) || sibling.buriedUntil === null) {
      continue;
    }

    unburiedCards.push({
      ...sibling,
      buriedUntil: null,
      updatedAt: input.now
    });
    ops.push({
      kind: 'upsert',
      entity: 'card',
      entityId: sibling.id,
      payload: { buried_until: null }
    });
  }

  return { card, unburiedCards, ops };
}
