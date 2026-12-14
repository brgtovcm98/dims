import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { Rating, State } from 'ts-fsrs';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import { card, deck, noteTag, reviewLog, reviewUndo } from '../../db/schema.js';
import { getQueue } from './queue.js';
import { recordReview, replayCardState, resetCard, undoLastReview } from './review.js';
import { buryStudyCards, setCardSuspended } from './actions.js';
import type { StudyContext } from './mappers.js';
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

function context(db: TestDatabase, now: number, deviceSeq: number): StudyContext {
  return { db: db.db, now, deviceId: 'device-1', deviceSeq };
}

function cardRow(db: TestDatabase, id: string) {
  return db.db.select().from(card).where(eq(card.id, id)).get();
}

describe('study service', () => {
  it('applies Good→Learning→Review and Again→Relearning (tests 1, 2)', () => {
    const db = setup();
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertCard(db.db, { id: 'card-1', noteId: 'note-1', deckId: 'deck-1' });

    const first = recordReview(context(db, TEST_NOW, 1), {
      cardId: 'card-1',
      rating: Rating.Good,
      durationMs: 1_000
    });
    expect(first.card.state).toBe(State.Learning);
    expect(first.card.dueAt).toBe(TEST_NOW + 10 * 60_000);

    const second = recordReview(context(db, TEST_NOW + 10 * 60_000, 2), {
      cardId: 'card-1',
      rating: Rating.Good,
      durationMs: 900
    });
    expect(second.card.state).toBe(State.Review);
    expect(second.card.reps).toBe(2);

    const third = recordReview(context(db, TEST_NOW + 86_400_000, 3), {
      cardId: 'card-1',
      rating: Rating.Again,
      durationMs: 2_000
    });
    expect(third.card.state).toBe(State.Relearning);
    expect(third.card.lapses).toBe(1);

    const logs = db.db.select().from(reviewLog).all();
    expect(logs).toHaveLength(3);
    expect(logs[0].stateBefore).toBe(State.New);
    expect(logs[0].rating).toBe(Rating.Good);
  });

  it('tags and suspends a leech at the threshold (test 3)', () => {
    const db = setup();
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertCard(db.db, {
      id: 'card-1',
      noteId: 'note-1',
      deckId: 'deck-1',
      state: State.Review,
      dueAt: TEST_NOW,
      stability: 10,
      stabilityFast: 12,
      difficulty: 5,
      reps: 4,
      lapses: 7,
      lastReviewAt: TEST_NOW - 86_400_000
    });

    const result = recordReview(context(db, TEST_NOW, 1), {
      cardId: 'card-1',
      rating: Rating.Again,
      durationMs: 1_500
    });

    expect(result.card.lapses).toBe(8);
    expect(result.card.suspended).toBe(true);
    expect(result.leech.notify).toBe(true);
    expect(cardRow(db, 'card-1')?.suspended).toBe(true);
    expect(
      db.db
        .select()
        .from(noteTag)
        .where(eq(noteTag.noteId, 'note-1'))
        .all()
        .map((row) => row.tag)
    ).toContain('leech');
  });

  it('buries siblings until the next day start (test 6)', () => {
    const db = setup();
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertCard(db.db, {
      id: 'card-1',
      noteId: 'note-1',
      deckId: 'deck-1',
      cardOrd: 0,
      state: State.Review,
      dueAt: TEST_NOW,
      stability: 10,
      stabilityFast: 12,
      difficulty: 5,
      reps: 3,
      lastReviewAt: TEST_NOW - 86_400_000
    });
    insertCard(db.db, {
      id: 'card-2',
      noteId: 'note-1',
      deckId: 'deck-1',
      cardOrd: 1
    });

    recordReview(context(db, TEST_NOW, 1), {
      cardId: 'card-1',
      rating: Rating.Good,
      durationMs: 500
    });

    expect(cardRow(db, 'card-2')?.buriedUntil).toBe(Date.parse('2026-01-02T04:00:00.000Z'));
  });

  it('restores Learning/Review snapshots and today counts on undo (test 7)', () => {
    const db = setup();
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertNote(db.db, { id: 'note-2', deckId: 'deck-1' });
    insertCard(db.db, { id: 'card-1', noteId: 'note-1', deckId: 'deck-1', cardOrd: 0 });
    insertCard(db.db, { id: 'card-2', noteId: 'note-1', deckId: 'deck-1', cardOrd: 1 });
    insertCard(db.db, { id: 'card-3', noteId: 'note-2', deckId: 'deck-1' });

    const queueBefore = getQueue(context(db, TEST_NOW, 1), { deckId: 'deck-1' });
    expect(queueBefore.counts.new).toBe(3);

    recordReview(context(db, TEST_NOW, 1), {
      cardId: 'card-1',
      rating: Rating.Good,
      durationMs: 500
    });
    expect(cardRow(db, 'card-1')?.state).toBe(State.Learning);
    expect(cardRow(db, 'card-2')?.buriedUntil).not.toBeNull();

    const queueMid = getQueue(context(db, TEST_NOW + 500, 1), { deckId: 'deck-1' });
    expect(queueMid.counts.new).toBe(1);

    const undone = undoLastReview(context(db, TEST_NOW + 1_000, 2), {
      cardId: 'card-1'
    });
    expect(undone.card.state).toBe(State.New);
    expect(undone.card.step).toBe(0);
    expect(undone.card.reps).toBe(0);
    expect(undone.card.lapses).toBe(0);
    expect(cardRow(db, 'card-1')?.dueAt).toBe(TEST_NOW);
    expect(cardRow(db, 'card-2')?.buriedUntil).toBeNull();
    expect(db.db.select().from(reviewUndo).all()).toHaveLength(1);

    const queueAfter = getQueue(context(db, TEST_NOW + 1_000, 2), { deckId: 'deck-1' });
    expect(queueAfter.counts.new).toBe(3);
  });

  it('restores a Review card snapshot on undo', () => {
    const db = setup();
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertCard(db.db, {
      id: 'card-1',
      noteId: 'note-1',
      deckId: 'deck-1',
      state: State.Review,
      dueAt: TEST_NOW,
      stability: 20,
      stabilityFast: 22,
      difficulty: 4,
      step: 0,
      reps: 2,
      lapses: 0,
      lastReviewAt: TEST_NOW - 86_400_000
    });

    recordReview(context(db, TEST_NOW, 1), {
      cardId: 'card-1',
      rating: Rating.Again,
      durationMs: 500
    });
    expect(cardRow(db, 'card-1')?.state).toBe(State.Relearning);
    expect(cardRow(db, 'card-1')?.lapses).toBe(1);

    undoLastReview(context(db, TEST_NOW + 1_000, 2), { cardId: 'card-1' });
    const restored = cardRow(db, 'card-1');
    expect(restored?.state).toBe(State.Review);
    expect(restored?.reps).toBe(2);
    expect(restored?.lapses).toBe(0);
    expect(restored?.dueAt).toBe(TEST_NOW);
    expect(restored?.stability).toBe(20);
  });

  it('replays to the stored state and starts after the last reset (test 9)', () => {
    const db = setup();
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertCard(db.db, { id: 'card-1', noteId: 'note-1', deckId: 'deck-1' });

    recordReview(context(db, TEST_NOW, 1), {
      cardId: 'card-1',
      rating: Rating.Good,
      durationMs: 500
    });
    recordReview(context(db, TEST_NOW + 10 * 60_000, 2), {
      cardId: 'card-1',
      rating: Rating.Good,
      durationMs: 500
    });

    const stored = cardRow(db, 'card-1');
    const replayed = replayCardState(context(db, TEST_NOW + 11 * 60_000, 3), {
      cardId: 'card-1',
      persist: true
    });
    expect(replayed.state).toBe(stored?.state);
    expect(replayed.dueAt).toBe(stored?.dueAt);
    expect(replayed.reps).toBe(stored?.reps);
    expect(replayed.lapses).toBe(stored?.lapses);
    expect(replayed.step).toBe(stored?.step);
    expect(replayed.stability).toBe(stored?.stability);
    expect(replayed.difficulty).toBe(stored?.difficulty);

    resetCard(context(db, TEST_NOW + 2 * 86_400_000, 4), { cardId: 'card-1' });
    recordReview(context(db, TEST_NOW + 2 * 86_400_000 + 60_000, 5), {
      cardId: 'card-1',
      rating: Rating.Good,
      durationMs: 500
    });

    const afterReset = cardRow(db, 'card-1');
    const replayedAfterReset = replayCardState(
      context(db, TEST_NOW + 2 * 86_400_000 + 120_000, 6),
      { cardId: 'card-1', persist: true }
    );
    expect(replayedAfterReset.state).toBe(afterReset?.state);
    expect(replayedAfterReset.reps).toBe(1);
    expect(replayedAfterReset.lapses).toBe(0);
    expect(replayedAfterReset.dueAt).toBe(afterReset?.dueAt);
  });

  it('logs a reset on a deleted card without changing it (C 8절)', () => {
    const db = setup();
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertCard(db.db, {
      id: 'card-1',
      noteId: 'note-1',
      deckId: 'deck-1',
      state: State.Review,
      stability: 10,
      stabilityFast: 12,
      difficulty: 5,
      reps: 4,
      dueAt: TEST_NOW
    });
    db.db
      .update(card)
      .set({ deletedAt: TEST_NOW + 1_000 })
      .where(eq(card.id, 'card-1'))
      .run();
    const before = cardRow(db, 'card-1');

    const result = resetCard(context(db, TEST_NOW + 2_000, 1), { cardId: 'card-1' });

    const resetLogs = db.db
      .select()
      .from(reviewLog)
      .where(and(eq(reviewLog.cardId, 'card-1'), eq(reviewLog.kind, 'reset')))
      .all();
    expect(resetLogs).toHaveLength(1);

    const after = cardRow(db, 'card-1');
    if (!after || !before) throw new Error('card row missing');
    expect(after.state).toBe(before.state);
    expect(after.dueAt).toBe(before.dueAt);
    expect(after.updatedAt).toBe(before.updatedAt);
    expect(result.card.state).toBe(State.Review);
  });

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

    const queue = getQueue(context(db, Date.parse('2026-01-01T04:01:00.000Z'), 1), {
      deckId: 'deck-1'
    });

    // Only the 04:01 log counts, so one of the two new cards remains.
    expect(queue.counts.new).toBe(1);
  });

  it('suspends and manually buries cards', () => {
    const db = setup();
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertCard(db.db, { id: 'card-1', noteId: 'note-1', deckId: 'deck-1', cardOrd: 0 });
    insertCard(db.db, { id: 'card-2', noteId: 'note-1', deckId: 'deck-1', cardOrd: 1 });

    setCardSuspended(context(db, TEST_NOW, 1), { cardId: 'card-1', suspended: true });
    expect(cardRow(db, 'card-1')?.suspended).toBe(true);
    expect(getQueue(context(db, TEST_NOW, 1), { deckId: 'deck-1' }).cardIds).toEqual(['card-2']);

    const buried = buryStudyCards(context(db, TEST_NOW, 1), {
      cardId: 'card-1',
      allSiblings: true
    });
    expect(buried).toHaveLength(2);
    expect(cardRow(db, 'card-1')?.buriedUntil).not.toBeNull();
    expect(cardRow(db, 'card-2')?.buriedUntil).not.toBeNull();
  });

  it('replays instead of restoring when an older review is undone by id (C 8절)', () => {
    const db = setup();
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertCard(db.db, { id: 'card-1', noteId: 'note-1', deckId: 'deck-1' });

    recordReview(context(db, TEST_NOW, 1), {
      cardId: 'card-1',
      rating: Rating.Good,
      durationMs: 500
    });
    const firstLog = db.db.select().from(reviewLog).where(eq(reviewLog.cardId, 'card-1')).get();
    if (!firstLog) throw new Error('first log missing');

    recordReview(context(db, TEST_NOW + 60_000, 2), {
      cardId: 'card-1',
      rating: Rating.Easy,
      durationMs: 500
    });

    undoLastReview(context(db, TEST_NOW + 120_000, 3), {
      cardId: 'card-1',
      reviewId: firstLog.id
    });

    const afterUndo = cardRow(db, 'card-1');
    // The snapshot of the first review would reset reps to 0; replaying the
    // remaining second review keeps its row: reps 1 and its review time.
    expect(afterUndo?.reps).toBe(1);
    expect(afterUndo?.lastReviewAt).toBe(TEST_NOW + 60_000);
    expect(
      db.db.select().from(reviewUndo).where(eq(reviewUndo.reviewId, firstLog.id)).get()
    ).toBeDefined();
  });

  it('serves a group queue across decks', () => {
    const db = setup();
    insertDeck(db.db, { id: 'deck-2', groupName: null });
    insertNote(db.db, { id: 'note-1', deckId: 'deck-1' });
    insertNote(db.db, { id: 'note-2', deckId: 'deck-2' });
    insertCard(db.db, { id: 'card-1', noteId: 'note-1', deckId: 'deck-1' });
    insertCard(db.db, { id: 'card-2', noteId: 'note-2', deckId: 'deck-2' });

    db.db.update(deck).set({ groupName: 'group-a' }).run();

    const queue = getQueue(context(db, TEST_NOW, 1), { groupName: 'group-a' });
    expect(queue.cardIds.sort()).toEqual(['card-1', 'card-2']);
  });
});
