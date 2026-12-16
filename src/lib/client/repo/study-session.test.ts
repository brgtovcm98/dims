import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating, State, type Grade } from 'ts-fsrs';
import { createTestDb, createTestStore, seedBuiltinData } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import type { CardRow, NoteRow } from '../db/tables.js';
import type { ClientStore } from '../write/context.js';
import { reviewCardLocally } from '../write/actions/review.js';
import { undoLastReviewLocally } from '../write/actions/undo.js';
import { buildQueueForTarget, summarizeReviewLogs } from './index.js';
import {
  applyReviewToSnapshot,
  buildStudySessionQueue,
  loadStudySessionSnapshot,
  summarizeSnapshotFutureDue,
  summarizeSnapshotToday,
  type StudySessionSnapshot
} from './study-session.js';

const NOW = Date.parse('2026-06-15T12:00:00.000Z');
const DAY = 86_400_000;
const NEXT_DAY_START = Date.parse('2026-06-16T00:00:00.000Z');
const TARGET = { deckId: 'deck-1' } as const;

let db: DimsDB;
let store: ClientStore;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
  store = createTestStore(db, () => NOW);
  const settings = (await db.settings.get('singleton'))!;
  await db.settings.put({
    ...settings,
    timezone: 'UTC',
    day_start_hour: 0,
    new_per_day: 2,
    reviews_per_day: 10,
    bury_siblings: 1,
    learning_steps: '1m 10m',
    relearning_steps: '10m'
  });
});

afterEach(async () => {
  await db.delete();
});

function note(id: string, deckId = 'deck-1'): NoteRow {
  return {
    id,
    deck_id: deckId,
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: `Front ${id}`, back: `Back ${id}` },
    sort_text: `Front ${id}`,
    checksum: 1,
    status: 'active',
    source: 'ui',
    source_ref: null,
    created_at: NOW - DAY,
    updated_at: NOW - DAY,
    deleted_at: null,
    device_id: 'device-a',
    server_seq: 1
  };
}

function card(id: string, noteId: string, overrides: Partial<CardRow> = {}): CardRow {
  return {
    id,
    note_id: noteId,
    template_id: null,
    card_ord: 0,
    deck_id: 'deck-1',
    state: State.Review,
    due_at: NOW - 60_000,
    stability: 5,
    stability_fast: 4.5,
    difficulty: 5,
    step: 0,
    reps: 2,
    lapses: 0,
    last_review_at: NOW - 2 * DAY,
    suspended: 0,
    buried_until: null,
    model_version: 'FSRS-7',
    created_at: NOW - DAY,
    updated_at: NOW - DAY,
    deleted_at: null,
    device_id: 'device-a',
    server_seq: 1,
    ...overrides
  };
}

function newCard(id: string, noteId: string, overrides: Partial<CardRow> = {}): CardRow {
  return card(id, noteId, {
    state: State.New,
    due_at: NOW,
    stability: null,
    stability_fast: null,
    difficulty: null,
    step: 0,
    reps: 0,
    lapses: 0,
    last_review_at: null,
    ...overrides
  });
}

async function seedCards(notes: NoteRow[], cards: CardRow[]): Promise<void> {
  await db.note.bulkPut(notes);
  await db.card.bulkPut(cards);
}

async function snapshot(now = NOW): Promise<StudySessionSnapshot> {
  return loadStudySessionSnapshot(db, { target: TARGET, now });
}

async function expectMatchesFull(
  snap: StudySessionSnapshot,
  now: number
): Promise<ReturnType<typeof buildStudySessionQueue>> {
  const incremental = buildStudySessionQueue(snap, { now, seed: 1 });
  const full = await buildQueueForTarget(db, { target: TARGET, now, seed: 1 });
  expect(incremental).toEqual(full);
  return incremental;
}

async function expectTodayMatchesFull(snap: StudySessionSnapshot): Promise<void> {
  const logs = await db.review_log.where('review_time').aboveOrEqual(snap.start).toArray();
  const undos = await db.review_undo.toArray();
  expect(summarizeSnapshotToday(snap)).toEqual(summarizeReviewLogs(logs, undos, snap.start));
}

async function rateSnapshot(
  snap: StudySessionSnapshot,
  cardId: string,
  rating: Grade,
  now: number
): Promise<ReturnType<typeof buildStudySessionQueue>> {
  const result = await reviewCardLocally(store, {
    cardId,
    rating,
    durationMs: 1_000,
    now
  });
  applyReviewToSnapshot(snap, {
    card: result.card,
    buriedCards: result.buriedCards,
    log: result.log
  });
  const queue = await expectMatchesFull(snap, now);
  await expectTodayMatchesFull(snap);
  return queue;
}

describe('study session snapshot', () => {
  it('matches a full reload for repeated ratings', async () => {
    const notes = Array.from({ length: 8 }, (_, index) => note(`note-${index}`));
    const cards = [
      ...notes.slice(0, 3).map((row, index) => newCard(`new-${index}`, row.id)),
      ...notes.slice(3).map((row, index) => card(`review-${index}`, row.id))
    ];
    await seedCards(notes, cards);

    const snap = await snapshot();
    let queue = await expectMatchesFull(snap, NOW);
    expect(queue.cardIds.length).toBeGreaterThan(0);
    let now = NOW + 1_000;
    for (let step = 0; step < 20 && queue.cardIds.length > 0; step += 1) {
      queue = await rateSnapshot(snap, queue.cardIds[0]!, Rating.Good, now);
      now += 1_000;
    }
    expect(queue.cardIds).toHaveLength(0);
    expect(snap.logsToday.length).toBeGreaterThanOrEqual(7);
  });

  it('exhausts the new-card limit identically to a full reload', async () => {
    const notes = Array.from({ length: 5 }, (_, index) => note(`note-new-${index}`));
    const cards = notes.map((row, index) => newCard(`card-new-${index}`, row.id));
    await seedCards(notes, cards);

    const snap = await snapshot();
    let queue = await expectMatchesFull(snap, NOW);
    expect(queue.counts.new).toBe(2);
    expect(queue.cardIds).toHaveLength(2);

    let now = NOW + 1_000;
    for (const cardId of [...queue.cardIds]) {
      queue = await rateSnapshot(snap, cardId, Rating.Easy, now);
      now += 1_000;
    }
    expect(queue.counts.new).toBe(0);
    expect(queue.cardIds).toHaveLength(0);
    expect(queue.limitReached.new).toBe(true);
    expect(snap.logsToday).toHaveLength(2);
  });

  it('re-shows a learning card within the day window like a full reload', async () => {
    await seedCards(
      [note('note-learning')],
      [
        card('card-learning', 'note-learning', {
          state: State.Learning,
          step: 0,
          due_at: NOW - 5_000,
          stability: null,
          stability_fast: null,
          difficulty: null,
          reps: 1
        })
      ]
    );

    const snap = await snapshot();
    let queue = await expectMatchesFull(snap, NOW);
    expect(queue.cardIds).toEqual(['card-learning']);

    queue = await rateSnapshot(snap, 'card-learning', Rating.Good, NOW + 1_000);
    // Good moves the learning card to step 1 (10m), which is within the 20m
    // early-learning window when no other card is available.
    expect(queue.cardIds).toEqual(['card-learning']);
    expect(snap.cardRowsById.get('card-learning')?.state).toBe(State.Learning);
    expect(snap.cardRowsById.get('card-learning')?.step).toBe(1);

    queue = await rateSnapshot(snap, 'card-learning', Rating.Good, NOW + 2_000);
    expect(queue.cardIds).toHaveLength(0);
    expect(snap.cards.find((row) => row.id === 'card-learning')?.state).toBe(State.Review);
  });

  it('applies sibling burying to the snapshot', async () => {
    const reversed = note('note-reversed');
    await db.note.put(reversed);
    await seedCards(
      [reversed],
      [
        card('rev-front', 'note-reversed', { card_ord: 0 }),
        card('rev-back', 'note-reversed', { card_ord: 1 })
      ]
    );

    const snap = await snapshot();
    let queue = await expectMatchesFull(snap, NOW);
    expect(new Set(queue.cardIds)).toEqual(new Set(['rev-front', 'rev-back']));

    queue = await rateSnapshot(snap, 'rev-front', Rating.Good, NOW + 1_000);
    // The only other card shares the note, so bury_siblings removes it too.
    expect(queue.cardIds).toHaveLength(0);
    const sibling = snap.cardRowsById.get('rev-back');
    expect(sibling?.buried_until).toBe(NEXT_DAY_START);
    expect(snap.cards.find((row) => row.id === 'rev-back')?.buriedUntil).toBe(NEXT_DAY_START);
  });

  it('reloads correctly after an undo', async () => {
    await seedCards(
      [note('note-1'), note('note-2')],
      [card('card-1', 'note-1'), card('card-2', 'note-2')]
    );

    const snap = await snapshot();
    let queue = await expectMatchesFull(snap, NOW);
    expect(new Set(queue.cardIds)).toEqual(new Set(['card-1', 'card-2']));
    const now = NOW + 1_000;
    queue = await rateSnapshot(snap, 'card-1', Rating.Good, now);
    expect(queue.cardIds).toEqual(['card-2']);

    await undoLastReviewLocally(store, { cardId: 'card-1', now: now + 1_000 });
    const reloaded = await snapshot(now + 1_000);
    const afterUndo = await expectMatchesFull(reloaded, now + 1_000);
    expect(new Set(afterUndo.cardIds)).toEqual(new Set(['card-1', 'card-2']));
    expect(reloaded.cardRowsById.get('card-1')?.reps).toBe(2);
    await expectTodayMatchesFull(reloaded);
  });

  it('computes future due cards from the snapshot like a full table scan', async () => {
    const futureDue = NOW + 30 * 60_000;
    await seedCards(
      [note('note-future')],
      [card('card-future', 'note-future', { due_at: futureDue })]
    );

    const snap = await snapshot();
    const expected = await summarizeFutureFromTables(db, NOW);
    expect(summarizeSnapshotFutureDue(snap, NOW)).toEqual(expected);
  });
});

async function summarizeFutureFromTables(
  database: DimsDB,
  now: number
): Promise<{ futureDueAt: number | null; futureCount: number }> {
  const start = Date.parse('2026-06-15T00:00:00.000Z');
  const [decks, notes, cards] = await Promise.all([
    database.deck.toArray(),
    database.note.toArray(),
    database.card.toArray()
  ]);
  const activeDecks = new Set(
    decks
      .filter((deck) => deck.deleted_at === null)
      .filter((deck) => 'deckId' in TARGET && deck.id === TARGET.deckId)
      .map((deck) => deck.id)
  );
  const activeNotes = new Set(
    notes.filter((row) => row.deleted_at === null && row.status === 'active').map((row) => row.id)
  );
  let earliest: number | null = null;
  let count = 0;
  for (const row of cards) {
    if (row.deleted_at !== null || row.suspended === 1) continue;
    if (!activeDecks.has(row.deck_id) || !activeNotes.has(row.note_id)) continue;
    if (row.due_at <= now) continue;
    if (row.due_at < start + DAY) {
      count += 1;
      if (earliest === null || row.due_at < earliest) earliest = row.due_at;
    }
  }
  return { futureDueAt: earliest, futureCount: count };
}
