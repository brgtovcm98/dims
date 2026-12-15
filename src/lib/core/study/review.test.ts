import { describe, expect, it } from 'vitest';
import { Rating, State } from 'ts-fsrs';
import { planReview } from './review.js';
import { planUndo, MAX_UNDO_STREAK } from './undo.js';
import { createResetLog, resetCardState } from './reset.js';
import type { ReviewLogRecord, StudyCard, StudySettings } from './types.js';

const NOW = Date.parse('2026-01-01T10:00:00.000Z');
const NEXT_DAY = Date.parse('2026-01-02T04:00:00.000Z');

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

function card(id: string, overrides: Partial<StudyCard> = {}): StudyCard {
  return {
    id,
    noteId: 'note-1',
    deckId: 'deck-1',
    templateId: null,
    cardOrd: 0,
    state: State.Review,
    dueAt: NOW - 5_000,
    stability: 10,
    stabilityFast: 12,
    difficulty: 5,
    step: 0,
    reps: 3,
    lapses: 1,
    lastReviewAt: NOW - 86_400_000,
    suspended: false,
    buriedUntil: null,
    modelVersion: 'FSRS-7',
    createdAt: NOW - 10 * 86_400_000,
    updatedAt: NOW - 86_400_000,
    deletedAt: null,
    ...overrides
  };
}

function record(log: Partial<ReviewLogRecord>): ReviewLogRecord {
  return {
    id: 'review-1',
    cardId: 'card-a',
    kind: 'review',
    rating: Rating.Good,
    reviewTime: NOW,
    stateBefore: State.Review,
    dueBefore: NOW - 5_000,
    lastReviewBefore: NOW - 86_400_000,
    stabilityBefore: 10,
    stabilityFastBefore: 12,
    difficultyBefore: 5,
    stepBefore: 0,
    repsBefore: 3,
    lapsesBefore: 1,
    durationMs: 1_000,
    deviceId: 'device-1',
    deviceSeq: 1,
    serverSeq: 1,
    serverReceivedAt: NOW,
    modelVersion: 'FSRS-7',
    weightsVersion: 1,
    buriedCardIds: ['card-b'],
    ...log
  };
}

describe('review planning', () => {
  it('buries siblings until the next day start (test 6)', () => {
    const reviewed = card('card-a');
    const sibling = card('card-b', {
      cardOrd: 1,
      dueAt: NOW + 1_000,
      lastReviewAt: null,
      stability: null,
      stabilityFast: null,
      difficulty: null,
      reps: 0,
      lapses: 0
    });

    const plan = planReview({
      card: reviewed,
      siblings: [reviewed, sibling],
      rating: Rating.Good,
      now: NOW,
      durationMs: 800,
      settings,
      nextDayStart: NEXT_DAY
    });

    expect(plan.buriedCards.map((entry) => entry.id)).toEqual(['card-b']);
    expect(plan.buriedCards[0].buriedUntil).toBe(NEXT_DAY);
    expect(plan.log.buriedCardIds).toEqual(['card-b']);
    expect(plan.ops).toContainEqual({
      kind: 'upsert',
      entity: 'card',
      entityId: 'card-b',
      payload: { buried_until: NEXT_DAY }
    });
  });

  it('does not bury when bury_siblings is off', () => {
    const plan = planReview({
      card: card('card-a'),
      siblings: [card('card-b', { cardOrd: 1 })],
      rating: Rating.Good,
      now: NOW,
      durationMs: 800,
      settings: { ...settings, burySiblings: false },
      nextDayStart: NEXT_DAY
    });
    expect(plan.buriedCards).toEqual([]);
    expect(plan.log.buriedCardIds).toEqual([]);
  });

  it('restores snapshots and unburies siblings on undo (test 7)', () => {
    const log = record({});
    const buried = card('card-b', { buriedUntil: NEXT_DAY, cardOrd: 1 });
    const plan = planUndo({
      card: card('card-a', { state: State.Review, reps: 4, lapses: 2 }),
      log,
      siblings: [buried],
      now: NOW + 1_000,
      undoCountInSession: 0
    });

    expect(plan.card.state).toBe(State.Review);
    expect(plan.card.dueAt).toBe(NOW - 5_000);
    expect(plan.card.reps).toBe(3);
    expect(plan.card.lapses).toBe(1);
    expect(plan.card.step).toBe(0);
    expect(plan.unburiedCards.map((entry) => entry.id)).toEqual(['card-b']);
    expect(plan.unburiedCards[0].buriedUntil).toBeNull();
  });

  it('rejects the 11th consecutive undo', () => {
    expect(() =>
      planUndo({
        card: card('card-a'),
        log: record({}),
        siblings: [],
        now: NOW,
        undoCountInSession: MAX_UNDO_STREAK
      })
    ).toThrow('undo limit');
  });

  it('suspends and emits leech ops when lapses reach the threshold (test 3)', () => {
    const plan = planReview({
      card: card('card-a', { lapses: 7 }),
      siblings: [],
      rating: Rating.Again,
      now: NOW,
      durationMs: 1_500,
      settings,
      nextDayStart: NEXT_DAY
    });

    expect(plan.card.lapses).toBe(8);
    expect(plan.card.suspended).toBe(true);
    expect(plan.leech).toEqual({ leech: true, notify: true });
    expect(plan.ops).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'upsert',
          entity: 'note_tag',
          entityId: 'note-1:leech'
        }),
        expect.objectContaining({
          kind: 'upsert',
          entity: 'card',
          entityId: 'card-a',
          payload: { suspended: true }
        })
      ])
    );
  });

  it('resets a card to New and logs the previous state', () => {
    const before = card('card-a');
    const after = resetCardState(before, NOW + 2_000);
    const log = createResetLog(before, NOW + 2_000, settings);

    expect(after.state).toBe(State.New);
    expect(after.reps).toBe(0);
    expect(after.lapses).toBe(0);
    expect(after.stability).toBeNull();
    expect(after.difficulty).toBeNull();
    expect(log.kind).toBe('reset');
    expect(log.rating).toBe(0);
    expect(log.stateBefore).toBe(State.Review);
    expect(log.repsBefore).toBe(3);
  });
});
