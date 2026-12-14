import { describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { createScheduler } from './create.js';

const NOW = new Date('2026-01-01T00:00:00.000Z');

describe('createScheduler', () => {
  it('creates a new card and reviews it with the FSRS-7 scheduler', () => {
    const scheduler = createScheduler({
      desiredRetention: 0.9,
      learningSteps: '1m 10m',
      relearningSteps: '10m',
      maximumInterval: 36500,
      enableFuzz: false
    });

    const card = scheduler.newCard({ now: NOW });
    const result = scheduler.review({ card, grade: Rating.Good, now: NOW });

    expect(result.card.dueAt.getTime()).toBeGreaterThan(NOW.getTime());
    expect(Number.isFinite(result.card.stability)).toBe(true);
    expect(Number.isFinite(result.card.difficulty)).toBe(true);
    expect(result.revlog.rating).toBe(Rating.Good);
  });

  it('rejects malformed learning steps', () => {
    expect(() =>
      createScheduler({
        desiredRetention: 0.9,
        learningSteps: '1 minute',
        relearningSteps: '10m',
        maximumInterval: 36500,
        enableFuzz: false
      })
    ).toThrow('invalid learning step');
  });
});
