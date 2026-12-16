import { count, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { Rating, State } from 'ts-fsrs';
import type { TestDatabase } from '../../db/testing.js';
import { card, reviewLog, reviewUndo } from '../../db/schema.js';
import { nextDayStart } from '../../../core/time/day.js';
import { SYNC_PROTOCOL } from '../../../shared/limits.js';
import type { SyncOp } from '../../../shared/schema/sync.js';
import { getQueue } from '../study/queue.js';
import { pushSync } from './push.js';
import {
  cardRowOf,
  cardUpsertOp,
  ctxFor,
  deckOp,
  insertDevice,
  nextSeq,
  noteOp,
  reviewOp,
  setupSync,
  SYNC_NOW,
  undoOp
} from './testing.js';

let current: TestDatabase | undefined;

afterEach(() => {
  current?.cleanup();
  current = undefined;
});

function setup(): TestDatabase {
  current = setupSync();
  insertDevice(current, { id: 'device-1' });
  return current;
}

async function push(db: TestDatabase, ops: SyncOp[], now = SYNC_NOW) {
  return pushSync(ctxFor(db, 'device-1', now), {
    protocol: SYNC_PROTOCOL,
    device_id: 'device-1',
    ack_seq: 0,
    ops
  });
}

async function seedDeckAndNotes(
  db: TestDatabase,
  notes: Array<{ id: string; fields: Record<string, string>; notetype?: string }>
): Promise<void> {
  const response = await push(db, [
    deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' }),
    ...notes.map((note) =>
      noteOp(nextSeq(), {
        id: note.id,
        deckId: 'deck-1',
        fields: note.fields,
        notetype: note.notetype
      })
    )
  ]);
  expect(response.results.every((result) => result.status === 'applied')).toBe(true);
}

function queueFor(db: TestDatabase, now: number) {
  return getQueue({ db: db.db, now, deviceId: 'device-1', deviceSeq: 1 }, { deckId: 'deck-1' });
}

describe('sync review/reset/undo production handlers (C 4·7·8절, F 5절)', () => {
  it('applies Good→Learning→Review and Again→Relearning through sync review ops (tests 1, 2)', async () => {
    const db = setup();
    await seedDeckAndNotes(db, [{ id: 'note-1', fields: { front: 'front', back: 'back' } }]);
    const initial = db.db.select().from(card).where(eq(card.noteId, 'note-1')).get()!;
    expect(initial.dueAt).toBe(SYNC_NOW);
    expect(initial.createdAt).toBe(SYNC_NOW);

    await push(db, [reviewOp(nextSeq(), initial, { rating: Rating.Good, reviewTime: SYNC_NOW })]);
    let stored = cardRowOf(db, initial.id);
    expect(stored.state).toBe(State.Learning);
    expect(stored.dueAt).toBe(SYNC_NOW + 10 * 60_000);

    await push(db, [
      reviewOp(nextSeq(), stored, {
        rating: Rating.Good,
        reviewTime: SYNC_NOW + 10 * 60_000
      })
    ]);
    stored = cardRowOf(db, initial.id);
    expect(stored.state).toBe(State.Review);
    expect(stored.reps).toBe(2);

    await push(db, [
      reviewOp(nextSeq(), stored, {
        rating: Rating.Again,
        reviewTime: SYNC_NOW + 86_400_000
      })
    ]);
    stored = cardRowOf(db, initial.id);
    expect(stored.state).toBe(State.Relearning);
    expect(stored.lapses).toBe(1);

    const logs = db.db.select().from(reviewLog).orderBy(reviewLog.reviewTime).all();
    expect(logs).toHaveLength(3);
    expect(logs[0]?.stateBefore).toBe(State.New);
    expect(logs[0]?.rating).toBe(Rating.Good);
  });

  it('restores snapshots, unburies siblings and restores today counts on undo (test 7)', async () => {
    const db = setup();
    await seedDeckAndNotes(db, [
      {
        id: 'note-1',
        notetype: 'cloze',
        fields: { text: '{{c1::a}} {{c2::b}}' }
      },
      { id: 'note-2', fields: { front: 'other', back: 'back' } }
    ]);
    const cards = db.db.select().from(card).where(eq(card.noteId, 'note-1')).all();
    const reviewed = cards.find((row) => row.cardOrd === 1)!;
    const sibling = cards.find((row) => row.cardOrd === 2)!;
    expect(queueFor(db, SYNC_NOW).counts.new).toBe(3);

    await push(db, [
      reviewOp(nextSeq(), reviewed, {
        rating: Rating.Good,
        reviewTime: SYNC_NOW,
        buriedCardIds: [sibling.id]
      })
    ]);
    expect(cardRowOf(db, reviewed.id).state).toBe(State.Learning);
    expect(cardRowOf(db, sibling.id).buriedUntil).toBe(nextDayStart(SYNC_NOW, 'UTC', 4));
    expect(queueFor(db, SYNC_NOW + 500).counts.new).toBe(1);

    const undone = await push(db, [
      undoOp(nextSeq(), reviewed.id, { createdAt: SYNC_NOW + 1_000 })
    ]);
    expect(undone.results[0]?.status).toBe('applied');
    const restored = cardRowOf(db, reviewed.id);
    expect(restored.state).toBe(State.New);
    expect(restored.step).toBe(0);
    expect(restored.reps).toBe(0);
    expect(restored.lapses).toBe(0);
    expect(restored.dueAt).toBe(SYNC_NOW);
    expect(cardRowOf(db, sibling.id).buriedUntil).toBeNull();
    expect(db.db.select({ value: count() }).from(reviewUndo).get()?.value).toBe(1);
    expect(queueFor(db, SYNC_NOW + 1_000).counts.new).toBe(3);
  });

  it('restores a Review card snapshot on undo', async () => {
    const db = setup();
    await seedDeckAndNotes(db, [{ id: 'note-1', fields: { front: 'front', back: 'back' } }]);
    const initial = db.db.select().from(card).where(eq(card.noteId, 'note-1')).get()!;

    await push(db, [reviewOp(nextSeq(), initial, { rating: Rating.Good, reviewTime: SYNC_NOW })]);
    const learning = cardRowOf(db, initial.id);
    await push(db, [
      reviewOp(nextSeq(), learning, {
        rating: Rating.Good,
        reviewTime: SYNC_NOW + 10 * 60_000
      })
    ]);
    const reviewReady = cardRowOf(db, initial.id);
    expect(reviewReady.state).toBe(State.Review);
    expect(reviewReady.reps).toBe(2);
    expect(reviewReady.lapses).toBe(0);

    const againTime = SYNC_NOW + 86_400_000;
    await push(db, [
      reviewOp(nextSeq(), reviewReady, { rating: Rating.Again, reviewTime: againTime })
    ]);
    expect(cardRowOf(db, initial.id).state).toBe(State.Relearning);
    expect(cardRowOf(db, initial.id).lapses).toBe(1);

    await push(db, [undoOp(nextSeq(), initial.id, { createdAt: againTime + 1_000 })]);
    const restored = cardRowOf(db, initial.id);
    expect(restored.state).toBe(State.Review);
    expect(restored.reps).toBe(reviewReady.reps);
    expect(restored.lapses).toBe(reviewReady.lapses);
    expect(restored.dueAt).toBe(reviewReady.dueAt);
    expect(restored.stability).toBe(reviewReady.stability);
    expect(restored.stabilityFast).toBe(reviewReady.stabilityFast);
    expect(restored.difficulty).toBe(reviewReady.difficulty);
    expect(restored.step).toBe(reviewReady.step);
    expect(restored.lastReviewAt).toBe(reviewReady.lastReviewAt);
  });

  it('suspends and buries cards through card upserts and removes them from the queue', async () => {
    const db = setup();
    await seedDeckAndNotes(db, [
      {
        id: 'note-1',
        notetype: 'cloze',
        fields: { text: '{{c1::a}} {{c2::b}}' }
      }
    ]);
    const cards = db.db.select().from(card).where(eq(card.noteId, 'note-1')).all();
    const cardOne = cards.find((row) => row.cardOrd === 1)!;
    const cardTwo = cards.find((row) => row.cardOrd === 2)!;

    await push(db, [
      cardUpsertOp(nextSeq(), cardOne.id, {
        suspended: true,
        updatedAt: SYNC_NOW + 1_000
      })
    ]);
    expect(cardRowOf(db, cardOne.id).suspended).toBe(true);
    expect(queueFor(db, SYNC_NOW + 1_000).cardIds).toEqual([cardTwo.id]);

    const until = nextDayStart(SYNC_NOW + 1_000, 'UTC', 4);
    await push(db, [
      cardUpsertOp(nextSeq(), cardOne.id, {
        suspended: true,
        buriedUntil: until,
        updatedAt: SYNC_NOW + 2_000
      }),
      cardUpsertOp(nextSeq(), cardTwo.id, {
        suspended: false,
        buriedUntil: until,
        updatedAt: SYNC_NOW + 2_000
      })
    ]);
    expect(cardRowOf(db, cardOne.id).buriedUntil).toBe(until);
    expect(cardRowOf(db, cardTwo.id).buriedUntil).toBe(until);
    expect(queueFor(db, SYNC_NOW + 2_000).cardIds).toEqual([]);
  });

  it('rejects undo for a missing card, an unknown review, an already undone review, and past the undo limit', async () => {
    const db = setup();
    await seedDeckAndNotes(db, [{ id: 'note-1', fields: { front: 'front', back: 'back' } }]);
    const initial = db.db.select().from(card).where(eq(card.noteId, 'note-1')).get()!;

    const missingCard = await push(db, [
      undoOp(nextSeq(), 'missing-card', { createdAt: SYNC_NOW + 1_000 })
    ]);
    expect(missingCard.results[0]).toMatchObject({
      status: 'rejected',
      reason: 'card_missing'
    });

    const noReview = await push(db, [
      undoOp(nextSeq(), initial.id, { createdAt: SYNC_NOW + 1_000 })
    ]);
    expect(noReview.results[0]).toMatchObject({ status: 'rejected', reason: 'undo_not_found' });

    await push(db, [
      reviewOp(nextSeq(), initial, { rating: Rating.Good, reviewTime: SYNC_NOW + 60_000 })
    ]);
    const firstLog = db.db.select().from(reviewLog).where(eq(reviewLog.cardId, initial.id)).get()!;
    const firstUndo = await push(db, [
      undoOp(nextSeq(), initial.id, { reviewId: firstLog.id, createdAt: SYNC_NOW + 61_000 })
    ]);
    expect(firstUndo.results[0].status).toBe('applied');

    const secondUndo = await push(db, [
      undoOp(nextSeq(), initial.id, { reviewId: firstLog.id, createdAt: SYNC_NOW + 62_000 })
    ]);
    expect(secondUndo.results[0]).toMatchObject({
      status: 'rejected',
      reason: 'already_undone'
    });

    // Reach MAX_UNDO_STREAK (10): one undo already exists from the explicit review above.
    for (let index = 0; index < 9; index += 1) {
      const reviewTime = SYNC_NOW + 120_000 + index * 10_000;
      const current = cardRowOf(db, initial.id);
      await push(db, [reviewOp(nextSeq(), current, { rating: Rating.Good, reviewTime })]);
      const undone = await push(db, [
        undoOp(nextSeq(), initial.id, { createdAt: reviewTime + 1_000 })
      ]);
      expect(undone.results[0].status).toBe('applied');
    }
    expect(db.db.select({ value: count() }).from(reviewUndo).get()?.value).toBe(10);

    const overLimit = await push(db, [
      undoOp(nextSeq(), initial.id, { createdAt: SYNC_NOW + 999_000 })
    ]);
    expect(overLimit.results[0]).toMatchObject({ status: 'rejected', reason: 'undo_limit' });
  });
});
