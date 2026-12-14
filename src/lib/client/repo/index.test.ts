import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { createTestDb, createTestStore, seedBuiltinData } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import { saveNoteLocally } from '../write/actions/note.js';
import { reviewCardLocally } from '../write/actions/review.js';
import { undoLastReviewLocally } from '../write/actions/undo.js';
import { buildQueueForTarget } from './index.js';

const NOW = 1_700_000_000_000;

let db: DimsDB;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
});

afterEach(async () => {
  await db.delete();
});

describe('buildQueueForTarget', () => {
  it('restores the daily review quota after an undo (C 8절)', async () => {
    const store = createTestStore(db, () => NOW);
    await saveNoteLocally(store, {
      id: 'note-1',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Front', back: 'Back' },
      now: NOW
    });
    const card = (await db.card.where('note_id').equals('note-1').first())!;

    // Two Good ratings: New → Learning → Review (M1 test 1).
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 1_000
    });
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 2_000
    });

    const before = await buildQueueForTarget(db, {
      target: { deckId: 'deck-1' },
      now: NOW + 3_000,
      seed: 1
    });
    expect(before.remaining.reviews).toBe(200 - 2);

    await undoLastReviewLocally(store, { cardId: card.id, now: NOW + 4_000 });

    // C 8절: the undone review no longer counts against the daily limit.
    const after = await buildQueueForTarget(db, {
      target: { deckId: 'deck-1' },
      now: NOW + 5_000,
      seed: 1
    });
    expect(after.remaining.reviews).toBe(200 - 1);
  });
});
