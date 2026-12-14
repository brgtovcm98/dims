import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { createTestDb, createTestStore, seedBuiltinData } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import { saveNoteLocally } from '../write/actions/note.js';
import { reviewCardLocally } from '../write/actions/review.js';
import { undoLastReviewLocally } from '../write/actions/undo.js';
import { buildQueueForTarget, buildQueuesForTargets } from './index.js';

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

  it('batch decks and groups match individual queues with shared logs/undo', async () => {
    const NOW_2 = NOW + 10_000;
    const store = createTestStore(db, () => NOW_2);
    await db.deck.put({
      id: 'deck-2',
      group_name: 'Group',
      name: 'Deck 2',
      description: '',
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: 'device-a',
      server_seq: 1
    });
    await db.deck.put({
      id: 'deck-3',
      group_name: 'Other',
      name: 'Deck 3',
      description: '',
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: 'device-a',
      server_seq: 1
    });
    await saveNoteLocally(store, {
      id: 'note-1',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'One', back: 'One back' },
      now: NOW
    });
    await saveNoteLocally(store, {
      id: 'note-2',
      deckId: 'deck-2',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Two', back: 'Two back' },
      now: NOW
    });
    const card = (await db.card.where('note_id').equals('note-1').first())!;
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 1_000
    });
    await undoLastReviewLocally(store, { cardId: card.id, now: NOW + 3_000 });

    const targets = [
      { deckId: 'deck-1' },
      { deckId: 'deck-2' },
      { deckId: 'deck-3' },
      { groupName: 'Group' },
      { groupName: 'Other' }
    ] as const;
    const batch = await buildQueuesForTargets(db, {
      targets: [...targets],
      now: NOW_2,
      seed: 1
    });
    for (let index = 0; index < targets.length; index += 1) {
      const single = await buildQueueForTarget(db, {
        target: targets[index],
        now: NOW_2,
        seed: 1
      });
      expect(batch[index]).toEqual(single);
    }
    // Group collects both decks in the group (C 4절 test 11).
    expect(batch[3].cardIds).toHaveLength(2);
  });
});
