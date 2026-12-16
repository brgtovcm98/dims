import { and, count, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { Rating, State } from 'ts-fsrs';
import type { TestDatabase } from '../../db/testing.js';
import {
  auditLog,
  card,
  deck,
  device,
  note,
  noteTag,
  noteType,
  noteTypeVersion,
  reviewLog,
  reviewUndo,
  settings
} from '../../db/schema.js';
import { pushSync } from './push.js';
import { pullSync } from './pull.js';
import { toStudyCard, toStudySettings } from '../study/mappers.js';
import { reviewCard } from '../../../core/scheduler/review.js';
import { extractSortText } from '../../../core/cardgen/index.js';
import { checksum } from '../../../core/text/normalize.js';
import { nextDayStart } from '../../../core/time/day.js';
import { BUILTIN_NOTE_TYPES } from '../../../core/notetype/index.js';
import type { SyncOp } from '../../../shared/schema/sync.js';
import { SYNC_PROTOCOL } from '../../../shared/limits.js';
import { nextTestSeq } from '../study/testing.js';
import {
  cardRowOf,
  cardUpsertOp,
  ctxFor,
  deckOp,
  deckRowOf,
  deleteDeckOp,
  deleteNoteOp,
  deleteTagOp,
  insertDevice,
  nextSeq,
  noteOp,
  noteTypeOp,
  resetOp,
  reviewOp,
  settingsOp,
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
  insertDevice(current, { id: 'device-2' });
  return current;
}

async function push(
  db: TestDatabase,
  deviceId: string,
  ops: SyncOp[],
  options: { ack?: number; now?: number } = {}
) {
  return pushSync(ctxFor(db, deviceId, options.now ?? SYNC_NOW), {
    protocol: SYNC_PROTOCOL,
    device_id: deviceId,
    ack_seq: options.ack ?? 0,
    ops
  });
}

function baseOps(db: TestDatabase, noteId = 'note-1'): { deck: SyncOp; note: SyncOp } {
  return {
    deck: deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' }),
    note: noteOp(nextSeq(), {
      id: noteId,
      deckId: 'deck-1',
      fields: { front: 'front', back: 'back' }
    })
  };
}

describe('sync push scenarios (F 8절, server side)', () => {
  it('applies 50 offline reviews and stores matching card states (F 8.1)', async () => {
    const db = setup();
    const deckCreate = deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' });
    const notes = Array.from({ length: 50 }, (_, index) =>
      noteOp(nextSeq(), {
        id: `note-${index}`,
        deckId: 'deck-1',
        fields: { front: `front ${index}`, back: `back ${index}` }
      })
    );
    await push(db, 'device-1', [deckCreate, ...notes]);

    const cards = db.db.select().from(card).all();
    expect(cards).toHaveLength(50);

    const reviewOps = cards.map((row, index) =>
      reviewOp(nextSeq(), row, {
        rating: Rating.Good,
        reviewTime: SYNC_NOW + 60_000 + index
      })
    );
    const response = await push(db, 'device-1', reviewOps);
    expect(response.results.every((result) => result.status === 'applied')).toBe(true);
    expect(db.db.select({ value: count() }).from(reviewLog).get()?.value).toBe(50);

    const settingsRow = db.db.select().from(settings).get();
    if (!settingsRow) throw new Error('settings missing');
    const studySettings = toStudySettings(settingsRow);

    for (const [index, row] of cards.entries()) {
      const stored = cardRowOf(db, row.id);
      const expected = reviewCard({
        card: toStudyCard(row),
        rating: Rating.Good,
        now: SYNC_NOW + 60_000 + index,
        durationMs: 1_000,
        settings: studySettings
      }).card;

      expect(stored.state).toBe(expected.state);
      expect(stored.dueAt).toBe(expected.dueAt);
      expect(stored.stability).toBe(expected.stability);
      expect(stored.difficulty).toBe(expected.difficulty);
      expect(stored.step).toBe(expected.step);
      expect(stored.reps).toBe(expected.reps);
      expect(stored.lapses).toBe(expected.lapses);
    }
  });

  it('returns duplicate without applying twice after a lost response (F 8.2)', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    const cardRow = db.db.select().from(card).all()[0];
    const review = reviewOp(nextSeq(), cardRow, {
      rating: Rating.Good,
      reviewTime: SYNC_NOW + 60_000
    });

    const first = await push(db, 'device-1', [review]);
    expect(first.results[0].status).toBe('applied');
    const logsAfterFirst = db.db.select({ value: count() }).from(reviewLog).get()?.value;

    const resend = await push(db, 'device-1', [review]);
    expect(resend.results[0].status).toBe('duplicate');
    expect(db.db.select({ value: count() }).from(reviewLog).get()?.value).toBe(logsAfterFirst);
  });

  it('replays when two devices review the same card offline (F 8.3)', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    const initial = db.db.select().from(card).all()[0];

    const reviewA = reviewOp(nextSeq(), initial, {
      rating: Rating.Good,
      reviewTime: SYNC_NOW + 60_000
    });
    const reviewB = reviewOp(nextSeq(), initial, {
      rating: Rating.Easy,
      reviewTime: SYNC_NOW + 120_000,
      deviceId: 'device-2'
    });

    await push(db, 'device-1', [reviewA]);
    const responseB = await push(db, 'device-2', [reviewB]);
    expect(responseB.results[0].status).toBe('applied');
    expect(db.db.select({ value: count() }).from(reviewLog).get()?.value).toBe(2);

    const settingsRow = db.db.select().from(settings).get();
    if (!settingsRow) throw new Error('settings missing');
    const studySettings = toStudySettings(settingsRow);
    const afterA = reviewCard({
      card: toStudyCard(initial),
      rating: Rating.Good,
      now: SYNC_NOW + 60_000,
      durationMs: 1_000,
      settings: studySettings
    }).card;
    const expected = reviewCard({
      card: afterA,
      rating: Rating.Easy,
      now: SYNC_NOW + 120_000,
      durationMs: 1_000,
      settings: studySettings
    }).card;

    const stored = cardRowOf(db, initial.id);
    expect(stored.state).toBe(expected.state);
    expect(stored.dueAt).toBe(expected.dueAt);
    expect(stored.stability).toBe(expected.stability);
    expect(stored.reps).toBe(expected.reps);
  });

  it('keeps the later note edit through LWW and ignores the stale one (F 8.4)', async () => {
    const db = setup();
    const deck = deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' });
    const early = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'early', back: 'back' },
      updatedAt: SYNC_NOW + 1_000
    });
    await push(db, 'device-1', [deck, early]);

    const late = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'late', back: 'back' },
      updatedAt: SYNC_NOW + 2_000,
      deviceId: 'device-2'
    });
    await push(db, 'device-2', [late]);
    expect(db.db.select().from(note).where(eq(note.id, 'note-1')).get()?.fields.front).toBe('late');

    const stale = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'stale', back: 'back' },
      updatedAt: SYNC_NOW + 500
    });
    await push(db, 'device-1', [stale]);
    expect(db.db.select().from(note).where(eq(note.id, 'note-1')).get()?.fields.front).toBe('late');
  });

  it('keeps a deleted note deleted when an offline edit arrives later (F 8.5)', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    const cardRow = db.db.select().from(card).all()[0];

    const tagCreate: SyncOp = {
      device_seq: nextSeq(),
      kind: 'upsert',
      entity: 'note_tag',
      entity_id: 'note-1:tag',
      client_time: SYNC_NOW,
      payload: {
        note_id: 'note-1',
        tag: 'tag',
        created_at: SYNC_NOW,
        updated_at: SYNC_NOW,
        device_id: 'device-1'
      }
    };
    await push(db, 'device-1', [tagCreate]);
    await push(db, 'device-1', [deleteNoteOp(nextSeq(), 'note-1', SYNC_NOW + 1_000)]);

    const edit = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'edited', back: 'back' },
      updatedAt: SYNC_NOW + 2_000
    });
    const response = await push(db, 'device-1', [edit]);
    expect(response.results[0].status).toBe('applied');

    const noteRow = db.db.select().from(note).where(eq(note.id, 'note-1')).get();
    expect(noteRow?.deletedAt).not.toBeNull();
    expect(noteRow?.fields.front).toBe('front');
    expect(cardRowOf(db, cardRow.id).deletedAt).not.toBeNull();
    expect(
      db.db
        .select()
        .from(noteTag)
        .where(and(eq(noteTag.noteId, 'note-1'), eq(noteTag.tag, 'tag')))
        .get()?.deletedAt
    ).not.toBeNull();
  });

  it('cascades a note upsert tombstone to cards, tags and note_fts only within that note (B 4절)', async () => {
    const db = setup();
    await push(db, 'device-1', [
      deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' }),
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-1',
        fields: { front: 'first front', back: 'first back' }
      }),
      noteOp(nextSeq(), {
        id: 'note-2',
        deckId: 'deck-1',
        fields: { front: 'second front', back: 'second back' }
      })
    ]);
    await push(db, 'device-1', [
      {
        device_seq: nextSeq(),
        kind: 'upsert',
        entity: 'note_tag',
        entity_id: 'note-1:tag',
        client_time: SYNC_NOW,
        payload: {
          note_id: 'note-1',
          tag: 'tag',
          created_at: SYNC_NOW,
          updated_at: SYNC_NOW
        }
      }
    ]);
    const ftsCount = (noteId: string) =>
      db.sqlite.prepare('SELECT note_id FROM note_fts WHERE note_id = ?').get(noteId);
    expect(ftsCount('note-1')).toBeDefined();
    expect(ftsCount('note-2')).toBeDefined();

    const tombstone = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'first front', back: 'first back' },
      updatedAt: SYNC_NOW + 1_000
    });
    tombstone.payload = { ...tombstone.payload, deleted_at: SYNC_NOW + 1_000 };
    const response = await push(db, 'device-1', [tombstone]);
    expect(response.results[0].status).toBe('applied');

    expect(db.db.select().from(note).where(eq(note.id, 'note-1')).get()?.deletedAt).not.toBeNull();
    expect(
      db.db.select().from(card).where(eq(card.noteId, 'note-1')).get()?.deletedAt
    ).not.toBeNull();
    expect(
      db.db
        .select()
        .from(noteTag)
        .where(and(eq(noteTag.noteId, 'note-1'), eq(noteTag.tag, 'tag')))
        .get()?.deletedAt
    ).not.toBeNull();
    expect(ftsCount('note-1')).toBeUndefined();

    expect(db.db.select().from(note).where(eq(note.id, 'note-2')).get()?.deletedAt).toBeNull();
    expect(db.db.select().from(card).where(eq(card.noteId, 'note-2')).get()?.deletedAt).toBeNull();
    expect(ftsCount('note-2')).toBeDefined();
  });

  it('cascades a deck upsert tombstone to its notes, cards, tags and note_fts without touching other decks (B 4절)', async () => {
    const db = setup();
    await push(db, 'device-1', [
      deckOp(nextSeq(), { id: 'deck-1', name: 'Deck one' }),
      deckOp(nextSeq(), { id: 'deck-2', name: 'Deck two' }),
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-1',
        fields: { front: 'deck one front', back: 'deck one back' }
      }),
      noteOp(nextSeq(), {
        id: 'note-2',
        deckId: 'deck-2',
        fields: { front: 'deck two front', back: 'deck two back' }
      })
    ]);
    await push(db, 'device-1', [
      {
        device_seq: nextSeq(),
        kind: 'upsert',
        entity: 'note_tag',
        entity_id: 'note-1:tag',
        client_time: SYNC_NOW,
        payload: {
          note_id: 'note-1',
          tag: 'tag',
          created_at: SYNC_NOW,
          updated_at: SYNC_NOW
        }
      }
    ]);
    const ftsCount = (noteId: string) =>
      db.sqlite.prepare('SELECT note_id FROM note_fts WHERE note_id = ?').get(noteId);
    expect(ftsCount('note-1')).toBeDefined();
    expect(ftsCount('note-2')).toBeDefined();

    const tombstone = deckOp(nextSeq(), {
      id: 'deck-1',
      name: 'Deck one',
      updatedAt: SYNC_NOW + 1_000
    });
    tombstone.payload = { ...tombstone.payload, deleted_at: SYNC_NOW + 1_000 };
    const response = await push(db, 'device-1', [tombstone]);
    expect(response.results[0].status).toBe('applied');

    expect(deckRowOf(db, 'deck-1').deletedAt).not.toBeNull();
    expect(db.db.select().from(note).where(eq(note.id, 'note-1')).get()?.deletedAt).not.toBeNull();
    expect(
      db.db.select().from(card).where(eq(card.noteId, 'note-1')).get()?.deletedAt
    ).not.toBeNull();
    expect(
      db.db
        .select()
        .from(noteTag)
        .where(and(eq(noteTag.noteId, 'note-1'), eq(noteTag.tag, 'tag')))
        .get()?.deletedAt
    ).not.toBeNull();
    expect(ftsCount('note-1')).toBeUndefined();

    expect(deckRowOf(db, 'deck-2').deletedAt).toBeNull();
    expect(db.db.select().from(note).where(eq(note.id, 'note-2')).get()?.deletedAt).toBeNull();
    expect(db.db.select().from(card).where(eq(card.noteId, 'note-2')).get()?.deletedAt).toBeNull();
    expect(ftsCount('note-2')).toBeDefined();
  });

  it('merges the same normalized tag from two devices (F 8.7)', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);

    const tagA: SyncOp = {
      device_seq: nextSeq(),
      kind: 'upsert',
      entity: 'note_tag',
      entity_id: 'note-1:tag',
      client_time: SYNC_NOW + 1_000,
      payload: {
        note_id: 'note-1',
        tag: '영어::구동사',
        created_at: SYNC_NOW + 1_000,
        updated_at: SYNC_NOW + 1_000,
        device_id: 'device-1'
      }
    };
    const tagB: SyncOp = {
      ...tagA,
      device_seq: nextSeq(),
      client_time: SYNC_NOW + 2_000,
      payload: { ...tagA.payload, updated_at: SYNC_NOW + 2_000, device_id: 'device-2' }
    };

    await push(db, 'device-1', [tagA]);
    await push(db, 'device-2', [tagB]);

    const rows = db.db
      .select()
      .from(noteTag)
      .where(and(eq(noteTag.noteId, 'note-1'), eq(noteTag.tag, '영어::구동사')))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0].deletedAt).toBeNull();
    expect(rows[0].updatedAt).toBe(SYNC_NOW + 2_000);
  });

  it('renames the later duplicate deck name in a group (F 8.8)', async () => {
    const db = setup();
    await push(db, 'device-1', [deckOp(nextSeq(), { id: 'deck-1', name: '영어', groupName: 'g' })]);
    const response = await push(db, 'device-2', [
      deckOp(nextSeq(), { id: 'deck-2', name: '영어', groupName: 'g', deviceId: 'device-2' })
    ]);

    expect(response.results[0].status).toBe('conflict_resolved');
    expect(response.results[0].renamed_to).toBe('영어 (2)');
    expect(db.db.select().from(deck).where(eq(deck.id, 'deck-2')).get()?.name).toBe('영어 (2)');

    await push(db, 'device-1', [
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-1',
        fields: { front: 'a', back: 'b' }
      })
    ]);
    await push(db, 'device-2', [
      noteOp(nextSeq(), {
        id: 'note-2',
        deckId: 'deck-2',
        fields: { front: 'c', back: 'd' },
        deviceId: 'device-2'
      })
    ]);

    const cards = db.db.select().from(card).all();
    expect(cards).toHaveLength(2);
    for (const row of cards) {
      const noteRow = db.db.select().from(note).where(eq(note.id, row.noteId)).get();
      expect(row.deckId).toBe(noteRow?.deckId);
    }
  });

  it('soft-deletes and revives cloze cards by id (F 8.12)', async () => {
    const db = setup();
    await push(db, 'device-1', [deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' })]);
    const create = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { text: '{{c1::a}} {{c2::b}}' },
      notetype: 'cloze',
      updatedAt: SYNC_NOW + 1_000
    });
    const created = await push(db, 'device-1', [create]);
    expect(created.results[0].card_ids).toHaveLength(2);

    const c2 = db.db
      .select()
      .from(card)
      .where(and(eq(card.noteId, 'note-1'), eq(card.cardOrd, 2)))
      .get();
    if (!c2) throw new Error('c2 missing');
    await push(db, 'device-1', [
      reviewOp(nextSeq(), c2, { rating: Rating.Good, reviewTime: SYNC_NOW + 2_000 })
    ]);

    const remove = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { text: '{{c1::a}}' },
      notetype: 'cloze',
      updatedAt: SYNC_NOW + 3_000
    });
    await push(db, 'device-1', [remove]);
    const removed = cardRowOf(db, c2.id);
    expect(removed.deletedAt).not.toBeNull();
    expect(
      db.db.select({ value: count() }).from(reviewLog).where(eq(reviewLog.cardId, c2.id)).get()
        ?.value
    ).toBe(1);

    const revive = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { text: '{{c1::a}} {{c2::b}}' },
      notetype: 'cloze',
      updatedAt: SYNC_NOW + 4_000
    });
    await push(db, 'device-1', [revive]);
    const revived = cardRowOf(db, c2.id);
    expect(revived.deletedAt).toBeNull();
    expect(revived.state).toBe(State.Learning);
    expect(
      db.db.select({ value: count() }).from(reviewLog).where(eq(reviewLog.cardId, c2.id)).get()
        ?.value
    ).toBe(1);
  });

  it('replays instead of restoring when device A undoes a superseded review (F 8.19)', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    const initial = db.db.select().from(card).all()[0];

    const reviewA = reviewOp(nextSeq(), initial, {
      rating: Rating.Good,
      reviewTime: SYNC_NOW + 60_000
    });
    const reviewB = reviewOp(nextSeq(), initial, {
      rating: Rating.Easy,
      reviewTime: SYNC_NOW + 120_000,
      deviceId: 'device-2'
    });
    await push(db, 'device-1', [reviewA]);
    await push(db, 'device-2', [reviewB]);

    const logA = db.db
      .select()
      .from(reviewLog)
      .where(and(eq(reviewLog.cardId, initial.id), eq(reviewLog.deviceId, 'device-1')))
      .get();
    if (!logA) throw new Error('device A log missing');

    const undoResponse = await push(db, 'device-1', [
      undoOp(nextSeq(), initial.id, { reviewId: logA.id, createdAt: SYNC_NOW + 180_000 })
    ]);
    expect(undoResponse.results[0].status).toBe('applied');
    expect(db.db.select({ value: count() }).from(reviewUndo).get()?.value).toBe(1);

    const settingsRow = db.db.select().from(settings).get();
    if (!settingsRow) throw new Error('settings missing');
    const expected = reviewCard({
      card: toStudyCard(initial),
      rating: Rating.Easy,
      now: SYNC_NOW + 120_000,
      durationMs: 1_000,
      settings: toStudySettings(settingsRow)
    }).card;

    const stored = cardRowOf(db, initial.id);
    expect(stored.state).toBe(expected.state);
    expect(stored.dueAt).toBe(expected.dueAt);
    expect(stored.stability).toBe(expected.stability);
  });

  it('preserves device A review when device B undoes a replayed review (H2)', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    const initial = db.db.select().from(card).all()[0];

    const settingsRow = db.db.select().from(settings).get();
    if (!settingsRow) throw new Error('settings missing');
    const studySettings = toStudySettings(settingsRow);

    const reviewA = reviewOp(nextSeq(), initial, {
      rating: Rating.Good,
      reviewTime: SYNC_NOW + 60_000
    });
    await push(db, 'device-1', [reviewA]);
    const expectedAfterA = reviewCard({
      card: toStudyCard(initial),
      rating: Rating.Good,
      now: SYNC_NOW + 60_000,
      durationMs: 1_000,
      settings: studySettings
    }).card;
    expect(cardRowOf(db, initial.id)).toMatchObject({
      state: expectedAfterA.state,
      dueAt: expectedAfterA.dueAt,
      stability: expectedAfterA.stability,
      reps: expectedAfterA.reps
    });

    const logA = db.db
      .select()
      .from(reviewLog)
      .where(and(eq(reviewLog.cardId, initial.id), eq(reviewLog.deviceId, 'device-1')))
      .get();
    if (!logA) throw new Error('device A log missing');

    // Device B reviewed offline from the initial New snapshot at t2 > t1.
    const reviewB = reviewOp(nextSeq(), initial, {
      rating: Rating.Easy,
      reviewTime: SYNC_NOW + 120_000,
      deviceId: 'device-2'
    });
    const responseB = await push(db, 'device-2', [reviewB]);
    expect(responseB.results[0].status).toBe('applied');

    const logB = db.db
      .select()
      .from(reviewLog)
      .where(and(eq(reviewLog.cardId, initial.id), eq(reviewLog.deviceId, 'device-2')))
      .get();
    if (!logB) throw new Error('device B log missing');
    expect(logB).toMatchObject({
      stateBefore: expectedAfterA.state,
      dueBefore: expectedAfterA.dueAt,
      lastReviewBefore: expectedAfterA.lastReviewAt,
      stabilityBefore: expectedAfterA.stability,
      stabilityFastBefore: expectedAfterA.stabilityFast,
      difficultyBefore: expectedAfterA.difficulty,
      stepBefore: expectedAfterA.step,
      repsBefore: expectedAfterA.reps,
      lapsesBefore: expectedAfterA.lapses
    });

    const undoB = await push(db, 'device-2', [
      undoOp(nextSeq(), initial.id, { reviewId: logB.id, createdAt: SYNC_NOW + 180_000 })
    ]);
    expect(undoB.results[0].status).toBe('applied');
    expect(db.db.select({ value: count() }).from(reviewLog).get()?.value).toBe(2);

    const stored = cardRowOf(db, initial.id);
    expect(stored.state).toBe(expectedAfterA.state);
    expect(stored.dueAt).toBe(expectedAfterA.dueAt);
    expect(stored.stability).toBe(expectedAfterA.stability);
    expect(stored.difficulty).toBe(expectedAfterA.difficulty);
    expect(stored.step).toBe(expectedAfterA.step);
    expect(stored.reps).toBe(expectedAfterA.reps);
    expect(stored.lapses).toBe(expectedAfterA.lapses);
    expect(stored.lastReviewAt).toBe(expectedAfterA.lastReviewAt);
    expect(db.db.select().from(reviewLog).where(eq(reviewLog.id, logA.id)).get()).toEqual(logA);
  });

  it('replays a middle undo among three reviews and does not restore a stale latest snapshot', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    const initial = db.db.select().from(card).all()[0];

    const settingsRow = db.db.select().from(settings).get();
    if (!settingsRow) throw new Error('settings missing');
    const studySettings = toStudySettings(settingsRow);

    const t1 = SYNC_NOW + 60_000;
    const t2 = SYNC_NOW + 120_000;
    const t3 = SYNC_NOW + 180_000;
    await push(db, 'device-1', [
      reviewOp(nextSeq(), initial, { rating: Rating.Good, reviewTime: t1 })
    ]);
    const after1 = cardRowOf(db, initial.id);
    await push(db, 'device-1', [
      reviewOp(nextSeq(), after1, { rating: Rating.Easy, reviewTime: t2 })
    ]);
    const after2 = cardRowOf(db, initial.id);
    await push(db, 'device-1', [
      reviewOp(nextSeq(), after2, { rating: Rating.Good, reviewTime: t3 })
    ]);

    const logs = db.db
      .select()
      .from(reviewLog)
      .where(and(eq(reviewLog.cardId, initial.id), eq(reviewLog.kind, 'review')))
      .all()
      .sort((left, right) => left.reviewTime - right.reviewTime);
    expect(logs).toHaveLength(3);
    const log2 = logs[1]!;
    const log3 = logs[2]!;

    const expectedAfter1 = reviewCard({
      card: toStudyCard(initial),
      rating: Rating.Good,
      now: t1,
      durationMs: 1_000,
      settings: studySettings
    }).card;
    const expectedAfterSkipping2 = reviewCard({
      card: expectedAfter1,
      rating: Rating.Good,
      now: t3,
      durationMs: 1_000,
      settings: studySettings
    }).card;

    const undoMiddle = await push(db, 'device-1', [
      undoOp(nextSeq(), initial.id, { reviewId: log2.id, createdAt: t3 + 1_000 })
    ]);
    expect(undoMiddle.results[0].status).toBe('applied');
    const storedAfterMiddle = cardRowOf(db, initial.id);
    expect(storedAfterMiddle).toMatchObject({
      state: expectedAfterSkipping2.state,
      dueAt: expectedAfterSkipping2.dueAt,
      stability: expectedAfterSkipping2.stability,
      difficulty: expectedAfterSkipping2.difficulty,
      step: expectedAfterSkipping2.step,
      reps: expectedAfterSkipping2.reps,
      lapses: expectedAfterSkipping2.lapses
    });

    // log3's snapshot includes the now-undone t2 review, so undoing log3 must
    // replay the remaining valid log1 instead of restoring that stale snapshot.
    const undoLatest = await push(db, 'device-1', [
      undoOp(nextSeq(), initial.id, { reviewId: log3.id, createdAt: t3 + 2_000 })
    ]);
    expect(undoLatest.results[0].status).toBe('applied');
    const storedAfterLatest = cardRowOf(db, initial.id);
    expect(storedAfterLatest).toMatchObject({
      state: expectedAfter1.state,
      dueAt: expectedAfter1.dueAt,
      stability: expectedAfter1.stability,
      difficulty: expectedAfter1.difficulty,
      step: expectedAfter1.step,
      reps: expectedAfter1.reps,
      lapses: expectedAfter1.lapses
    });
    expect(
      db.db.select({ value: count() }).from(reviewLog).where(eq(reviewLog.cardId, initial.id)).get()
        ?.value
    ).toBe(3);
    expect(db.db.select({ value: count() }).from(reviewUndo).get()?.value).toBe(2);
  });

  it('stores a schema rejection and returns it again on resend', async () => {
    const db = setup();
    await push(db, 'device-1', [deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' })]);
    await push(db, 'device-1', [
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-1',
        fields: { front: 'a', back: 'b' },
        updatedAt: SYNC_NOW + 1_000
      })
    ]);

    const basicVersion = db.db
      .select()
      .from(noteTypeVersion)
      .where(eq(noteTypeVersion.id, 'basic@1'))
      .get();
    if (!basicVersion) throw new Error('basic@1 missing');
    db.db
      .insert(noteTypeVersion)
      .values({
        id: 'basic@2',
        typeId: 'basic',
        parentId: 'basic@1',
        definition: basicVersion.definition,
        createdAt: SYNC_NOW,
        deviceId: null,
        serverSeq: nextTestSeq()
      })
      .run();
    db.db.update(note).set({ versionId: 'basic@2' }).where(eq(note.id, 'note-1')).run();

    const oldVersionEdit = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'old version edit', back: 'b' },
      updatedAt: SYNC_NOW + 2_000
    });

    const first = await push(db, 'device-1', [oldVersionEdit]);
    expect(first.results[0].status).toBe('rejected');
    expect(first.results[0].reason).toBe('schema_changed');

    const resend = await push(db, 'device-1', [oldVersionEdit]);
    expect(resend.results[0].status).toBe('rejected');
    expect(resend.results[0].reason).toBe('schema_changed');

    await push(db, 'device-1', [], { ack: oldVersionEdit.device_seq });
    const afterAck = await push(db, 'device-1', [oldVersionEdit]);
    expect(afterAck.results[0].status).toBe('duplicate');
  });

  it('applies settings with row LWW', async () => {
    const db = setup();
    await push(db, 'device-1', [
      settingsOp(nextSeq(), {
        timezone: 'Asia/Seoul',
        dayStartHour: 5,
        updatedAt: SYNC_NOW + 2_000
      })
    ]);
    let row = db.db.select().from(settings).get();
    expect(row?.timezone).toBe('Asia/Seoul');
    expect(row?.dayStartHour).toBe(5);

    await push(db, 'device-1', [
      settingsOp(nextSeq(), { timezone: 'UTC', dayStartHour: 4, updatedAt: SYNC_NOW + 1_000 })
    ]);
    row = db.db.select().from(settings).get();
    expect(row?.timezone).toBe('Asia/Seoul');
    expect(row?.dayStartHour).toBe(5);
  });

  it('rejects settings below C 2절 minimums or with empty steps, and accepts boundary values', async () => {
    const db = setup();
    const invalidPayloads: Array<Record<string, unknown>> = [
      { new_per_day: -1 },
      { reviews_per_day: -1 },
      { maximum_interval: 0 },
      { maximum_interval: -1 },
      { leech_threshold: 0 },
      { leech_threshold: -1 },
      { learning_steps: '' },
      { learning_steps: '   ' },
      { learning_steps: 'bogus' },
      { relearning_steps: '' },
      { relearning_steps: '  ' },
      { relearning_steps: '10x' },
      { timezone: 'Mars/Olympus' },
      { theme: 'neon' },
      { desired_retention: 0 },
      { desired_retention: 1 },
      { leech_action: 'suspend' },
      { model: 'FSRS-6' },
      { weights: [0.1, 0.2] },
      { weights: Array.from({ length: 34 }, () => Number.NaN) },
      { weights_version: 0 }
    ];
    const invalidOps = invalidPayloads.map((patch) => {
      const op = settingsOp(nextSeq(), { timezone: 'UTC', dayStartHour: 4 });
      op.payload = { ...op.payload, ...patch };
      return op;
    });
    const invalidResponse = await push(db, 'device-1', invalidOps);
    expect(invalidResponse.results.every((result) => result.status === 'rejected')).toBe(true);
    expect(invalidResponse.results.every((result) => result.reason === 'invalid_input')).toBe(true);
    expect(db.db.select().from(settings).get()).toMatchObject({
      timezone: 'UTC',
      theme: 'system',
      desiredRetention: 0.9,
      newPerDay: 20,
      leechAction: 'tag_and_suspend',
      model: 'FSRS-7',
      weights: [],
      weightsVersion: 1
    });

    const validOp = settingsOp(nextSeq(), {
      timezone: 'UTC',
      dayStartHour: 4,
      updatedAt: SYNC_NOW + 1_000
    });
    validOp.payload = {
      ...validOp.payload,
      new_per_day: 0,
      reviews_per_day: 0,
      maximum_interval: 1,
      leech_threshold: 1,
      learning_steps: '1m',
      relearning_steps: '10m',
      theme: 'dark',
      desired_retention: 0.86,
      leech_action: 'tag_only',
      model: 'FSRS-7',
      weights: Array.from({ length: 34 }, (_, index) => (index + 1) / 100),
      weights_version: 3
    };
    const validResponse = await push(db, 'device-1', [validOp]);
    expect(validResponse.results[0].status).toBe('applied');
    const row = db.db.select().from(settings).get();
    expect(row).toMatchObject({
      timezone: 'UTC',
      theme: 'dark',
      desiredRetention: 0.86,
      newPerDay: 0,
      reviewsPerDay: 0,
      maximumInterval: 1,
      leechThreshold: 1,
      leechAction: 'tag_only',
      model: 'FSRS-7',
      weightsVersion: 3,
      learningSteps: '1m',
      relearningSteps: '10m'
    });
    expect(row?.weights).toHaveLength(34);
  });

  it('rejects changing an existing note to another notetype (D 1절)', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    await push(db, 'device-1', [noteTypeOp(nextSeq())]);
    const beforeCard = db.db.select().from(card).all()[0];

    const switched = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      notetype: 'custom-1',
      versionId: 'version-1',
      originalVersionId: 'basic@1',
      fields: { front: 'changed' },
      updatedAt: SYNC_NOW + 2_000
    });
    const response = await push(db, 'device-1', [switched]);
    expect(response.results[0].status).toBe('rejected');
    expect(response.results[0].reason).toBe('invalid_input');

    const noteRow = db.db.select().from(note).where(eq(note.id, 'note-1')).get();
    expect(noteRow).toMatchObject({
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'front', back: 'back' }
    });
    expect(cardRowOf(db, beforeCard.id).deletedAt).toBeNull();
    expect(db.db.select().from(card).where(eq(card.noteId, 'note-1')).all()).toHaveLength(1);
  });

  it('buries and unburies only siblings of the reviewed card note (C 5·8절)', async () => {
    const db = setup();
    await push(db, 'device-1', [deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' })]);
    await push(db, 'device-1', [
      noteOp(nextSeq(), {
        id: 'cloze-note',
        deckId: 'deck-1',
        fields: { text: '{{c1::a}} {{c2::b}}' },
        notetype: 'cloze'
      }),
      noteOp(nextSeq(), {
        id: 'other-note',
        deckId: 'deck-1',
        fields: { front: 'other', back: 'note' }
      })
    ]);
    const clozeCards = db.db.select().from(card).where(eq(card.noteId, 'cloze-note')).all();
    const reviewed = clozeCards.find((row) => row.cardOrd === 1)!;
    const sibling = clozeCards.find((row) => row.cardOrd === 2)!;
    const foreign = db.db.select().from(card).where(eq(card.noteId, 'other-note')).get()!;

    const reviewTime = SYNC_NOW + 60_000;
    await push(db, 'device-1', [
      reviewOp(nextSeq(), reviewed, {
        rating: Rating.Good,
        reviewTime,
        buriedCardIds: [sibling.id, foreign.id, 'missing-card']
      })
    ]);

    const expectedUntil = nextDayStart(reviewTime, 'UTC', 4);
    expect(cardRowOf(db, sibling.id).buriedUntil).toBe(expectedUntil);
    expect(cardRowOf(db, foreign.id).buriedUntil).toBeNull();
    const log = db.db
      .select()
      .from(reviewLog)
      .where(and(eq(reviewLog.cardId, reviewed.id), eq(reviewLog.kind, 'review')))
      .get()!;
    expect(log.buriedCardIds).toEqual([sibling.id]);

    // Even if a legacy/forged log row lists a foreign card, undo must not unbury it.
    db.db
      .update(reviewLog)
      .set({ buriedCardIds: [sibling.id, foreign.id] })
      .where(eq(reviewLog.id, log.id))
      .run();
    db.db.update(card).set({ buriedUntil: expectedUntil }).where(eq(card.id, foreign.id)).run();
    const undoResponse = await push(db, 'device-1', [
      undoOp(nextSeq(), reviewed.id, { reviewId: log.id, createdAt: SYNC_NOW + 120_000 })
    ]);
    expect(undoResponse.results[0].status).toBe('applied');
    expect(cardRowOf(db, sibling.id).buriedUntil).toBeNull();
    expect(cardRowOf(db, foreign.id).buriedUntil).toBe(expectedUntil);
  });

  it('stores a custom note type version atomically and rejects a changed redefinition', async () => {
    const db = setup();
    await push(db, 'device-1', [deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' })]);

    const typeResponse = await push(db, 'device-1', [noteTypeOp(nextSeq())]);
    expect(typeResponse.results[0].status).toBe('applied');

    const noteResult = await push(db, 'device-1', [
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-1',
        fields: { front: 'hello' },
        notetype: 'custom-1',
        versionId: 'version-1'
      })
    ]);
    expect(noteResult.results[0].card_ids).toHaveLength(1);
    const cardRow = db.db.select().from(card).all()[0];
    expect(cardRow.templateId).toBe('t1');

    const conflict = await push(db, 'device-1', [
      noteTypeOp(nextSeq(), { fieldName: '다른 이름', updatedAt: SYNC_NOW + 2_000 })
    ]);
    expect(conflict.results[0].status).toBe('rejected');
    expect(conflict.results[0].reason).toBe('version_conflict');
  });

  it('keeps the newer current version when an older-state device renames a note type', async () => {
    const db = setup();
    await push(db, 'device-1', [noteTypeOp(nextSeq(), { versionId: 'version-1' })]);
    const v2 = await push(db, 'device-1', [
      noteTypeOp(nextSeq(), {
        versionId: 'version-2',
        parentId: 'version-1',
        fieldName: '버전 2',
        updatedAt: SYNC_NOW + 1_000
      })
    ]);
    expect(v2.results[0].status).toBe('applied');

    // Device B still knows v1 and renames later; metadata LWW applies, but the
    // pointer must stay at v2 (F 5절).
    const staleRename = noteTypeOp(nextSeq(), {
      versionId: 'version-1',
      updatedAt: SYNC_NOW + 2_000
    });
    (staleRename.payload as Record<string, unknown>).name = 'B renamed';
    delete (staleRename.payload as Record<string, unknown>).current_version_id;
    const renameResponse = await push(db, 'device-2', [staleRename]);
    expect(renameResponse.results[0].status).toBe('applied');
    let row = db.db.select().from(noteType).where(eq(noteType.id, 'custom-1')).get();
    expect(row).toMatchObject({
      name: 'B renamed',
      currentVersionId: 'version-2',
      updatedAt: SYNC_NOW + 2_000
    });

    // A legacy queued metadata op that still carries the old pointer is safe too.
    const legacyRename = noteTypeOp(nextSeq(), {
      versionId: 'version-1',
      updatedAt: SYNC_NOW + 3_000
    });
    (legacyRename.payload as Record<string, unknown>).name = 'Legacy rename';
    const legacyResponse = await push(db, 'device-2', [legacyRename]);
    expect(legacyResponse.results[0].status).toBe('applied');
    row = db.db.select().from(noteType).where(eq(noteType.id, 'custom-1')).get();
    expect(row).toMatchObject({
      name: 'Legacy rename',
      currentVersionId: 'version-2',
      updatedAt: SYNC_NOW + 3_000
    });
  });

  it('applies a new note_type version and a note using it in the same push batch', async () => {
    const db = setup();
    await push(db, 'device-1', [
      deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' }),
      noteTypeOp(nextSeq(), { versionId: 'version-1' })
    ]);
    const v1Note = await push(db, 'device-1', [
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-1',
        fields: { front: 'hello' },
        notetype: 'custom-1',
        versionId: 'version-1'
      })
    ]);
    expect(v1Note.results[0].status).toBe('applied');
    expect(db.db.select().from(card).all()).toHaveLength(1);

    // Offline D11: type version upsert and note transition share one batch.
    const typeV2 = noteTypeOp(nextSeq(), {
      versionId: 'version-2',
      parentId: 'version-1',
      fieldName: '새 이름',
      updatedAt: SYNC_NOW + 1_000
    });
    const noteV2 = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'hello' },
      notetype: 'custom-1',
      versionId: 'version-2',
      originalVersionId: 'version-1',
      updatedAt: SYNC_NOW + 2_000
    });
    const response = await push(db, 'device-1', [typeV2, noteV2]);
    expect(response.results.map((result) => result.status)).toEqual(['applied', 'applied']);
    expect(db.db.select().from(note).get()?.versionId).toBe('version-2');
    const cardsAfter = db.db.select().from(card).all();
    expect(cardsAfter).toHaveLength(1);
    expect(cardsAfter[0]).toMatchObject({ templateId: 't1', cardOrd: 0 });

    // Resending the same device_seq ops is idempotent.
    const resent = await push(db, 'device-1', [typeV2, noteV2]);
    expect(resent.results.map((result) => result.status)).toEqual(['duplicate', 'duplicate']);
    expect(db.db.select().from(card).all()).toHaveLength(1);
    expect(
      db.db.select().from(noteTypeVersion).where(eq(noteTypeVersion.typeId, 'custom-1')).all()
    ).toHaveLength(2);
  });

  it('updates kept card template_id/card_ord on a reordered version and exposes it on pull', async () => {
    const db = setup();

    const definition = (templates: unknown[]) => ({
      fields: [
        { id: 'front', name: '앞면', kind: 'markdown', required: true },
        { id: 'back', name: '뒷면', kind: 'markdown', required: false }
      ],
      sort_field_id: 'front',
      templates,
      css: ''
    });
    const t1 = {
      id: 't1',
      name: 'T1',
      mode: 'blocks',
      front: [{ field_id: 'front', style: 'body' }],
      back: [{ field_id: 'back', style: 'body' }]
    };
    const t2 = {
      id: 't2',
      name: 'T2',
      mode: 'blocks',
      front: [{ field_id: 'back', style: 'body' }],
      back: [{ field_id: 'front', style: 'body' }]
    };
    const typeOp = (
      seq: number,
      versionId: string,
      templates: unknown[],
      parentId: string | null,
      updatedAt: number
    ): SyncOp => ({
      device_seq: seq,
      kind: 'upsert',
      entity: 'note_type',
      entity_id: 'custom-order',
      client_time: updatedAt,
      payload: {
        id: 'custom-order',
        name: 'Order',
        current_version_id: versionId,
        archived_at: null,
        created_at: SYNC_NOW,
        updated_at: updatedAt,
        deleted_at: null,
        device_id: 'device-1',
        version: {
          id: versionId,
          type_id: 'custom-order',
          parent_id: parentId,
          definition: definition(templates),
          created_at: updatedAt,
          device_id: 'device-1'
        }
      }
    });

    await push(db, 'device-1', [
      deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' }),
      deckOp(nextSeq(), { id: 'deck-2', name: 'Deck 2' }),
      typeOp(nextSeq(), 'version-1', [t1, t2], null, SYNC_NOW)
    ]);
    const noteV1 = await push(db, 'device-1', [
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-1',
        fields: { front: 'hello', back: 'world' },
        notetype: 'custom-order',
        versionId: 'version-1'
      })
    ]);
    expect(noteV1.results[0].status).toBe('applied');

    const beforeCards = db.db.select().from(card).where(eq(card.noteId, 'note-1')).all();
    expect(beforeCards).toHaveLength(2);
    const beforeT1 = beforeCards.find((row) => row.templateId === 't1')!;
    const beforeT2 = beforeCards.find((row) => row.templateId === 't2')!;
    expect(beforeT1.cardOrd).toBe(0);
    expect(beforeT2.cardOrd).toBe(1);

    await push(db, 'device-1', [
      reviewOp(nextSeq(), beforeT1, {
        rating: Rating.Good,
        reviewTime: SYNC_NOW + 1_000
      })
    ]);
    const reviewedT1 = cardRowOf(db, beforeT1.id);
    expect(reviewedT1.state).not.toBe(State.New);

    const typeV2 = await push(db, 'device-1', [
      typeOp(nextSeq(), 'version-2', [t2, t1], 'version-1', SYNC_NOW + 2_000)
    ]);
    expect(typeV2.results[0].status).toBe('applied');
    const noteV2 = await push(db, 'device-1', [
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-2',
        fields: { front: 'hello', back: 'world' },
        notetype: 'custom-order',
        versionId: 'version-2',
        originalVersionId: 'version-1',
        updatedAt: SYNC_NOW + 3_000
      })
    ]);
    expect(noteV2.results[0].status).toBe('applied');

    const afterCards = db.db.select().from(card).where(eq(card.noteId, 'note-1')).all();
    expect(afterCards).toHaveLength(2);
    const afterT1 = cardRowOf(db, beforeT1.id);
    const afterT2 = cardRowOf(db, beforeT2.id);
    expect(afterT1.templateId).toBe('t1');
    expect(afterT1.cardOrd).toBe(1);
    expect(afterT2.templateId).toBe('t2');
    expect(afterT2.cardOrd).toBe(0);
    expect(afterT1.deckId).toBe('deck-2');
    expect(afterT2.deckId).toBe('deck-2');
    expect(afterT1.state).toBe(reviewedT1.state);
    expect(afterT1.reps).toBe(reviewedT1.reps);
    expect(afterT1.stability).toBe(reviewedT1.stability);

    const pulled = pullSync(
      { ...ctxFor(db, 'device-2'), lastBackupAt: null },
      { protocol: SYNC_PROTOCOL, since: 0, counts: false }
    );
    const pulledCards = pulled.rows.card as Array<{
      id: string;
      template_id: string | null;
      card_ord: number;
      deck_id: string;
    }>;
    const pulledById = new Map(pulledCards.map((row) => [row.id, row]));
    expect(pulledById.get(beforeT1.id)).toMatchObject({
      template_id: 't1',
      card_ord: 1,
      deck_id: 'deck-2'
    });
    expect(pulledById.get(beforeT2.id)).toMatchObject({
      template_id: 't2',
      card_ord: 0,
      deck_id: 'deck-2'
    });
  });

  it('updates only suspended and buried_until from a card upsert', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    const before = db.db.select().from(card).all()[0];

    await push(db, 'device-1', [
      cardUpsertOp(nextSeq(), before.id, {
        suspended: true,
        buriedUntil: SYNC_NOW + 86_400_000,
        updatedAt: SYNC_NOW + 1_000,
        extra: { state: 2, due_at: 123, reps: 99 }
      })
    ]);

    const after = cardRowOf(db, before.id);
    expect(after.suspended).toBe(true);
    expect(after.buriedUntil).toBe(SYNC_NOW + 86_400_000);
    expect(after.state).toBe(before.state);
    expect(after.dueAt).toBe(before.dueAt);
    expect(after.reps).toBe(before.reps);
  });

  it('resets a card, deletes a tag and cascades a deck delete', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    const cardRow = db.db.select().from(card).all()[0];
    await push(db, 'device-1', [
      reviewOp(nextSeq(), cardRow, { rating: Rating.Good, reviewTime: SYNC_NOW + 1_000 })
    ]);
    expect(cardRowOf(db, cardRow.id).state).toBe(State.Learning);

    await push(db, 'device-1', [resetOp(nextSeq(), cardRow.id, SYNC_NOW + 2_000)]);
    const reset = cardRowOf(db, cardRow.id);
    expect(reset.state).toBe(State.New);
    expect(reset.dueAt).toBe(SYNC_NOW + 2_000);
    expect(
      db.db
        .select()
        .from(reviewLog)
        .where(and(eq(reviewLog.cardId, cardRow.id), eq(reviewLog.kind, 'reset')))
        .all()
    ).toHaveLength(1);

    const tagCreate: SyncOp = {
      device_seq: nextSeq(),
      kind: 'upsert',
      entity: 'note_tag',
      entity_id: 'note-1:tag',
      client_time: SYNC_NOW + 2_000,
      payload: {
        note_id: 'note-1',
        tag: 'tag',
        created_at: SYNC_NOW + 2_000,
        updated_at: SYNC_NOW + 2_000
      }
    };
    await push(db, 'device-1', [tagCreate]);
    await push(db, 'device-1', [deleteTagOp(nextSeq(), 'note-1', 'tag', SYNC_NOW + 3_000)]);
    expect(
      db.db
        .select()
        .from(noteTag)
        .where(and(eq(noteTag.noteId, 'note-1'), eq(noteTag.tag, 'tag')))
        .get()?.deletedAt
    ).not.toBeNull();

    await push(db, 'device-1', [
      deckOp(nextSeq(), { id: 'deck-2', name: 'Other' }),
      noteOp(nextSeq(), {
        id: 'note-2',
        deckId: 'deck-2',
        fields: { front: 'x', back: 'y' }
      })
    ]);
    const card2 = db.db.select().from(card).where(eq(card.noteId, 'note-2')).get();
    if (!card2) throw new Error('card2 missing');
    await push(db, 'device-1', [deleteDeckOp(nextSeq(), 'deck-2', SYNC_NOW + 4_000)]);
    expect(deckRowOf(db, 'deck-2').deletedAt).not.toBeNull();
    expect(db.db.select().from(note).where(eq(note.id, 'note-2')).get()?.deletedAt).not.toBeNull();
    expect(cardRowOf(db, card2.id).deletedAt).not.toBeNull();

    // A later note edit must not revive the cascaded note.
    await push(db, 'device-1', [
      noteOp(nextSeq(), {
        id: 'note-2',
        deckId: 'deck-2',
        fields: { front: 'revive', back: 'y' },
        updatedAt: SYNC_NOW + 5_000
      })
    ]);
    expect(db.db.select().from(note).where(eq(note.id, 'note-2')).get()?.deletedAt).not.toBeNull();
  });

  it('replays reviews after a reset that arrives with an earlier timestamp', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    const cardRow = db.db.select().from(card).all()[0];
    await push(db, 'device-1', [
      reviewOp(nextSeq(), cardRow, { rating: Rating.Good, reviewTime: SYNC_NOW + 60_000 })
    ]);

    await push(db, 'device-1', [resetOp(nextSeq(), cardRow.id, SYNC_NOW + 30_000)]);

    const stored = cardRowOf(db, cardRow.id);
    expect(stored.reps).toBe(1);
    expect(stored.lastReviewAt).toBe(SYNC_NOW + 60_000);
    expect(
      db.db
        .select()
        .from(reviewLog)
        .where(and(eq(reviewLog.cardId, cardRow.id), eq(reviewLog.kind, 'reset')))
        .all()
    ).toHaveLength(1);
  });

  it('flags clock skew without rejecting the op (F 5절)', async () => {
    const db = setup();
    const response = await push(db, 'device-1', [
      deckOp(nextSeq(), { id: 'deck-1', name: 'Deck', updatedAt: SYNC_NOW + 10 * 60_000 })
    ]);
    expect(response.results[0].status).toBe('applied');
    expect(response.results[0].clock_skew).toBe(true);
    expect(response.server_time).toBe(SYNC_NOW);
  });

  it('rejects a mismatched protocol and a revoked device, then accepts a new device (F 8.22, F 8.23)', async () => {
    const db = setup();
    const deck = deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' });

    // Previous wire version (protocol 2) must be rejected with 426.
    await expect(
      pushSync(ctxFor(db, 'device-1'), {
        protocol: 2,
        device_id: 'device-1',
        ack_seq: 0,
        ops: [deck]
      })
    ).rejects.toMatchObject({ code: 'upgrade_required', status: 426 });

    await expect(
      pushSync(ctxFor(db, 'device-1'), {
        protocol: 999,
        device_id: 'device-1',
        ack_seq: 0,
        ops: [deck]
      })
    ).rejects.toMatchObject({ code: 'upgrade_required', status: 426 });

    await expect(
      pushSync(ctxFor(db, 'device-1'), {
        protocol: SYNC_PROTOCOL,
        device_id: 'device-2',
        ack_seq: 0,
        ops: [deck]
      })
    ).rejects.toMatchObject({ code: 'forbidden', status: 403 });

    // Three unsent ops on a device that another device revokes.
    const noteCreate = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'a', back: 'b' }
    });
    const unsent = [
      deck,
      noteCreate,
      noteOp(nextSeq(), {
        id: 'note-2',
        deckId: 'deck-1',
        fields: { front: 'c', back: 'd' }
      })
    ];

    expect(unsent).toHaveLength(3);
    db.db.update(device).set({ revokedAt: SYNC_NOW }).where(eq(device.id, 'device-1')).run();
    await expect(
      pushSync(ctxFor(db, 'device-1'), {
        protocol: SYNC_PROTOCOL,
        device_id: 'device-1',
        ack_seq: 0,
        ops: unsent
      })
    ).rejects.toMatchObject({ code: 'forbidden', status: 403 });

    insertDevice(db, { id: 'device-3' });
    const renumbered = unsent.map((op, index) => ({ ...op, device_seq: index + 1 }));
    const response = await pushSync(ctxFor(db, 'device-3'), {
      protocol: SYNC_PROTOCOL,
      device_id: 'device-3',
      ack_seq: 0,
      ops: renumbered
    });
    expect(response.results.map((result) => result.status)).toEqual([
      'applied',
      'applied',
      'applied'
    ]);

    // "버리기": no ops means no server change.
    const before = db.db.select({ value: count() }).from(reviewLog).get()?.value;
    const discarded = await push(db, 'device-3', []);
    expect(discarded.results).toEqual([]);
    expect(db.db.select({ value: count() }).from(reviewLog).get()?.value).toBe(before);
  });

  it('buries siblings from the review time, not the receive time (F 5절 5단)', async () => {
    const db = setup();
    await push(db, 'device-1', [deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' })]);
    await push(db, 'device-1', [
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-1',
        fields: { text: '{{c1::a}} {{c2::b}}' },
        notetype: 'cloze'
      })
    ]);
    const cards = db.db.select().from(card).where(eq(card.noteId, 'note-1')).all();
    expect(cards).toHaveLength(2);
    const target = cards.find((row) => row.cardOrd === 1)!;
    const sibling = cards.find((row) => row.cardOrd === 2)!;

    // Reviewed at 03:00 UTC — before the 04:00 day start — and pushed at
    // 10:00. The bury horizon must follow the review time like the device.
    const reviewTime = Date.parse('2026-05-01T03:00:00.000Z');
    const response = await push(db, 'device-1', [
      reviewOp(nextSeq(), target, {
        rating: Rating.Good,
        reviewTime,
        buriedCardIds: [sibling.id]
      })
    ]);
    expect(response.results[0].status).toBe('applied');

    const expected = nextDayStart(reviewTime, 'UTC', 4);
    expect(expected).toBeLessThan(nextDayStart(SYNC_NOW, 'UTC', 4));
    expect(cardRowOf(db, sibling.id).buriedUntil).toBe(expected);
  });

  it('rejects an undo of a review older than the last reset (C 8절)', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    const cardRow = db.db.select().from(card).all()[0];

    await push(db, 'device-1', [
      reviewOp(nextSeq(), cardRow, { rating: Rating.Good, reviewTime: SYNC_NOW + 60_000 })
    ]);
    await push(db, 'device-1', [resetOp(nextSeq(), cardRow.id, SYNC_NOW + 120_000)]);

    const reviewRow = db.db
      .select()
      .from(reviewLog)
      .where(and(eq(reviewLog.cardId, cardRow.id), eq(reviewLog.kind, 'review')))
      .get();
    if (!reviewRow) throw new Error('review log missing');

    const response = await push(db, 'device-1', [
      undoOp(nextSeq(), cardRow.id, { reviewId: reviewRow.id, createdAt: SYNC_NOW + 180_000 })
    ]);
    expect(response.results[0].status).toBe('rejected');
    expect(response.results[0].reason).toBe('already_reset');
    expect(db.db.select({ value: count() }).from(reviewUndo).get()?.value).toBe(0);
  });

  it('logs an undo and a reset on a deleted card without changing it (C 8절)', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);
    const cardRow = db.db.select().from(card).all()[0];
    await push(db, 'device-1', [
      reviewOp(nextSeq(), cardRow, { rating: Rating.Good, reviewTime: SYNC_NOW + 60_000 })
    ]);
    await push(db, 'device-1', [deleteNoteOp(nextSeq(), 'note-1', SYNC_NOW + 70_000)]);
    const before = cardRowOf(db, cardRow.id);
    expect(before.deletedAt).not.toBeNull();

    const reviewRow = db.db
      .select()
      .from(reviewLog)
      .where(and(eq(reviewLog.cardId, cardRow.id), eq(reviewLog.kind, 'review')))
      .get();
    if (!reviewRow) throw new Error('review log missing');

    const undoResponse = await push(db, 'device-1', [
      undoOp(nextSeq(), cardRow.id, { reviewId: reviewRow.id, createdAt: SYNC_NOW + 80_000 })
    ]);
    expect(undoResponse.results[0].status).toBe('applied');
    expect(db.db.select({ value: count() }).from(reviewUndo).get()?.value).toBe(1);
    const afterUndo = cardRowOf(db, cardRow.id);
    expect(afterUndo.state).toBe(before.state);
    expect(afterUndo.dueAt).toBe(before.dueAt);
    expect(afterUndo.updatedAt).toBe(before.updatedAt);

    const resetResponse = await push(db, 'device-1', [
      resetOp(nextSeq(), cardRow.id, SYNC_NOW + 90_000)
    ]);
    expect(resetResponse.results[0].status).toBe('applied');
    expect(
      db.db
        .select({ value: count() })
        .from(reviewLog)
        .where(and(eq(reviewLog.cardId, cardRow.id), eq(reviewLog.kind, 'reset')))
        .get()?.value
    ).toBe(1);
    const afterReset = cardRowOf(db, cardRow.id);
    expect(afterReset.state).toBe(afterUndo.state);
    expect(afterReset.dueAt).toBe(afterUndo.dueAt);
    expect(afterReset.updatedAt).toBe(afterUndo.updatedAt);
  });

  it('accepts a same-content version whose keys are ordered differently', async () => {
    const db = setup();
    await push(db, 'device-1', [deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' })]);
    const first = await push(db, 'device-1', [noteTypeOp(nextSeq())]);
    expect(first.results[0].status).toBe('applied');

    // Same definition content, different key order: not a version conflict.
    const reordered = noteTypeOp(nextSeq(), { updatedAt: SYNC_NOW + 1_000 });
    const version = reordered.payload.version as Record<string, unknown>;
    const definition = version.definition as Record<string, unknown>;
    version.definition = {
      css: definition.css,
      templates: definition.templates,
      sort_field_id: definition.sort_field_id,
      fields: definition.fields
    };

    const second = await push(db, 'device-1', [reordered]);
    expect(second.results[0].status).toBe('applied');
    expect(second.results[0].reason).toBeUndefined();
  });

  it('rejects built-in note type changes coming through sync', async () => {
    const db = setup();
    const basic = BUILTIN_NOTE_TYPES.find((type) => type.id === 'basic')!;
    const typeOp = (overrides: { name?: string; versionId?: string } = {}): SyncOp => ({
      device_seq: nextSeq(),
      kind: 'upsert',
      entity: 'note_type',
      entity_id: 'basic',
      client_time: SYNC_NOW,
      payload: {
        id: 'basic',
        name: overrides.name ?? basic.name,
        current_version_id: overrides.versionId ?? basic.versionId,
        archived_at: null,
        created_at: SYNC_NOW,
        updated_at: SYNC_NOW,
        deleted_at: null,
        device_id: 'device-1',
        version: {
          id: basic.versionId,
          type_id: 'basic',
          parent_id: null,
          definition: basic.definition,
          created_at: SYNC_NOW,
          device_id: 'device-1'
        }
      }
    });

    // An identical re-push of the built-in definition is accepted.
    const identical = await push(db, 'device-1', [typeOp()]);
    expect(identical.results[0].status).toBe('applied');

    const renamed = await push(db, 'device-1', [typeOp({ name: '변조된 기본' })]);
    expect(renamed.results[0].status).toBe('rejected');
    expect(renamed.results[0].reason).toBe('builtin_read_only');

    const redefined = noteTypeOp(nextSeq(), { id: 'basic', versionId: 'basic@1' });
    (redefined.payload as Record<string, unknown>).name = basic.name;
    (redefined.payload as Record<string, unknown>).current_version_id = 'basic@1';
    const version = (redefined.payload as Record<string, unknown>).version as Record<
      string,
      unknown
    >;
    version.id = 'basic@1';
    version.type_id = 'basic';
    const conflict = await push(db, 'device-1', [redefined]);
    expect(conflict.results[0].status).toBe('rejected');
    expect(conflict.results[0].reason).toBe('builtin_read_only');
  });

  it('rejects invalid note status/source and empty normalized tags (B 3절, L3)', async () => {
    const db = setup();
    const { deck, note: noteCreate } = baseOps(db);
    await push(db, 'device-1', [deck, noteCreate]);

    const invalidStatus = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'changed', back: 'back' },
      status: 'deleted',
      updatedAt: SYNC_NOW + 1_000
    });
    const invalidSource = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'changed', back: 'back' },
      updatedAt: SYNC_NOW + 2_000
    });
    invalidSource.payload = { ...invalidSource.payload, source: 'web' };

    const invalidTagUpsert: SyncOp = {
      device_seq: nextSeq(),
      kind: 'upsert',
      entity: 'note_tag',
      entity_id: 'note-1:blank',
      client_time: SYNC_NOW + 3_000,
      payload: {
        note_id: 'note-1',
        tag: '   ',
        created_at: SYNC_NOW,
        updated_at: SYNC_NOW + 3_000
      }
    };
    const invalidTagDelete: SyncOp = {
      device_seq: nextSeq(),
      kind: 'delete',
      entity: 'note_tag',
      entity_id: 'note-1:blank',
      client_time: SYNC_NOW + 4_000,
      payload: {
        note_id: 'note-1',
        tag: '   ',
        updated_at: SYNC_NOW + 4_000
      }
    };

    const response = await push(db, 'device-1', [
      invalidStatus,
      invalidSource,
      invalidTagUpsert,
      invalidTagDelete
    ]);
    expect(response.results.map((result) => result.status)).toEqual([
      'rejected',
      'rejected',
      'rejected',
      'rejected'
    ]);
    expect(response.results.map((result) => result.reason)).toEqual([
      'invalid_input',
      'invalid_input',
      'invalid_input',
      'invalid_input'
    ]);

    const stored = db.db.select().from(note).where(eq(note.id, 'note-1')).get();
    expect(stored).toMatchObject({
      status: 'active',
      source: 'ui',
      fields: { front: 'front', back: 'back' }
    });
    expect(db.db.select().from(noteTag).all()).toHaveLength(0);
  });

  it('recalculates note sort_text and checksum on the server (I 5절)', async () => {
    const db = setup();
    await push(db, 'device-1', [deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' })]);
    const op = noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'front', back: 'back' }
    });
    op.payload.sort_text = 'BOGUS';
    op.payload.checksum = 999_999;
    await push(db, 'device-1', [op]);

    const versionRow = db.db
      .select()
      .from(noteTypeVersion)
      .where(eq(noteTypeVersion.id, 'basic@1'))
      .get();
    if (!versionRow) throw new Error('basic@1 missing');

    const expectedSort = extractSortText(
      { id: 'note-1', notetype: 'basic', fields: { front: 'front', back: 'back' } },
      { id: versionRow.id, typeId: versionRow.typeId, definition: versionRow.definition }
    );
    const noteRow = db.db.select().from(note).where(eq(note.id, 'note-1')).get();
    expect(noteRow?.sortText).toBe(expectedSort);
    expect(noteRow?.checksum).toBe(await checksum(expectedSort));
  });

  it('audits deleting a pending_delete note through sync but not an active note', async () => {
    const db = setup();
    await push(db, 'device-1', [
      deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' }),
      noteOp(nextSeq(), {
        id: 'note-pending',
        deckId: 'deck-1',
        fields: { front: 'pending', back: 'back' },
        status: 'pending_delete'
      }),
      noteOp(nextSeq(), {
        id: 'note-active',
        deckId: 'deck-1',
        fields: { front: 'active', back: 'back' }
      })
    ]);

    await push(db, 'device-1', [
      deleteNoteOp(nextSeq(), 'note-pending', SYNC_NOW + 1_000),
      deleteNoteOp(nextSeq(), 'note-active', SYNC_NOW + 1_000)
    ]);

    expect(db.db.select().from(note).where(eq(note.id, 'note-pending')).get()?.deletedAt).toBe(
      SYNC_NOW + 1_000
    );
    const audits = db.db.select().from(auditLog).all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor: 'ui',
      action: 'note_delete_confirmed',
      targetIds: ['note-pending'],
      summary: 'pending_delete confirmed'
    });
  });

  it('stores a note tombstone that arrives before the note is ever created (삭제 우선)', async () => {
    const db = setup();
    await push(db, 'device-1', [deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' })]);
    const tombstone = noteOp(nextSeq(), {
      id: 'note-never-seen',
      deckId: 'deck-1',
      fields: { front: 'front', back: 'back' },
      updatedAt: SYNC_NOW + 1_000
    });
    tombstone.payload = { ...tombstone.payload, deleted_at: SYNC_NOW + 1_000 };

    const response = await push(db, 'device-1', [tombstone]);
    expect(response.results[0].status).toBe('applied');
    const row = db.db.select().from(note).where(eq(note.id, 'note-never-seen')).get();
    expect(row?.deletedAt).toBe(SYNC_NOW + 1_000);
    expect(db.db.select().from(card).where(eq(card.noteId, 'note-never-seen')).all()).toHaveLength(
      0
    );
    expect(
      db.sqlite.prepare('SELECT note_id FROM note_fts WHERE note_id = ?').get('note-never-seen')
    ).toBeUndefined();
  });

  it('updates an existing deck in place and resolves repeated name conflicts to (3)', async () => {
    const db = setup();
    const first = await push(db, 'device-1', [
      deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' }),
      deckOp(nextSeq(), { id: 'deck-2', name: 'Deck' }),
      deckOp(nextSeq(), { id: 'deck-3', name: 'Deck' })
    ]);
    expect(first.results.map((result) => result.status)).toEqual([
      'applied',
      'conflict_resolved',
      'conflict_resolved'
    ]);
    expect(first.results[1]?.renamed_to).toBe('Deck (2)');
    expect(first.results[2]?.renamed_to).toBe('Deck (3)');
    expect(deckRowOf(db, 'deck-2').name).toBe('Deck (2)');
    expect(deckRowOf(db, 'deck-3').name).toBe('Deck (3)');

    const updated = await push(db, 'device-1', [
      deckOp(nextSeq(), {
        id: 'deck-2',
        name: 'Deck Renamed',
        updatedAt: SYNC_NOW + 1_000
      })
    ]);
    expect(updated.results[0].status).toBe('applied');
    const row = deckRowOf(db, 'deck-2');
    expect(row.name).toBe('Deck Renamed');
    expect(row.createdAt).toBe(SYNC_NOW);
    expect(row.updatedAt).toBe(SYNC_NOW + 1_000);
    expect(
      db.db
        .select()
        .from(auditLog)
        .all()
        .filter((entry) => entry.action === 'deck_name_conflict')
    ).toHaveLength(2);
  });

  it('rejects note and card upserts whose target rows are missing', async () => {
    const db = setup();
    const response = await push(db, 'device-1', [
      noteOp(nextSeq(), {
        id: 'note-missing-version',
        deckId: 'deck-1',
        fields: { front: 'a', back: 'b' },
        versionId: 'basic@999'
      }),
      noteOp(nextSeq(), {
        id: 'note-missing-deck',
        deckId: 'missing-deck',
        fields: { front: 'a', back: 'b' }
      }),
      cardUpsertOp(nextSeq(), 'missing-card', {
        suspended: true,
        updatedAt: SYNC_NOW + 1_000
      })
    ]);
    expect(response.results.map((result) => result.status)).toEqual([
      'rejected',
      'rejected',
      'rejected'
    ]);
    expect(response.results.map((result) => result.reason)).toEqual([
      'schema_missing',
      'deck_missing',
      'card_missing'
    ]);
    expect(db.db.select().from(note).all()).toHaveLength(0);
    expect(db.db.select().from(card).all()).toHaveLength(0);
  });
});
