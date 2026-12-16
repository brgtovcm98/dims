import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { State } from 'ts-fsrs';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import { deck } from '../../db/schema.js';
import { getQueue, getQueues } from './queue.js';
import {
  configureSettings,
  insertCard,
  insertDeck,
  insertNote,
  insertReviewLog,
  TEST_NOW
} from './testing.js';

let current: TestDatabase | undefined;

afterEach(() => {
  current?.cleanup();
  current = undefined;
});

function setup(): TestDatabase {
  current = createTestDatabase(TEST_NOW);
  configureSettings(current.db);
  insertDeck(current.db);
  return current;
}

describe('study queue', () => {
  it('aggregates 03:59 and 04:01 into different days (test 8)', () => {
    const db = setup();
    configureSettings(db.db, { newPerDay: 2, reviewsPerDay: 200 });
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertNote(db.db, { id: 'note-2', deckId: 'deck-1' });
    insertCard(db.db, { id: 'card-1', noteId: 'note-1', deckId: 'deck-1' });
    insertCard(db.db, { id: 'card-2', noteId: 'note-2', deckId: 'deck-1' });

    insertReviewLog(db.db, {
      id: 'log-previous-day',
      cardId: 'other-1',
      reviewTime: Date.parse('2026-01-01T03:59:00.000Z'),
      stateBefore: State.New
    });
    insertReviewLog(db.db, {
      id: 'log-current-day',
      cardId: 'other-2',
      reviewTime: Date.parse('2026-01-01T04:01:00.000Z'),
      stateBefore: State.New
    });

    const queue = getQueue(
      {
        db: db.db,
        now: Date.parse('2026-01-01T04:01:00.000Z'),
        deviceId: 'device-1',
        deviceSeq: 1
      },
      { deckId: 'deck-1' }
    );

    // Only the 04:01 log counts, so one of the two new cards remains.
    expect(queue.counts.new).toBe(1);
  });

  it('serves a group queue across decks', () => {
    const db = setup();
    insertDeck(db.db, { id: 'deck-2', groupName: null });
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertNote(db.db, { id: 'note-2', deckId: 'deck-2' });
    insertCard(db.db, { id: 'card-1', noteId: 'note-1', deckId: 'deck-1' });
    insertCard(db.db, { id: 'card-2', noteId: 'note-2', deckId: 'deck-2' });

    db.db.update(deck).set({ groupName: 'group-a' }).run();

    const queue = getQueue(
      { db: db.db, now: TEST_NOW, deviceId: 'device-1', deviceSeq: 1 },
      { groupName: 'group-a' }
    );
    expect(queue.cardIds.sort()).toEqual(['card-1', 'card-2']);
  });

  it('batches deck and group queues with results identical to per-target getQueue', () => {
    const db = setup();
    configureSettings(db.db, { newPerDay: 2, reviewsPerDay: 200 });
    insertDeck(db.db, { id: 'deck-2', groupName: 'group-a' });
    insertDeck(db.db, { id: 'deck-3', groupName: null });
    db.db.update(deck).set({ groupName: 'group-a' }).where(eq(deck.id, 'deck-1')).run();

    insertNote(db.db, { id: 'note-b', deckId: 'deck-1' });
    insertNote(db.db, { id: 'note-a', deckId: 'deck-1' });
    insertNote(db.db, { id: 'note-c', deckId: 'deck-1', status: 'draft' });
    insertNote(db.db, { id: 'note-2', deckId: 'deck-2' });
    insertNote(db.db, { id: 'note-3', deckId: 'deck-3' });
    insertCard(db.db, {
      id: 'card-b',
      noteId: 'note-b',
      deckId: 'deck-1',
      state: State.Review,
      dueAt: TEST_NOW + 300_000
    });
    insertCard(db.db, {
      id: 'card-a',
      noteId: 'note-a',
      deckId: 'deck-1',
      state: State.Review,
      dueAt: TEST_NOW + 100_000
    });
    insertCard(db.db, {
      id: 'card-new-1',
      noteId: 'note-b',
      deckId: 'deck-1',
      state: State.New,
      cardOrd: 1
    });
    insertCard(db.db, {
      id: 'card-suspended',
      noteId: 'note-a',
      deckId: 'deck-1',
      state: State.Review,
      dueAt: TEST_NOW + 50_000,
      suspended: true
    });
    insertCard(db.db, {
      id: 'card-buried',
      noteId: 'note-a',
      deckId: 'deck-1',
      state: State.Review,
      dueAt: TEST_NOW + 60_000,
      buriedUntil: TEST_NOW + 1_000_000
    });
    insertCard(db.db, {
      id: 'card-draft',
      noteId: 'note-c',
      deckId: 'deck-1',
      state: State.New
    });
    insertCard(db.db, {
      id: 'card-2',
      noteId: 'note-2',
      deckId: 'deck-2',
      state: State.Review,
      dueAt: TEST_NOW + 50_000
    });
    insertCard(db.db, {
      id: 'card-new-2',
      noteId: 'note-2',
      deckId: 'deck-2',
      state: State.New
    });
    insertCard(db.db, {
      id: 'card-3',
      noteId: 'note-3',
      deckId: 'deck-3',
      state: State.Review,
      dueAt: TEST_NOW + 10_000
    });
    insertReviewLog(db.db, {
      id: 'log-today',
      cardId: 'card-2',
      reviewTime: TEST_NOW - 1_000,
      stateBefore: State.New,
      rating: 3
    });

    const ctx = { db: db.db, now: TEST_NOW, deviceId: 'device-1', deviceSeq: 1 };
    const targets = [
      { deckId: 'deck-1' },
      { deckId: 'deck-2' },
      { deckId: 'deck-3' },
      { groupName: 'group-a' },
      { deckId: 'missing' }
    ] as const;
    const batched = getQueues(ctx, targets);

    expect(batched).toEqual(targets.map((target) => getQueue(ctx, target)));
    expect(batched[0]!.cardIds.length).toBeGreaterThan(0);
    expect(batched[3]!.cardIds.length).toBeGreaterThan(batched[0]!.cardIds.length);
  });
});
