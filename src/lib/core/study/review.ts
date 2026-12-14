/** Review planning: bury siblings + leech ops (C 5·7절, F 3절). */
import type { OutboxOp, ReviewLogSeed, StudyCard, StudySettings } from './types.js';
import { reviewCard } from '../scheduler/review.js';
import { buildLeechOps, checkLeech } from '../scheduler/leech.js';
import type { Grade } from 'ts-fsrs';

export interface ReviewPlan {
  card: StudyCard;
  log: ReviewLogSeed;
  buriedCards: StudyCard[];
  ops: OutboxOp[];
  leech: { leech: boolean; notify: boolean };
}

export function planReview(input: {
  card: StudyCard;
  siblings: StudyCard[];
  rating: Grade;
  now: number;
  durationMs: number;
  settings: StudySettings;
  nextDayStart: number;
}): ReviewPlan {
  const reviewed = reviewCard(input);
  const ops: OutboxOp[] = [];
  const buriedCards: StudyCard[] = [];

  if (input.settings.burySiblings) {
    for (const sibling of input.siblings) {
      if (sibling.id === input.card.id || sibling.deletedAt !== null) {
        continue;
      }

      const alreadyBuried =
        sibling.buriedUntil !== null && sibling.buriedUntil >= input.nextDayStart;
      if (alreadyBuried) {
        continue;
      }

      buriedCards.push({
        ...sibling,
        buriedUntil: input.nextDayStart,
        updatedAt: input.now
      });
      ops.push({
        kind: 'upsert',
        entity: 'card',
        entityId: sibling.id,
        payload: { buried_until: input.nextDayStart }
      });
    }
  }

  reviewed.log.buriedCardIds = buriedCards.map((card) => card.id);

  const leech = checkLeech(input.card.lapses, reviewed.card.lapses, input.settings.leechThreshold);
  if (leech.notify) {
    ops.push(
      ...buildLeechOps({
        noteId: input.card.noteId,
        cardId: input.card.id,
        settings: input.settings
      })
    );
    if (input.settings.leechAction === 'tag_and_suspend') {
      reviewed.card = { ...reviewed.card, suspended: true };
    }
  }

  return {
    card: reviewed.card,
    log: reviewed.log,
    buriedCards,
    ops,
    leech
  };
}
