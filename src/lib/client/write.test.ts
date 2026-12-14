import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { createTestDb, createTestStore, seedBuiltinData } from './__fixtures__/testing.js';
import type { DimsDB } from './db/dexie.js';
import { createLocalWrite } from './write/local-write.js';
import { saveNoteLocally } from './write/actions/note.js';
import { reviewCardLocally } from './write/actions/review.js';
import { undoLastReviewLocally } from './write/actions/undo.js';
import { resetCardLocally } from './write/actions/reset.js';
import { buryCardsLocally, setCardSuspendedLocally } from './write/actions/card.js';
import { deleteDeckLocally, deleteNoteLocally } from './write/actions/delete.js';
import { upsertDeckLocally } from './write/actions/entities.js';

const NOW = 1_700_000_000_000;

let db: DimsDB;
let store: ReturnType<typeof createTestStore>;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
  store = createTestStore(db, () => NOW + 1);
});

afterEach(async () => {
  await db.delete();
});

async function createBasicNote(id = 'note-1') {
  return saveNoteLocally(store, {
    id,
    deckId: 'deck-1',
    notetype: 'basic',
    versionId: 'basic@1',
    fields: { front: 'Front', back: 'Back' },
    tags: ['Tag'],
    now: NOW
  });
}

describe('localWrite', () => {
  it('keeps data and outbox in one transaction and rolls back on failure', async () => {
    const write = createLocalWrite(db, { now: () => NOW });
    await expect(
      write(['deck'], async (w) => {
        await w.put('deck', {
          id: 'rollback',
          group_name: null,
          name: 'Rollback',
          description: '',
          created_at: NOW,
          updated_at: NOW,
          deleted_at: null,
          device_id: null,
          server_seq: 0
        });
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');

    expect(await db.deck.get('rollback')).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);
  });

  it('allocates increasing device_seq numbers in the same transaction', async () => {
    const write = createLocalWrite(db, { now: () => NOW });
    await write(['deck'], async (w) => {
      await w.outbox('upsert', 'deck', 'a', { a: 1 });
      await w.outbox('upsert', 'deck', 'b', { b: 1 });
    });
    const ops = await db.outbox.orderBy('device_seq').toArray();
    expect(ops.map((op) => op.device_seq)).toEqual([1, 2]);
    expect((await db.sync_state.get('singleton'))?.next_device_seq).toBe(3);
  });
});

describe('note and study actions', () => {
  it('creates cards locally without a card outbox op', async () => {
    await createBasicNote();
    const cards = await db.card.where('note_id').equals('note-1').toArray();
    expect(cards).toHaveLength(1);
    expect(cards[0].state).toBe(0);

    const ops = await db.outbox.toArray();
    expect(ops.map((op) => `${op.kind}:${op.entity}`)).toEqual(['upsert:note_tag', 'upsert:note']);
  });

  it('records a review, log, and review outbox op together', async () => {
    await createBasicNote();
    const card = (await db.card.where('note_id').equals('note-1').first())!;
    const result = await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 1200,
      now: NOW + 10
    });

    const log = await db.review_log.get(result.logId);
    expect(log?.kind).toBe('review');
    expect(log?.rating).toBe(Rating.Good);
    expect(log?.device_seq).toBe(result.deviceSeq);
    expect((await db.outbox.get(result.deviceSeq))?.kind).toBe('review');
    expect((await db.card.get(card.id))?.state).not.toBe(0);
  });

  it('undoes the last review and restores the snapshot', async () => {
    await createBasicNote();
    const card = (await db.card.where('note_id').equals('note-1').first())!;
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 500,
      now: NOW + 10
    });

    await undoLastReviewLocally(store, { cardId: card.id, now: NOW + 20 });
    expect(await db.review_undo.count()).toBe(1);
    expect((await db.card.get(card.id))?.state).toBe(0);
    expect((await db.outbox.toArray()).some((op) => op.kind === 'undo')).toBe(true);
  });

  it('resets card memory with a reset log and op', async () => {
    await createBasicNote();
    const card = (await db.card.where('note_id').equals('note-1').first())!;
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 500,
      now: NOW + 10
    });
    await resetCardLocally(store, { cardId: card.id, now: NOW + 20 });

    const logs = await db.review_log.where('card_id').equals(card.id).toArray();
    expect(logs.map((log) => log.kind).sort()).toEqual(['reset', 'review']);
    expect((await db.card.get(card.id))?.state).toBe(0);
    expect((await db.outbox.toArray()).some((op) => op.kind === 'reset')).toBe(true);
  });

  it('soft-deletes and revives cloze cards without losing review history', async () => {
    await saveNoteLocally(store, {
      id: 'cloze-1',
      deckId: 'deck-1',
      notetype: 'cloze',
      versionId: 'cloze@1',
      fields: { text: 'A {{c1::one}} and {{c2::two}}' },
      now: NOW
    });
    const cards = await db.card.where('note_id').equals('cloze-1').toArray();
    expect(cards.map((card) => card.card_ord).sort()).toEqual([1, 2]);
    const second = cards.find((card) => card.card_ord === 2)!;

    await reviewCardLocally(store, {
      cardId: second.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 5
    });

    await saveNoteLocally(store, {
      id: 'cloze-1',
      deckId: 'deck-1',
      notetype: 'cloze',
      versionId: 'cloze@1',
      fields: { text: 'A {{c1::one}}' },
      now: NOW + 6
    });
    expect((await db.card.get(second.id))?.deleted_at).not.toBeNull();

    await saveNoteLocally(store, {
      id: 'cloze-1',
      deckId: 'deck-1',
      notetype: 'cloze',
      versionId: 'cloze@1',
      fields: { text: 'A {{c1::one}} and {{c2::two}}' },
      now: NOW + 7
    });
    const revived = (await db.card.get(second.id))!;
    expect(revived.deleted_at).toBeNull();
    expect(revived.state).not.toBe(0);
    expect(await db.review_log.where('card_id').equals(second.id).count()).toBe(1);
  });

  it('writes only the mutable card columns for suspend and bury', async () => {
    await createBasicNote('note-a');
    await createBasicNote('note-b');
    const card = (await db.card.where('note_id').equals('note-a').first())!;

    await setCardSuspendedLocally(store, { cardId: card.id, suspended: true, now: NOW + 5 });
    expect((await db.card.get(card.id))?.suspended).toBe(1);
    const suspendOp = (await db.outbox.toArray()).find((op) => op.entity === 'card');
    expect(suspendOp?.payload).toEqual({
      id: card.id,
      suspended: true,
      buried_until: null,
      updated_at: NOW + 5
    });

    const other = (await db.card.where('note_id').equals('note-b').first())!;
    await buryCardsLocally(store, { cardIds: [other.id], now: NOW + 6 });
    expect((await db.card.get(other.id))?.buried_until).not.toBeNull();
  });

  it('refuses to undo a review older than the last reset (C 8절)', async () => {
    await createBasicNote();
    const card = (await db.card.where('note_id').equals('note-1').first())!;
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 10
    });
    await resetCardLocally(store, { cardId: card.id, now: NOW + 20 });

    await expect(undoLastReviewLocally(store, { cardId: card.id, now: NOW + 30 })).rejects.toThrow(
      'already_reset'
    );
    expect(await db.review_undo.count()).toBe(0);
    expect((await db.outbox.toArray()).some((op) => op.kind === 'undo')).toBe(false);
  });

  it('logs an undo on a deleted card without changing it (C 8절)', async () => {
    await createBasicNote();
    const card = (await db.card.where('note_id').equals('note-1').first())!;
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 10
    });

    // Soft-deleted card (equivalent of the note-delete cascade).
    await db.card.put({ ...card, deleted_at: NOW + 15, updated_at: NOW + 15 });
    const before = (await db.card.get(card.id))!;

    await undoLastReviewLocally(store, { cardId: card.id, now: NOW + 20 });
    expect(await db.review_undo.count()).toBe(1);
    expect((await db.outbox.toArray()).some((op) => op.kind === 'undo')).toBe(true);

    const after = (await db.card.get(card.id))!;
    expect(after.state).toBe(before.state);
    expect(after.due_at).toBe(before.due_at);
    expect(after.updated_at).toBe(before.updated_at);
  });

  it('logs a reset on a deleted card without changing it (C 8절)', async () => {
    await createBasicNote();
    const card = (await db.card.where('note_id').equals('note-1').first())!;
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 10
    });

    // Soft-deleted card (equivalent of the note-delete cascade).
    await db.card.put({ ...card, deleted_at: NOW + 15, updated_at: NOW + 15 });
    const before = (await db.card.get(card.id))!;

    await resetCardLocally(store, { cardId: card.id, now: NOW + 20 });

    const logs = await db.review_log.where('card_id').equals(card.id).toArray();
    expect(logs.some((log) => log.kind === 'reset')).toBe(true);
    expect((await db.outbox.toArray()).some((op) => op.kind === 'reset')).toBe(true);

    const after = (await db.card.get(card.id))!;
    expect(after.state).toBe(before.state);
    expect(after.due_at).toBe(before.due_at);
    expect(after.updated_at).toBe(before.updated_at);
  });
});

describe('local delete actions (B 4절, F 3절)', () => {
  it('soft-deletes a note, its cards and tags with one delete outbox op', async () => {
    await createBasicNote();
    const note = (await db.note.get('note-1'))!;
    const cards = await db.card.where('note_id').equals('note-1').toArray();
    const tags = await db.note_tag.where('note_id').equals('note-1').toArray();
    expect(cards.length).toBeGreaterThan(0);
    expect(tags.length).toBeGreaterThan(0);

    const result = await deleteNoteLocally(store, { noteId: 'note-1', now: NOW + 20 });
    expect(result.noteIds).toEqual(['note-1']);
    expect(result.cardIds.sort()).toEqual(cards.map((row) => row.id).sort());
    expect(result.noteTags.map((row) => row.tag)).toEqual(['tag']);

    expect((await db.note.get('note-1'))?.deleted_at).toBe(NOW + 20);
    for (const card of cards) {
      expect((await db.card.get(card.id))?.deleted_at).toBe(NOW + 20);
    }
    for (const tag of tags) {
      expect((await db.note_tag.get([tag.note_id, tag.tag]))?.deleted_at).toBe(NOW + 20);
    }

    const deletes = (await db.outbox.toArray()).filter((op) => op.kind === 'delete');
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toMatchObject({
      entity: 'note',
      entity_id: note.id,
      payload: { updated_at: NOW + 20, deleted_at: NOW + 20 }
    });
  });

  it('soft-deletes a deck with its notes, cards and tags in one transaction', async () => {
    await upsertDeckLocally(store, {
      id: 'deck-2',
      groupName: null,
      name: 'Second',
      now: NOW
    });
    await createBasicNote('note-1');
    await saveNoteLocally(store, {
      id: 'note-2',
      deckId: 'deck-2',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Second front', back: 'Second back' },
      tags: ['Second-Tag'],
      now: NOW + 1
    });
    const cards2 = await db.card.where('note_id').equals('note-2').toArray();
    expect(cards2.length).toBeGreaterThan(0);

    const result = await deleteDeckLocally(store, { deckId: 'deck-2', now: NOW + 30 });
    expect(result.noteIds).toEqual(['note-2']);

    expect((await db.deck.get('deck-2'))?.deleted_at).toBe(NOW + 30);
    expect((await db.note.get('note-2'))?.deleted_at).toBe(NOW + 30);
    expect((await db.note.get('note-1'))?.deleted_at).toBeNull();
    for (const card of cards2) {
      expect((await db.card.get(card.id))?.deleted_at).toBe(NOW + 30);
    }
    expect((await db.note_tag.get(['note-2', 'second-tag']))?.deleted_at).toBe(NOW + 30);
    expect((await db.note_tag.get(['note-1', 'tag']))?.deleted_at).toBeNull();

    const deletes = (await db.outbox.toArray()).filter((op) => op.kind === 'delete');
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toMatchObject({ entity: 'deck', entity_id: 'deck-2' });
  });
});
