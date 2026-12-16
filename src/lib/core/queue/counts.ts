/** Daily-limit counters and learning-step durations (C 4절). */
import { State } from 'ts-fsrs';
import type { QueueCardInput, StudySettings } from '../study/types.js';
import { parseSteps } from '../time/steps.js';

const DAY_MINUTES = 24 * 60;

export function stepUnitMinutes(unit: string): number {
  const match = /^(\d+(?:\.\d+)?)([mhd])$/.exec(unit);
  if (!match) {
    throw new Error(`invalid learning step: ${unit}`);
  }
  const value = Number(match[1]);
  switch (match[2]) {
    case 'h':
      return value * 60;
    case 'd':
      return value * DAY_MINUTES;
    default:
      return value;
  }
}

/** Duration of the card's current (re)learning step; day or more means daily. */
export function cardStepMinutes(card: QueueCardInput, settings: StudySettings): number {
  if (card.state !== State.Learning && card.state !== State.Relearning) {
    return DAY_MINUTES;
  }

  const steps = parseSteps(
    card.state === State.Learning ? settings.learningSteps : settings.relearningSteps
  );
  const unit = steps[card.step];
  return unit === undefined ? DAY_MINUTES : stepUnitMinutes(unit);
}

export interface DailyLimits {
  newIntroducedToday: number;
  reviewUsedToday: number;
  newRemaining: number;
  reviewRemaining: number;
}

export function computeDailyLimits(input: {
  settings: StudySettings;
  logsToday: Array<{ cardId: string; kind: string; stateBefore: number }>;
}): DailyLimits {
  const reviews = input.logsToday.filter((log) => log.kind === 'review');
  const newCardIds = new Set(
    reviews.filter((log) => log.stateBefore === 0).map((log) => log.cardId)
  );

  return {
    newIntroducedToday: newCardIds.size,
    reviewUsedToday: reviews.length,
    newRemaining: Math.max(0, input.settings.newPerDay - newCardIds.size),
    reviewRemaining: Math.max(0, input.settings.reviewsPerDay - reviews.length)
  };
}
