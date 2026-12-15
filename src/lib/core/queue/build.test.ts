import { describe, expect, it } from 'vitest';
import { State } from 'ts-fsrs';
import { buildQueue, type QueueInput } from './build.js';
import { createRng } from './mix.js';
import type { StudyCard, StudyDeck, StudyNote, StudySettings } from '../study/types.js';

const NOW = Date.parse('2026-01-01T10:00:00.000Z');
const DAY = 86_400_000;

const baseSettings: StudySettings = {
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

function settings(overrides: Partial<StudySettings> = {}): StudySettings {
  return { ...baseSettings, ...overrides };
}

function deck(id: string, groupName: string | null = null): StudyDeck {
  return { id, groupName, deletedAt: null };
}

function note(id: string, deckId: string, status = 'active'): StudyNote {
  return { id, deckId, versionId: 'basic@1', status, createdAt: NOW, deletedAt: null };
}

function card(
  id: string,
  noteId: string,
  deckId: string,
  overrides: Partial<StudyCard> = {}
): StudyCard {
  return {
    id,
    noteId,
    deckId,
    templateId: null,
    cardOrd: 0,
    state: State.New,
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

function input(overrides: Partial<QueueInput> = {}): QueueInput {
  return {
    cards: [],
    notes: [],
    decks: [deck('deck-1')],
    settings: settings(),
    logsToday: [],
    now: NOW,
    seed: 42,
    target: { deckId: 'deck-1' },
    ...overrides
  };
}

describe('study queue', () => {
  it('caps new cards at 20 and resets after the day boundary (test 4)', () => {
    const cards = Array.from({ length: 21 }, (_, index) => {
      const suffix = index.toString().padStart(2, '0');
      return card(`card-${suffix}`, `note-${suffix}`, 'deck-1');
    });
    const notes = cards.map((entry, index) =>
      note(`note-${index.toString().padStart(2, '0')}`, 'deck-1')
    );

    const first = buildQueue(input({ cards, notes }));
    expect(first.counts.new).toBe(20);
    expect(first.cardIds).toHaveLength(20);

    const nextDay = buildQueue(input({ cards, notes, now: NOW + DAY, seed: 43 }));
    expect(nextDay.counts.new).toBe(20);
  });

  it('reports due Review cards before the daily limit for C9', () => {
    const cards = Array.from({ length: 201 }, (_, index) => {
      const suffix = index.toString().padStart(3, '0');
      return card(`card-${suffix}`, `note-${suffix}`, 'deck-1', {
        state: State.Review,
        dueAt: NOW - 2 * DAY
      });
    });
    cards.push(
      card('card-suspended', 'note-suspended', 'deck-1', {
        state: State.Review,
        dueAt: NOW - 2 * DAY,
        suspended: true
      })
    );
    const notes = Array.from({ length: 202 }, (_, index) =>
      note(`note-${index.toString().padStart(3, '0')}`, 'deck-1')
    );
    const result = buildQueue(input({ cards, notes }));

    expect(result.counts.reviews).toBe(200);
    expect(result.dueReviews).toBe(201);
  });

  it('does not show new cards when the review limit is reached (test 5)', () => {
    const cards = [
      card('card-new-1', 'note-new-1', 'deck-1'),
      card('card-new-2', 'note-new-2', 'deck-1')
    ];
    const logsToday = Array.from({ length: 5 }, (_, index) => ({
      cardId: `reviewed-${index}`,
      kind: 'review',
      stateBefore: State.Review
    }));

    const result = buildQueue(
      input({
        cards,
        notes: [note('note-new-1', 'deck-1'), note('note-new-2', 'deck-1')],
        settings: settings({ reviewsPerDay: 5 }),
        logsToday
      })
    );

    expect(result.counts.new).toBe(0);
    expect(result.cardIds).toEqual([]);
  });

  it('excludes draft, pending_delete, suspended, buried and deleted cards (test 10)', () => {
    const cards = [
      card('card-active', 'note-active', 'deck-1'),
      card('card-draft', 'note-draft', 'deck-1'),
      card('card-pending', 'note-pending', 'deck-1'),
      card('card-suspended', 'note-active-2', 'deck-1', { suspended: true }),
      card('card-buried', 'note-active-3', 'deck-1', { buriedUntil: NOW + 60_000 }),
      card('card-deleted', 'note-active-4', 'deck-1', { deletedAt: NOW })
    ];
    const notes = [
      note('note-active', 'deck-1'),
      note('note-draft', 'deck-1', 'draft'),
      note('note-pending', 'deck-1', 'pending_delete'),
      note('note-active-2', 'deck-1'),
      note('note-active-3', 'deck-1'),
      note('note-active-4', 'deck-1')
    ];

    const result = buildQueue(input({ cards, notes }));
    expect(result.cardIds).toEqual(['card-active']);
  });

  it('collects every active deck in the group (test 11)', () => {
    const cards = [
      card('card-1', 'note-1', 'deck-1'),
      card('card-2', 'note-2', 'deck-2'),
      card('card-3', 'note-3', 'deck-3')
    ];
    const notes = [note('note-1', 'deck-1'), note('note-2', 'deck-2'), note('note-3', 'deck-3')];

    const result = buildQueue(
      input({
        cards,
        notes,
        decks: [deck('deck-1', 'group-a'), deck('deck-2', 'group-a'), deck('deck-3', 'group-b')],
        target: { groupName: 'group-a' }
      })
    );

    expect(result.cardIds.sort()).toEqual(['card-1', 'card-2']);
  });

  it('orders today learning first, then reviews by day, then interleaves new', () => {
    const cards = [
      card('card-learning', 'note-1', 'deck-1', {
        state: State.Learning,
        dueAt: NOW - 60_000,
        step: 1
      }),
      // Different days so the due-day order is deterministic (C 4절: same-day
      // reviews are shuffled by seed, so a same-day pair could not be ordered).
      card('card-review-today', 'note-2', 'deck-1', {
        state: State.Review,
        dueAt: NOW - 2_000
      }),
      card('card-review-yesterday', 'note-3', 'deck-1', {
        state: State.Review,
        dueAt: NOW - 26 * 60 * 60 * 1000
      }),
      card('card-new', 'note-4', 'deck-1')
    ];
    const notes = ['note-1', 'note-2', 'note-3', 'note-4'].map((id) => note(id, 'deck-1'));
    // Card 0 is a New card (its `dueAt` is irrelevant) but the state above is
    // New, so only the review/new mix and today-learning ordering matter.
    const result = buildQueue(input({ cards, notes }));

    expect(result.cardIds[0]).toBe('card-learning');
    expect(result.cardIds.indexOf('card-review-yesterday')).toBeLessThan(
      result.cardIds.indexOf('card-review-today')
    );
    expect(result.cardIds).toContain('card-new');
    expect(result.counts.new).toBe(1);
  });

  it('shows today-learning up to 20 minutes early only when nothing else is due', () => {
    const early = card('card-early', 'note-1', 'deck-1', {
      state: State.Learning,
      dueAt: NOW + 10 * 60_000,
      step: 1
    });
    const tooEarly = card('card-too-early', 'note-2', 'deck-1', {
      state: State.Learning,
      dueAt: NOW + 21 * 60_000,
      step: 1
    });

    expect(
      buildQueue(input({ cards: [early], notes: [note('note-1', 'deck-1')] })).cardIds
    ).toEqual(['card-early']);
    expect(
      buildQueue(input({ cards: [tooEarly], notes: [note('note-2', 'deck-1')] })).cardIds
    ).toEqual([]);
  });

  it('produces deterministic tie-break order for a fixed seed', () => {
    const cards = [
      card('card-b', 'note-2', 'deck-1', { state: State.Review, dueAt: NOW - 1 }),
      card('card-a', 'note-1', 'deck-1', { state: State.Review, dueAt: NOW - 1 }),
      card('card-c', 'note-3', 'deck-1', { state: State.Review, dueAt: NOW - 1 })
    ];
    const notes = ['note-1', 'note-2', 'note-3'].map((id) => note(id, 'deck-1'));

    const first = buildQueue(input({ cards, notes, seed: 7 })).cardIds;
    const second = buildQueue(input({ cards, notes, seed: 7 })).cardIds;
    expect(first).toEqual(second);
    expect(createRng(7)()).toBe(createRng(7)());
  });
});
