import { describe, expect, it } from 'vitest';
import { Rating, State } from 'ts-fsrs';
import type { StudyCard, StudySettings } from '../study/types.js';
import { previewIntervals, reviewCard } from './review.js';

const NOW = Date.parse('2026-01-01T10:00:00.000Z');
const MINUTE = 60_000;

const settings: StudySettings = {
  timezone: 'UTC',
  dayStartHour: 4,
  desiredRetention: 0.9,
  learningSteps: '1m 10m',
  relearningSteps: '10m',
  maximumInterval: 36500,
  enableFuzz: false,
  newPerDay: 20,
  reviewsPerDay: 200,
  burySiblings: true,
  leechThreshold: 8,
  leechAction: 'tag_and_suspend',
  model: 'FSRS-7',
  weights: [],
  weightsVersion: 1,
  updatedAt: NOW
};

function card(overrides: Partial<StudyCard> = {}): StudyCard {
  return {
    id: 'card-1',
    noteId: 'note-1',
    deckId: 'deck-1',
    templateId: null,
    cardOrd: 0,
    state: 0,
    dueAt: NOW,
    stability: null,
    stabilityFast: null,
    difficulty: null,
    step: 0,
    reps: 0,
    lapses: 0,
    lastReviewAt: null,
    suspended: false,
    buriedUntil: null,
    modelVersion: 'FSRS-7',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides
  };
}

describe('scheduler review mapping', () => {
  it('moves a new card Good → Learning (10m) → Review (test 1)', () => {
    const first = reviewCard({
      card: card(),
      rating: Rating.Good,
      now: NOW,
      durationMs: 1200,
      settings
    });

    expect(first.card.state).toBe(State.Learning);
    expect(first.card.dueAt).toBe(NOW + 10 * MINUTE);
    expect(first.log.stateBefore).toBe(State.New);
    expect(first.log.rating).toBe(Rating.Good);

    const second = reviewCard({
      card: first.card,
      rating: Rating.Good,
      now: NOW + 10 * MINUTE,
      durationMs: 900,
      settings
    });

    expect(second.card.state).toBe(State.Review);
    expect(second.card.reps).toBe(2);
    expect(second.card.lapses).toBe(0);
  });

  it('moves Review Again → Relearning and increments lapses (test 2)', () => {
    const reviewCardState = card({
      state: State.Review,
      dueAt: NOW,
      stability: 10,
      stabilityFast: 12,
      difficulty: 5,
      reps: 4,
      lapses: 2,
      lastReviewAt: NOW - 86_400_000,
      step: 0
    });

    const result = reviewCard({
      card: reviewCardState,
      rating: Rating.Again,
      now: NOW,
      durationMs: 3_000,
      settings
    });

    expect(result.card.state).toBe(State.Relearning);
    expect(result.card.lapses).toBe(3);
    expect(result.log.lapsesBefore).toBe(2);
    expect(result.log.stateBefore).toBe(State.Review);
  });

  it('previews four rating intervals in rating order', () => {
    const previews = previewIntervals({ card: card(), now: NOW, settings });
    expect(previews.map((preview) => preview.rating)).toEqual([
      Rating.Again,
      Rating.Hard,
      Rating.Good,
      Rating.Easy
    ]);
    expect(previews.every((preview) => preview.intervalMs >= 0)).toBe(true);
  });
});
