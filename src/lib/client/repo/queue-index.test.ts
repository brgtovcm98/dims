import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { State } from 'ts-fsrs';
import { createTestDb, seedBuiltinData } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import type { CardRow, DeckRow, NoteRow } from '../db/tables.js';
import {
  buildQueuesForTargets,
  collectTodayQueueMediaShas,
  summarizeQueuesForTargets
} from './index.js';

const NOW = Date.parse('2026-06-15T12:00:00.000Z');
const DAY = 86_400_000;
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);

let db: DimsDB;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
  const settings = (await db.settings.get('singleton'))!;
  await db.settings.put({
    ...settings,
    timezone: 'UTC',
    day_start_hour: 0,
    new_per_day: 2,
    reviews_per_day: 3,
    bury_siblings: 1,
    learning_steps: '1m 2d',
    relearning_steps: '10m'
  });
});

afterEach(async () => {
  await db.delete();
});

function deck(id: string, groupName: string | null): DeckRow {
  return {
    id,
    group_name: groupName,
    name: `Deck ${id}`,
    description: '',
    created_at: NOW - DAY,
    updated_at: NOW - DAY,
    deleted_at: null,
    device_id: 'device-a',
    server_seq: 1
  };
}

function note(id: string, deckId: string, overrides: Partial<NoteRow> = {}): NoteRow {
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
    server_seq: 1,
    ...overrides
  };
}

function card(
  id: string,
  noteId: string,
  deckId: string,
  overrides: Partial<CardRow> = {}
): CardRow {
  return {
    id,
    note_id: noteId,
    template_id: null,
    card_ord: 0,
    deck_id: deckId,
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

async function seedSummaryFixture(): Promise<DeckRow[]> {
  const decks = [
    deck('deck-a', 'Group A'),
    deck('deck-b', 'Group A'),
    deck('deck-c', 'Group B'),
    deck('deck-d', null)
  ];
  await db.deck.bulkPut(decks);

  const notes: NoteRow[] = [
    note('note-a1', 'deck-a', {
      fields: { front: 'A1', back: `Image /media/${SHA_A}` }
    }),
    note('note-a2', 'deck-a', {
      fields: { front: 'A2', back: `Sound [sound:${SHA_B}]` }
    }),
    note('note-a3', 'deck-a', { status: 'draft' }),
    note('note-a4', 'deck-a', { deleted_at: NOW - 1_000 }),
    note('note-a5', 'deck-a'),
    note('note-b1', 'deck-b', {
      fields: { front: 'B1', back: `Image /media/${SHA_C}` }
    }),
    note('note-b2', 'deck-b'),
    note('note-c1', 'deck-c', {
      fields: { front: 'C1', back: `Image /media/${SHA_C}` }
    }),
    note('note-d1', 'deck-d')
  ];
  await db.note.bulkPut(notes);

  const cards: CardRow[] = [
    // deck-a: new cards (one future buried), learning + day learning, due reviews, future review.
    card('a-new-1', 'note-a1', 'deck-a', { state: State.New, due_at: NOW, stability: null }),
    card('a-new-2', 'note-a2', 'deck-a', { state: State.New, due_at: NOW, stability: null }),
    card('a-new-3', 'note-a5', 'deck-a', { state: State.New, due_at: NOW, stability: null }),
    card('a-learn-now', 'note-a1', 'deck-a', {
      state: State.Learning,
      step: 0,
      due_at: NOW - 10_000
    }),
    card('a-learn-day', 'note-a2', 'deck-a', {
      state: State.Learning,
      step: 1,
      due_at: NOW + 3_600_000
    }),
    card('a-review-1', 'note-a1', 'deck-a'),
    card('a-review-buried', 'note-a2', 'deck-a', { buried_until: NOW + DAY }),
    card('a-review-future', 'note-a1', 'deck-a', { due_at: NOW + 2 * DAY }),
    card('a-review-suspended', 'note-a1', 'deck-a', { suspended: 1 }),
    card('a-review-deleted', 'note-a1', 'deck-a', { deleted_at: NOW - 1_000 }),
    card('a-draft-note', 'note-a3', 'deck-a', { state: State.New, due_at: NOW }),
    card('a-deleted-note', 'note-a4', 'deck-a'),
    card('a-missing-note', 'missing-note', 'deck-a'),
    // deck-b: review due plus rebuild learning; note-b1 carries media.
    card('b-review-1', 'note-b1', 'deck-b'),
    card('b-review-2', 'note-b1', 'deck-b', { due_at: NOW + 120_000 }),
    card('b-relearn', 'note-b2', 'deck-b', {
      state: State.Relearning,
      step: 0,
      due_at: NOW - 5_000
    }),
    // deck-c: due review would otherwise add media SHA_C, but is deleted.
    card('c-review-deleted', 'note-c1', 'deck-c', { deleted_at: NOW - 5_000 }),
    card('c-review-ok', 'note-c1', 'deck-c', { due_at: NOW - 5_000 }),
    // deck-d: new card in ungrouped deck.
    card('d-new-1', 'note-d1', 'deck-d', { state: State.New, due_at: NOW, stability: null })
  ];
  await db.card.bulkPut(cards);
  return decks;
}

function targetsFor(decks: DeckRow[]) {
  const groups = [
    ...new Set(decks.map((d) => d.group_name).filter((g): g is string => g !== null))
  ];
  return [...decks.map((d) => ({ deckId: d.id })), ...groups.map((groupName) => ({ groupName }))];
}

describe('indexed queue summary', () => {
  it('matches full buildQueuesForTargets counts, limits and due reviews', async () => {
    const decks = await seedSummaryFixture();
    const targets = targetsFor(decks);
    const full = await buildQueuesForTargets(db, { targets, now: NOW, seed: 1 });
    const summary = await summarizeQueuesForTargets(db, { targets, now: NOW, seed: 1 });

    expect(summary).toEqual(
      full.map((queue) => ({
        counts: queue.counts,
        dueReviews: queue.dueReviews,
        remaining: queue.remaining,
        limitReached: queue.limitReached,
        total: queue.cardIds.length
      }))
    );
    // A preloaded home call gives the same result.
    const settingsRow = (await db.settings.get('singleton'))!;
    const deckRows = await db.deck.toArray();
    const preloaded = await summarizeQueuesForTargets(db, {
      targets,
      now: NOW,
      seed: 1,
      preloaded: {
        settingsRow,
        deckRows,
        logRows: await db.review_log.toArray(),
        undoRows: await db.review_undo.toArray()
      }
    });
    expect(preloaded).toEqual(summary);
  });

  it('collects media only from cards in today queues', async () => {
    const decks = await seedSummaryFixture();
    const full = await buildQueuesForTargets(db, {
      targets: decks.map((d) => ({ deckId: d.id })),
      now: NOW,
      seed: 1
    });
    const cardIds = new Set(full.flatMap((queue) => queue.cardIds));
    const cards = await db.card.bulkGet([...cardIds]);
    const noteIds = new Set(cards.flatMap((row) => (row ? [row.note_id] : [])));
    const notes = await db.note.bulkGet([...noteIds]);
    const expected = new Set<string>();
    for (const row of notes) {
      if (!row) continue;
      for (const value of Object.values(row.fields)) {
        for (const match of value.matchAll(/\/media\/([0-9a-f]{64})/g)) expected.add(match[1]!);
        for (const match of value.matchAll(/\[sound:([0-9a-f]{64})]/g)) expected.add(match[1]!);
      }
    }

    const actual = await collectTodayQueueMediaShas(db, NOW);
    expect(new Set(actual)).toEqual(expected);
    // SHA_C is only referenced by deck-c's due review (in queue) and deck-b note-b1;
    // the deleted deck-c card is excluded, while note-b1 is included via its cards.
    expect(actual).toContain(SHA_C);
    expect(actual).toContain(SHA_A);
  });
});
