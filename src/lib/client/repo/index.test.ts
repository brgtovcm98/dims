import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating, State } from 'ts-fsrs';
import { buildQueues, type QueueTarget } from '../../core/queue/build.js';
import { dayStart } from '../../core/time/day.js';
import { createTestDb, createTestStore, seedBuiltinData } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import { toStudyCard, toStudyDeck, toStudyNote, toStudySettings } from '../db/mappers.js';
import type { CardRow, DeckRow, NoteRow, ReviewLogRow, ReviewUndoRow } from '../db/tables.js';
import { saveNoteLocally } from '../write/actions/note.js';
import { reviewCardLocally } from '../write/actions/review.js';
import { undoLastReviewLocally } from '../write/actions/undo.js';
import {
  buildQueueForTarget,
  buildQueuesForTargets,
  collectTodayQueueMediaShas,
  countActiveRows,
  summarizeReviewLogs
} from './index.js';

const NOW = 1_700_000_000_000;

let db: DimsDB;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
});

afterEach(async () => {
  await db.delete();
});

function deckRow(id: string, groupName = 'Group'): DeckRow {
  return {
    id,
    group_name: groupName,
    name: `Deck ${id}`,
    description: '',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: 'device-a',
    server_seq: 1
  };
}

function noteRow(id: string, deckId: string): NoteRow {
  return {
    id,
    deck_id: deckId,
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: id, back: id },
    sort_text: id,
    checksum: 1,
    status: 'active',
    source: 'ui',
    source_ref: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: 'device-a',
    server_seq: 1
  };
}

function reviewCardRow(id: string, noteId: string, deckId: string, dueAt: number): CardRow {
  return {
    id,
    note_id: noteId,
    template_id: null,
    card_ord: 0,
    deck_id: deckId,
    state: State.Review,
    due_at: dueAt,
    stability: null,
    stability_fast: null,
    difficulty: null,
    step: 0,
    reps: 0,
    lapses: 0,
    last_review_at: null,
    suspended: 0,
    buried_until: null,
    model_version: 'FSRS-7',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: 'device-a',
    server_seq: 1
  };
}

async function addDeck(id: string, groupName = 'Group'): Promise<void> {
  await db.deck.put(deckRow(id, groupName));
}

async function addReviewCard(id: string, deckId: string, dueAt: number): Promise<void> {
  const noteId = `note-${id}`;
  await db.note.put(noteRow(noteId, deckId));
  await db.card.put(reviewCardRow(id, noteId, deckId, dueAt));
}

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

  it('keeps deck queue results equal across the 7-deck / 8-deck scan threshold', async () => {
    // Same-day reviews with due order opposite to card ID order expose input-order RNG drift.
    await addReviewCard('card-a', 'deck-1', NOW + 300_000);
    await addReviewCard('card-b', 'deck-1', NOW + 100_000);
    for (let index = 2; index <= 7; index += 1) await addDeck(`deck-${index}`);
    const sevenIds = Array.from({ length: 7 }, (_, index) => `deck-${index + 1}`);
    const seven = await buildQueuesForTargets(db, {
      targets: sevenIds.map((deckId) => ({ deckId })),
      now: NOW,
      seed: 1
    });
    expect(seven[0].cardIds).toHaveLength(2);

    await addDeck('deck-8');
    const eightIds = [...sevenIds, 'deck-8'];
    const eight = await buildQueuesForTargets(db, {
      targets: eightIds.map((deckId) => ({ deckId })),
      now: NOW,
      seed: 1
    });
    expect(eight[0]).toEqual(seven[0]);
  });

  it('matches batch and single-deck cardIds when due order is opposite to card ID order', async () => {
    await addReviewCard('card-a', 'deck-1', NOW + 300_000);
    await addReviewCard('card-b', 'deck-1', NOW + 100_000);
    const deckIds = Array.from({ length: 8 }, (_, index) => `deck-${index + 1}`);
    for (const deckId of deckIds.slice(1)) await addDeck(deckId);

    const batch = await buildQueuesForTargets(db, {
      targets: deckIds.map((deckId) => ({ deckId })),
      now: NOW,
      seed: 1
    });
    const single = await buildQueueForTarget(db, {
      target: { deckId: 'deck-1' },
      now: NOW,
      seed: 1
    });
    expect(single.cardIds).toHaveLength(2);
    expect(batch[0].cardIds).toEqual(single.cardIds);
    expect(batch[0]).toEqual(single);
  });

  it('matches batch and single-group cardIds across decks with opposite due/ID order', async () => {
    await addReviewCard('card-a', 'deck-1', NOW + 300_000);
    await addReviewCard('card-b', 'deck-1', NOW + 100_000);
    await addReviewCard('card-c', 'deck-2', NOW + 300_000);
    await addReviewCard('card-d', 'deck-2', NOW + 100_000);
    const deckIds = Array.from({ length: 8 }, (_, index) => `deck-${index + 1}`);
    for (const deckId of deckIds.slice(1)) await addDeck(deckId);

    const batch = await buildQueuesForTargets(db, {
      targets: [...deckIds.map((deckId) => ({ deckId })), { groupName: 'Group' }],
      now: NOW,
      seed: 1
    });
    const singleGroup = await buildQueueForTarget(db, {
      target: { groupName: 'Group' },
      now: NOW,
      seed: 1
    });
    expect(singleGroup.cardIds).toHaveLength(4);
    expect(batch[deckIds.length].cardIds).toEqual(singleGroup.cardIds);
    expect(batch[deckIds.length]).toEqual(singleGroup);
  });
});

describe('summarizeReviewLogs', () => {
  const log = (
    id: string,
    reviewTime: number,
    rating: number,
    durationMs: number,
    stateBefore = 0
  ) =>
    ({
      id,
      review_time: reviewTime,
      kind: 'review',
      rating,
      duration_ms: durationMs,
      state_before: stateBefore
    }) as unknown as ReviewLogRow;
  const undo = (reviewId: string) => ({ review_id: reviewId }) as unknown as ReviewUndoRow;

  it('counts today reviews, study time and Again while excluding undone and earlier logs', () => {
    const start = NOW;
    const summary = summarizeReviewLogs(
      [
        log('again', start + 10, 1, 2_000, 2),
        log('good', start + 20, 3, 3_000, 2),
        log('undone', start + 30, 1, 4_000),
        log('yesterday', start - 1, 1, 5_000)
      ],
      [undo('undone')],
      start
    );
    expect(summary).toEqual({ reviewed: 2, studyMs: 5_000, again: 1, retention: 0.5 });
  });

  it('counts active rows without reading tombstones as active', async () => {
    await addDeck('deck-active');
    await db.deck.put({ ...deckRow('deck-deleted'), deleted_at: NOW + 100 });
    await db.note.put(noteRow('note-active', 'deck-1'));
    await db.note.put({ ...noteRow('note-deleted', 'deck-1'), deleted_at: NOW + 100 });
    await db.card.put(reviewCardRow('card-active', 'note-active', 'deck-1', NOW));
    await db.card.put({
      ...reviewCardRow('card-deleted', 'note-active', 'deck-1', NOW),
      deleted_at: NOW + 100
    });
    await db.note_tag.bulkPut([
      {
        note_id: 'note-active',
        tag: 'active',
        created_at: NOW,
        updated_at: NOW,
        deleted_at: null,
        device_id: 'device-a',
        server_seq: 1
      },
      {
        note_id: 'note-active',
        tag: 'deleted',
        created_at: NOW,
        updated_at: NOW,
        deleted_at: NOW + 100,
        device_id: 'device-a',
        server_seq: 2
      }
    ]);

    await expect(countActiveRows(db)).resolves.toEqual({
      deck: 2,
      note: 1,
      card: 1,
      note_tag: 1
    });
  });
});

const MEDIA_SHA = (value: number) => value.toString(16).padStart(64, '0');

async function seedLargeQueueDataset(now: number): Promise<void> {
  const settingsRow = (await db.settings.get('singleton'))!;
  await db.settings.put({
    ...settingsRow,
    timezone: 'UTC',
    day_start_hour: 4,
    enable_fuzz: 0,
    new_per_day: 200,
    reviews_per_day: 200
  });

  const deckIds = ['deck-1'];
  for (let index = 2; index <= 12; index += 1) {
    const id = `deck-${index}`;
    deckIds.push(id);
    await addDeck(id, index % 3 === 0 ? 'Other' : 'Group');
  }

  const notes: NoteRow[] = [];
  const cards: CardRow[] = [];
  let sequence = 0;
  for (let deckIndex = 0; deckIndex < deckIds.length; deckIndex += 1) {
    const deckId = deckIds[deckIndex]!;
    for (let index = 0; index < 250; index += 1) {
      sequence += 1;
      const noteId = `bulk-note-${String(deckIndex).padStart(2, '0')}-${String(index).padStart(3, '0')}`;
      const fields: Record<string, string> = {
        front: `Front ${sequence}`,
        back: `Back ${sequence}`,
        memo: `Memo ${sequence}`
      };
      if (sequence % 11 === 0) fields.back += ` ![img](/media/${MEDIA_SHA((sequence % 17) + 1)})`;
      if (sequence % 13 === 0) fields.memo = `[sound:${MEDIA_SHA((sequence % 19) + 1)}]`;
      if (sequence % 29 === 0) {
        fields.back += ` ![two](/media/${MEDIA_SHA(2)}) [sound:${MEDIA_SHA(3)}]`;
      }
      const status = index === 249 ? 'draft' : 'active';
      const noteDeletedAt = index === 248 ? now - 1_000 : null;
      notes.push({
        ...noteRow(noteId, deckId),
        fields,
        status,
        deleted_at: noteDeletedAt,
        server_seq: sequence
      });

      let state: number = State.New;
      let dueAt = now - 60 * 86_400_000;
      let suspended: 0 | 1 = 0;
      let buriedUntil: number | null = null;
      let cardDeletedAt: number | null = null;
      if (index >= 200 && index < 235) {
        state = State.Review;
        dueAt = now - 60_000 - (index % 5) * 60_000;
      } else if (index === 235) {
        state = State.Review;
        dueAt = now - 60_000;
        buriedUntil = now + 86_400_000;
      } else if (index === 236) {
        state = State.Review;
        dueAt = now - 60_000;
        buriedUntil = now - 1;
      } else if (index === 237) {
        state = State.Review;
        dueAt = now + 86_400_000;
      } else if (index === 238) {
        state = State.Learning;
        dueAt = now - 120_000;
      } else if (index === 239) {
        state = State.Relearning;
        dueAt = now - 120_000;
      } else if (index === 240) {
        suspended = 1;
      } else if (index === 241) {
        cardDeletedAt = now - 1_000;
      }
      cards.push({
        ...reviewCardRow(`bulk-card-${noteId}`, noteId, deckId, dueAt),
        state: state as CardRow['state'],
        suspended,
        buried_until: buriedUntil,
        deleted_at: cardDeletedAt,
        server_seq: sequence
      });
    }
  }
  await db.note.bulkPut(notes);
  await db.card.bulkPut(cards);
}

async function referenceQueues(now: number, seed: number, targets: readonly QueueTarget[]) {
  const settingsRow = (await db.settings.get('singleton'))!;
  const settings = toStudySettings(settingsRow);
  const start = dayStart(now, settings.timezone, settings.dayStartHour);
  const [decks, cardRows, noteRows, logRows, undoRows] = await Promise.all([
    db.deck.toArray(),
    db.card.toArray(),
    db.note.toArray(),
    db.review_log.where('review_time').aboveOrEqual(start).toArray(),
    db.review_undo.toArray()
  ]);
  const activeDecks = decks.filter((deck) => deck.deleted_at === null);
  const undone = new Set(undoRows.map((row) => row.review_id));
  const logsToday = logRows
    .filter((row) => row.review_time >= start && !undone.has(row.id))
    .map((row) => ({
      cardId: row.card_id,
      kind: row.kind,
      stateBefore: row.state_before
    }));
  const partitions = new Map<
    string,
    { cards: ReturnType<typeof toStudyCard>[]; notes: ReturnType<typeof toStudyNote>[] }
  >(activeDecks.map((deck) => [deck.id, { cards: [], notes: [] }]));
  for (const row of cardRows) {
    if (row.deleted_at !== null || row.suspended !== 0) continue;
    partitions.get(row.deck_id)?.cards.push(toStudyCard(row));
  }
  for (const row of noteRows) {
    if (row.deleted_at !== null || row.status !== 'active') continue;
    partitions.get(row.deck_id)?.notes.push(toStudyNote(row));
  }
  for (const partition of partitions.values()) {
    partition.cards.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  }
  return buildQueues({
    settings,
    logsToday,
    now,
    seed,
    targets: targets.map((target) => {
      const targetDecks = activeDecks.filter((deck) =>
        'deckId' in target ? deck.id === target.deckId : deck.group_name === target.groupName
      );
      const cards: ReturnType<typeof toStudyCard>[] = [];
      const notes: ReturnType<typeof toStudyNote>[] = [];
      for (const deck of targetDecks) {
        const partition = partitions.get(deck.id);
        if (!partition) continue;
        cards.push(...partition.cards);
        notes.push(...partition.notes);
      }
      cards.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
      return {
        cards,
        notes,
        decks: targetDecks.map(toStudyDeck),
        target
      };
    })
  });
}

async function referenceCollectMediaShas(now: number, seed: number): Promise<string[]> {
  const activeDecks = (await db.deck.toArray()).filter((deck) => deck.deleted_at === null);
  const queues = await referenceQueues(
    now,
    seed,
    activeDecks.map((deck) => ({ deckId: deck.id }))
  );
  const cardIds = new Set<string>();
  for (const queue of queues) {
    for (const id of queue.cardIds) cardIds.add(id);
  }
  const notes = new Map((await db.note.toArray()).map((note) => [note.id, note]));
  const cards = await db.card.bulkGet([...cardIds]);
  const shas = new Set<string>();
  for (const card of cards) {
    if (!card) continue;
    const note = notes.get(card.note_id);
    if (!note) continue;
    for (const value of Object.values(note.fields)) {
      for (const match of value.matchAll(/\/media\/([0-9a-f]{64})/g)) {
        shas.add(match[1]!);
      }
      for (const match of value.matchAll(/\[sound:([0-9a-f]{64})]/g)) {
        shas.add(match[1]!);
      }
    }
  }
  return [...shas];
}

describe('browser queue inputs and media prefetch shas', () => {
  it('matches full-scan queues for every deck and group on a large mixed dataset', async () => {
    await seedLargeQueueDataset(NOW);
    const activeDecks = (await db.deck.toArray()).filter((deck) => deck.deleted_at === null);
    const groupNames = [
      ...new Set(
        activeDecks.map((deck) => deck.group_name).filter((name): name is string => name !== null)
      )
    ];
    const targets: QueueTarget[] = [
      ...activeDecks.map((deck) => ({ deckId: deck.id })),
      ...groupNames.map((groupName) => ({ groupName }))
    ];
    const expected = await referenceQueues(NOW, 1, targets);
    const actual = await buildQueuesForTargets(db, { targets, now: NOW, seed: 1 });
    expect(actual).toEqual(expected);
  });

  it('collects the same media shas in the same order as the full-scan reference', async () => {
    await seedLargeQueueDataset(NOW);
    const expected = await referenceCollectMediaShas(NOW, 1);
    expect(expected.length).toBeGreaterThan(0);
    await expect(collectTodayQueueMediaShas(db, NOW, 1)).resolves.toEqual(expected);

    let yields = 0;
    const chunked = await collectTodayQueueMediaShas(db, NOW, 1, {
      yieldTo: async () => {
        yields += 1;
      }
    });
    expect(chunked).toEqual(expected);
    expect(yields).toBeGreaterThan(5);
  });

  it('stops chunked collection between reads when aborted', async () => {
    await seedLargeQueueDataset(NOW);
    const controller = new AbortController();
    let yields = 0;
    await expect(
      collectTodayQueueMediaShas(db, NOW, 1, {
        signal: controller.signal,
        yieldTo: async () => {
          yields += 1;
          controller.abort();
        }
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(yields).toBe(1);
  });
});
