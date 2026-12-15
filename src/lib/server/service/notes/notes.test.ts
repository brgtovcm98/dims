import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import { card, note, noteTag } from '../../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import type { ServiceContext } from '../context.js';
import { create as createDeck } from '../decks/index.js';
import { upsert as upsertNoteType } from '../notetypes/index.js';
import { add, inspectNoteVersion, markPendingDelete, update } from './index.js';

const NOW = 1_700_000_100_000;

const customDefinition: NoteTypeDefinition = {
  fields: [
    { id: 'word', name: '단어', kind: 'markdown', required: true },
    { id: 'reading', name: '읽는 법', kind: 'markdown', required: true },
    { id: 'meaning', name: '뜻', kind: 'markdown', required: true },
    { id: 'example', name: '예문', kind: 'markdown', required: false },
    { id: 'translation', name: '예문 해석', kind: 'markdown', required: false }
  ],
  sort_field_id: 'word',
  templates: [
    {
      id: 't1',
      name: '단어 → 뜻',
      mode: 'blocks',
      front: [{ field_id: 'word', style: 'body' }],
      back: [
        { field_id: 'meaning', style: 'body' },
        { field_id: 'reading', style: 'body' }
      ]
    },
    {
      id: 't2',
      name: '예문 → 해석',
      mode: 'blocks',
      front: [{ field_id: 'example', style: 'body' }],
      back: [{ field_id: 'translation', style: 'body' }]
    }
  ],
  css: ''
};

let current: TestDatabase;
let ctx: ServiceContext;

beforeEach(() => {
  current = createTestDatabase(NOW - 100_000);
  ctx = { db: current.db, now: NOW, actor: 'ui', deviceId: 'device-a' };
  createDeck(ctx, { id: 'deck-1', name: 'Deck one' });
  createDeck(ctx, { id: 'deck-2', name: 'Deck two' });
});

afterEach(() => {
  current.cleanup();
});

function customType(versionId = 'type-1@v1', updatedAt = NOW): void {
  upsertNoteType(ctx, {
    noteType: {
      id: 'type-1',
      name: 'Japanese',
      currentVersionId: versionId,
      createdAt: NOW,
      updatedAt
    },
    version: {
      id: versionId,
      typeId: 'type-1',
      definition: customDefinition,
      createdAt: NOW
    }
  });
}

describe('notes.add', () => {
  it('stores a basic note, its card, tags and search index', async () => {
    const result = await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: 'Hello', back: 'World' },
        tags: [' Vocab ', 'vocab', 'A::B']
      }
    ]);

    expect(result.errors).toEqual([]);
    expect(result.notes).toEqual([{ index: 0, id: 'note-1', cardIds: [expect.any(String)] }]);

    const row = current.db.select().from(note).where(eq(note.id, 'note-1')).get();
    expect(row?.versionId).toBe('basic@1');
    expect(row?.sortText).toBe('Hello');
    expect(typeof row?.checksum).toBe('number');

    const cards = current.db.select().from(card).where(eq(card.noteId, 'note-1')).all();
    expect(cards).toHaveLength(1);
    expect(cards[0].deckId).toBe('deck-1');
    expect(cards[0].state).toBe(0);

    const tags = current.db
      .select({ tag: noteTag.tag })
      .from(noteTag)
      .where(eq(noteTag.noteId, 'note-1'))
      .all()
      .map((tag) => tag.tag)
      .sort();
    expect(tags).toEqual(['a::b', 'vocab']);

    const fts = current.sqlite
      .prepare('SELECT body FROM note_fts WHERE note_id = ?')
      .get('note-1') as { body: string };
    expect(fts.body).toContain('Hello');
  });

  it('validates every input before writing anything', async () => {
    const result = await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: 'ok', back: 'ok' }
      },
      {
        id: 'note-2',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: 'bad', unknown: 'field' }
      }
    ]);

    expect(result.notes).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({
      index: 1,
      code: 'invalid_input',
      details: { reason: 'invalid_fields', unknownFields: ['unknown'] }
    });
    expect(current.db.select().from(note).all()).toHaveLength(0);
  });

  it('rejects notes that generate no cards', async () => {
    const basic = await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: '   ', back: 'back' }
      }
    ]);
    expect(basic.errors[0].details).toMatchObject({ reason: 'no_cards' });

    customType();
    const custom = await add(ctx, [
      {
        id: 'note-2',
        deckId: 'deck-1',
        notetype: 'type-1',
        versionId: 'type-1@v1',
        fields: { word: '見直す', reading: 'みなおす', meaning: ' ' }
      }
    ]);
    expect(custom.errors[0].details).toMatchObject({
      reason: 'no_cards',
      missingRequired: ['meaning']
    });
  });

  it('rejects unknown versions, unknown decks and duplicate ids', async () => {
    const unknownVersion = await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'basic',
        versionId: 'basic@9',
        fields: { front: 'a', back: 'b' }
      }
    ]);
    expect(unknownVersion.errors[0].details).toMatchObject({ reason: 'unknown_version' });

    const unknownDeck = await add(ctx, [
      {
        id: 'note-2',
        deckId: 'missing',
        notetype: 'basic',
        fields: { front: 'a', back: 'b' }
      }
    ]);
    expect(unknownDeck.errors[0].details).toMatchObject({ reason: 'unknown_deck' });

    await add(ctx, [
      {
        id: 'note-3',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: 'a', back: 'b' }
      }
    ]);
    const duplicate = await add(ctx, [
      {
        id: 'note-3',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: 'a', back: 'b' }
      }
    ]);
    expect(duplicate.errors[0]).toMatchObject({
      code: 'conflict',
      details: { reason: 'note_exists' }
    });
  });

  it('creates one card per cloze number', async () => {
    const result = await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'cloze',
        fields: { text: '{{c1::a}} {{c2::b}}' }
      }
    ]);
    expect(result.notes[0].cardIds).toHaveLength(2);
    const ords = current.db
      .select({ cardOrd: card.cardOrd })
      .from(card)
      .where(eq(card.noteId, 'note-1'))
      .all()
      .map((row) => row.cardOrd)
      .sort((left, right) => left - right);
    expect(ords).toEqual([1, 2]);
  });
});

describe('notes.update', () => {
  it('moves cards with the note deck and updates the search index', async () => {
    await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'reversed',
        fields: { front: 'front', back: 'back' }
      }
    ]);

    const result = await update(ctx, 'note-1', { deckId: 'deck-2', fields: { front: 'changed' } });
    expect(result).toMatchObject({ status: 'updated', noteId: 'note-1' });

    const cards = current.db.select().from(card).where(eq(card.noteId, 'note-1')).all();
    expect(cards).toHaveLength(2);
    expect(cards.every((row) => row.deckId === 'deck-2')).toBe(true);

    const row = current.db.select().from(note).where(eq(note.id, 'note-1')).get();
    expect(row?.sortText).toBe('changed');

    const fts = current.sqlite
      .prepare('SELECT body FROM note_fts WHERE note_id = ?')
      .get('note-1') as { body: string };
    expect(fts.body).toContain('changed');
  });

  it('soft-deletes a removed cloze card and revives the same id later', async () => {
    await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'cloze',
        fields: { text: '{{c1::a}} {{c2::b}}' }
      }
    ]);
    const before = current.db.select().from(card).where(eq(card.noteId, 'note-1')).all();
    const second = before.find((row) => row.cardOrd === 2);
    expect(second).toBeDefined();

    await update(ctx, 'note-1', { fields: { text: '{{c1::a}}' } });
    const removed = current.db.select().from(card).where(eq(card.id, second!.id)).get();
    expect(removed?.deletedAt).not.toBeNull();

    await update(ctx, 'note-1', { fields: { text: '{{c1::a}} {{c2::b}}' } });
    const revived = current.db.select().from(card).where(eq(card.id, second!.id)).get();
    expect(revived?.deletedAt).toBeNull();
  });

  it('returns schema_changed before LWW when the version differs', async () => {
    customType('type-1@v1');
    upsertNoteType(ctx, {
      noteType: {
        id: 'type-1',
        name: 'Japanese',
        currentVersionId: 'type-1@v2',
        createdAt: NOW,
        updatedAt: NOW + 1
      },
      version: {
        id: 'type-1@v2',
        typeId: 'type-1',
        definition: customDefinition,
        createdAt: NOW + 1
      }
    });
    await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'type-1',
        versionId: 'type-1@v1',
        fields: { word: '見直す', reading: 'みなおす', meaning: '다시 보다' }
      }
    ]);

    const stale = await update(ctx, 'note-1', {
      versionId: 'type-1@v2',
      fields: { word: '見直す' }
    });
    expect(stale).toEqual({
      status: 'schema_changed',
      noteId: 'note-1',
      serverVersionId: 'type-1@v1'
    });
    expect(inspectNoteVersion(ctx, 'note-1', 'type-1@v2')).toEqual({
      status: 'schema_changed',
      serverVersionId: 'type-1@v1'
    });

    const applied = await update(ctx, 'note-1', {
      versionId: 'type-1@v2',
      applyVersion: true,
      fields: { word: '見直す' }
    });
    expect(applied.status).toBe('updated');
    expect(
      current.db.select({ versionId: note.versionId }).from(note).where(eq(note.id, 'note-1')).get()
        ?.versionId
    ).toBe('type-1@v2');
  });

  it('replaces tags, soft-deleting removed ones', async () => {
    await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: 'a', back: 'b' },
        tags: ['a', 'b']
      }
    ]);

    await update(ctx, 'note-1', { tags: ['B', 'c'] });

    const rows = current.db.select().from(noteTag).where(eq(noteTag.noteId, 'note-1')).all();
    const state = Object.fromEntries(rows.map((row) => [row.tag, row.deletedAt]));
    expect(state.a).not.toBeNull();
    expect(state.b).toBeNull();
    expect(state.c).toBeNull();
  });

  it('rejects a merge that produces no cards', async () => {
    await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'type',
        fields: { front: 'q', answer: 'a' }
      }
    ]);

    await expect(update(ctx, 'note-1', { fields: { answer: '   ' } })).rejects.toMatchObject({
      code: 'invalid_input',
      details: { reason: 'no_cards' }
    });
  });
});

describe('notes.markPendingDelete', () => {
  it('marks active notes pending and reports missing ids', async () => {
    await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: 'a', back: 'b' }
      }
    ]);

    const result = markPendingDelete(ctx, ['note-1', 'missing']);
    expect(result).toEqual({ updated: ['note-1'], missing: ['missing'] });
    expect(
      current.db.select({ status: note.status }).from(note).where(eq(note.id, 'note-1')).get()
        ?.status
    ).toBe('pending_delete');
  });

  it('deduplicates repeated ids into one updated or unchanged result', async () => {
    await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: 'a', back: 'b' }
      }
    ]);

    const first = markPendingDelete(ctx, ['note-1', 'note-1', 'missing', 'missing']);
    expect(first).toEqual({ updated: ['note-1'], missing: ['missing'] });
    const second = markPendingDelete(ctx, ['note-1', 'note-1']);
    expect(second).toEqual({ updated: [], missing: [], unchanged: ['note-1'] });
  });
});
