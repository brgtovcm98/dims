import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { card } from '../../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import type { ServiceContext } from '../context.js';
import { create as createDeck } from '../decks/index.js';
import { add, update } from '../notes/index.js';
import { configureSettings } from '../study/testing.js';
import { searchNotes } from './index.js';

const NOW = 1_700_000_100_000;
let current: TestDatabase;
let ctx: ServiceContext;

beforeEach(() => {
  current = createTestDatabase(NOW - 100_000);
  configureSettings(current.db);
  ctx = { db: current.db, now: NOW, actor: 'ui', deviceId: 'device-a' };
  createDeck(ctx, { id: 'deck-1', groupName: 'Group A', name: 'Deck One' });
  createDeck(ctx, { id: 'deck-2', groupName: 'Group B', name: 'Deck Two' });
});

afterEach(() => {
  current.cleanup();
});

async function seed(id: string, input: Partial<Parameters<typeof add>[1][number]> = {}) {
  const result = await add(ctx, [
    {
      id,
      deckId: 'deck-1',
      notetype: 'basic',
      fields: { front: `front ${id}`, back: `back ${id}` },
      tags: ['tag-1'],
      ...input
    }
  ]);
  expect(result.errors).toEqual([]);
}

describe('search service (E 2절 검색, MCP search_notes)', () => {
  it('finds notes by 2-character and longer Korean queries and keeps the FTS index current', async () => {
    await seed('n1', { fields: { front: '구동사 정리', back: 'phrasal verbs' } });
    await seed('n2', { fields: { front: '다른 단어', back: 'other' } });

    expect(searchNotes(ctx, { query: '구동', limit: 20 }).notes.map((note) => note.id)).toEqual([
      'n1'
    ]);
    expect(searchNotes(ctx, { query: '구동사', limit: 20 }).notes.map((note) => note.id)).toEqual([
      'n1'
    ]);

    await update(ctx, 'n1', { fields: { front: '새 내용' } });
    expect(searchNotes(ctx, { query: '구동', limit: 20 }).notes).toEqual([]);
    expect(searchNotes(ctx, { query: '새 내용', limit: 20 }).notes.map((note) => note.id)).toEqual([
      'n1'
    ]);
  });

  it('escapes LIKE wildcards when the query contains % or _', async () => {
    await seed('n1', { fields: { front: '100% done', back: 'b' } });
    await seed('n2', { fields: { front: '100 done', back: 'b' } });

    expect(searchNotes(ctx, { query: '100%', limit: 20 }).notes.map((note) => note.id)).toEqual([
      'n1'
    ]);
    expect(searchNotes(ctx, { query: '0_d', limit: 20 }).notes).toEqual([]);
  });

  it('applies structured filters for deck, group, tag, notetype, status, card state, suspended and leech', async () => {
    await seed('n1', { deckId: 'deck-1', tags: ['vocab', 'leech'], status: 'draft' });
    await seed('n2', { deckId: 'deck-2', notetype: 'reversed', tags: ['grammar'] });

    current.db
      .update(card)
      .set({ state: 2, suspended: true, lapses: 9 })
      .where(eq(card.noteId, 'n2'))
      .run();

    expect(searchNotes(ctx, { deck_id: 'deck-2', limit: 20 }).notes.map((note) => note.id)).toEqual(
      ['n2']
    );
    expect(
      searchNotes(ctx, { group_name: 'Group A', limit: 20 }).notes.map((note) => note.id)
    ).toEqual(['n1']);
    expect(searchNotes(ctx, { tag: 'VOCAB', limit: 20 }).notes.map((note) => note.id)).toEqual([
      'n1'
    ]);
    expect(
      searchNotes(ctx, { notetype: 'reversed', limit: 20 }).notes.map((note) => note.id)
    ).toEqual(['n2']);
    expect(searchNotes(ctx, { status: 'draft', limit: 20 }).notes.map((note) => note.id)).toEqual([
      'n1'
    ]);
    expect(searchNotes(ctx, { state: 'review', limit: 20 }).notes.map((note) => note.id)).toEqual([
      'n2'
    ]);
    expect(searchNotes(ctx, { suspended: true, limit: 20 }).notes.map((note) => note.id)).toEqual([
      'n2'
    ]);
    expect(searchNotes(ctx, { suspended: false, limit: 20 }).notes.map((note) => note.id)).toEqual([
      'n1'
    ]);
    expect(searchNotes(ctx, { leech: true, limit: 20 }).notes.map((note) => note.id)).toEqual([
      'n1',
      'n2'
    ]);
    expect(searchNotes(ctx, { limit: 20 }).notes[0]).toMatchObject({
      id: 'n1',
      group_name: 'Group A',
      tags: ['leech', 'vocab'],
      status: 'draft'
    });
  });

  it('applies leech:false as the negation of the leech condition', async () => {
    await seed('leech-tag', { tags: ['leech'] });
    await seed('leech-lapses', { tags: [] });
    await seed('clean', { tags: [] });
    current.db.update(card).set({ lapses: 8 }).where(eq(card.noteId, 'leech-lapses')).run();

    expect(searchNotes(ctx, { leech: false, limit: 20 }).notes.map((note) => note.id)).toEqual([
      'clean'
    ]);
    expect(searchNotes(ctx, { leech: true, limit: 20 }).notes.map((note) => note.id)).toEqual([
      'leech-lapses',
      'leech-tag'
    ]);
  });

  it('paginates in note id order with the last id as cursor', async () => {
    await seed('n1');
    await seed('n2');
    await seed('n3');

    const first = searchNotes(ctx, { limit: 2 });
    expect(first.notes.map((note) => note.id)).toEqual(['n1', 'n2']);
    expect(first.next_cursor).toBe('n2');
    const second = searchNotes(ctx, { limit: 2, cursor: first.next_cursor! });
    expect(second.notes.map((note) => note.id)).toEqual(['n3']);
    expect(second.next_cursor).toBeNull();
  });
});
