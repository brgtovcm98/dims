/** Reset-to-New (C 6절). */
import type { ReviewLogSeed, StudyCard, StudySettings } from './types.js';

export function resetCardState(card: StudyCard, now: number): StudyCard {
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

export function createResetLog(
  card: StudyCard,
  now: number,
  settings: StudySettings
): ReviewLogSeed {
  return {
    cardId: card.id,
    kind: 'reset',
    rating: 0,
    reviewTime: now,
    stateBefore: card.state,
    dueBefore: card.dueAt,
    lastReviewBefore: card.lastReviewAt,
    stabilityBefore: card.stability,
    stabilityFastBefore: card.stabilityFast,
    difficultyBefore: card.difficulty,
    stepBefore: card.step,
    repsBefore: card.reps,
    lapsesBefore: card.lapses,
    durationMs: 0,
    modelVersion: settings.model,
    weightsVersion: settings.weightsVersion,
    buriedCardIds: []
  };
}
