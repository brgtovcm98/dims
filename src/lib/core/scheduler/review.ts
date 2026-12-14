/**
 * Review mapping between Dims card rows and ts-fsrs 6 (C 1~2절, I 3절).
 */
import { Rating, State, type Grade } from 'ts-fsrs';
import type { StudyCard, StudySettings, ReviewLogSeed } from '../study/types.js';
import { getScheduler, type DimsScheduler } from './create.js';

type FsrsCard = Parameters<DimsScheduler['review']>[0]['card'];
type FsrsResultCard = ReturnType<DimsScheduler['review']>['card'];

const DAY_MS = 86_400_000;

type ScheduleStatus = 'new' | 'learning' | 'review';

function scheduleStatusFor(state: number): ScheduleStatus {
  switch (state) {
    case State.Learning:
      return 'learning';
    case State.Review:
      return 'review';
    case State.Relearning:
      return 'learning';
    default:
      return 'new';
  }
}

function scheduledDaysFor(card: StudyCard): number {
  if (card.lastReviewAt === null) {
    return 0;
  }
  return Math.max(0, (card.dueAt - card.lastReviewAt) / DAY_MS);
}

/** Maps a Dims card to the ts-fsrs input shape. */
export function toSchedulerCard(card: StudyCard): FsrsCard {
  return {
    cardId: card.id,
    stability: card.stability ?? 0,
    stabilityFast: card.stabilityFast ?? 0,
    difficulty: card.difficulty ?? 0,
    state: card.state,
    scheduleStatus: scheduleStatusFor(card.state),
    dueAt: new Date(card.dueAt),
    lastReviewAt: card.lastReviewAt === null ? null : new Date(card.lastReviewAt),
    reps: card.reps,
    lapses: card.lapses,
    scheduledDays: scheduledDaysFor(card),
    learningStep: card.step
  };
}

export function applyResultCard(
  card: StudyCard,
  result: FsrsResultCard,
  settings: StudySettings,
  now: number
): StudyCard {
  return {
    ...card,
    state: result.state as StudyCard['state'],
    dueAt: result.dueAt.getTime(),
    stability: result.stability,
    stabilityFast: result.stabilityFast,
    difficulty: result.difficulty,
    step: result.learningStep,
    reps: result.reps,
    lapses: result.lapses,
    lastReviewAt: result.lastReviewAt === null ? null : result.lastReviewAt.getTime(),
    modelVersion: settings.model,
    updatedAt: now
  };
}

export function createReviewLog(
  before: StudyCard,
  rating: number,
  now: number,
  durationMs: number,
  settings: StudySettings
): ReviewLogSeed {
  return {
    cardId: before.id,
    kind: 'review',
    rating,
    reviewTime: now,
    stateBefore: before.state,
    dueBefore: before.dueAt,
    lastReviewBefore: before.lastReviewAt,
    stabilityBefore: before.stability,
    stabilityFastBefore: before.stabilityFast,
    difficultyBefore: before.difficulty,
    stepBefore: before.step,
    repsBefore: before.reps,
    lapsesBefore: before.lapses,
    durationMs: Math.min(Math.max(0, durationMs), 60_000),
    modelVersion: settings.model,
    weightsVersion: settings.weightsVersion,
    buriedCardIds: []
  };
}

export function reviewCard(input: {
  card: StudyCard;
  rating: Grade;
  now: number;
  durationMs: number;
  settings: StudySettings;
}): { card: StudyCard; log: ReviewLogSeed; scheduler: DimsScheduler } {
  const scheduler = getScheduler(input.settings);
  const result = scheduler.review({
    card: toSchedulerCard(input.card),
    grade: input.rating,
    now: new Date(input.now)
  });

  return {
    card: applyResultCard(input.card, result.card, input.settings, input.now),
    log: createReviewLog(input.card, input.rating, input.now, input.durationMs, input.settings),
    scheduler
  };
}

export interface PreviewInterval {
  rating: Rating;
  dueAt: number;
  intervalMs: number;
}

/** Intervals shown on the four rating buttons (C 2절). */
export function previewIntervals(input: {
  card: StudyCard;
  now: number;
  settings: StudySettings;
}): PreviewInterval[] {
  const scheduler = getScheduler(input.settings);
  const preview = scheduler.preview({
    card: toSchedulerCard(input.card),
    now: new Date(input.now)
  });

  const result: PreviewInterval[] = [];
  for (const item of preview) {
    result.push({
      rating: item.grade,
      dueAt: item.card.dueAt.getTime(),
      intervalMs: item.card.dueAt.getTime() - input.now
    });
  }
  return result.sort((a, b) => a.rating - b.rating);
}
