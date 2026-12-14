/** Memory-state replay from review logs (C 9절, I 3절). */
import type { Grade } from 'ts-fsrs';
import { getScheduler } from './create.js';
import { applyResultCard, toSchedulerCard } from './review.js';
import type { ReviewLogRecord, StudyCard, StudySettings } from '../study/types.js';

function newCardAt(card: StudyCard, now: number): StudyCard {
  return {
    ...card,
    state: 0,
    dueAt: now,
    lastReviewAt: null,
    stability: null,
    stabilityFast: null,
    difficulty: null,
    step: 0,
    reps: 0,
    lapses: 0,
    buriedUntil: null,
    updatedAt: now
  };
}

/**
 * Replays reviews after the last reset, skipping undone logs. `initialCard` is
 * the card as it existed when created (state New, dueAt = createdAt).
 */
export function replayCard(input: {
  initialCard: StudyCard;
  storedCard?: StudyCard;
  logs: ReviewLogRecord[];
  undoIds: Iterable<string>;
  settings: StudySettings;
}): StudyCard {
  const logs = [...input.logs].sort((a, b) =>
    a.reviewTime === b.reviewTime ? a.id.localeCompare(b.id) : a.reviewTime - b.reviewTime
  );

  let startIndex = -1;
  for (let index = logs.length - 1; index >= 0; index -= 1) {
    if (logs[index].kind === 'reset') {
      startIndex = index;
      break;
    }
  }

  let card =
    startIndex === -1
      ? { ...input.initialCard }
      : newCardAt(input.initialCard, logs[startIndex].reviewTime);

  const undone = new Set(input.undoIds);
  const scheduler = getScheduler(input.settings);
  let weightsMismatch = false;

  for (let index = startIndex + 1; index < logs.length; index += 1) {
    const log = logs[index];
    if (log.kind !== 'review' || undone.has(log.id)) {
      continue;
    }

    if (log.weightsVersion !== input.settings.weightsVersion) {
      weightsMismatch = true;
    }

    const result = scheduler.review({
      card: toSchedulerCard(card),
      grade: log.rating as Grade,
      now: new Date(log.reviewTime)
    });
    card = applyResultCard(card, result.card, input.settings, log.reviewTime);
  }

  if (weightsMismatch && input.storedCard) {
    card = { ...card, dueAt: input.storedCard.dueAt };
  }

  return card;
}
