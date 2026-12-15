import { afterEach, describe, expect, it } from 'vitest';
import { State } from 'ts-fsrs';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import { deck } from '../../db/schema.js';
import { getQueue } from './queue.js';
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
});
