import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deck } from '../../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import type { ServiceContext } from '../context.js';
import { create, deckNameExists, resolveDeckNameConflict } from './index.js';

const NOW = 1_700_000_100_000;

let current: TestDatabase;
let ctx: ServiceContext;

beforeEach(() => {
  current = createTestDatabase(NOW - 100_000);
  ctx = { db: current.db, now: NOW, actor: 'ui', deviceId: 'device-a' };
});

afterEach(() => {
  current.cleanup();
});

describe('decks.create', () => {
  it('normalizes the group and trims the name', () => {
    const result = create(ctx, { id: 'deck-1', groupName: '  JLPT  ', name: '  Vocabulary ' });
    expect(result).toMatchObject({ groupName: 'JLPT', name: 'Vocabulary' });
    expect(current.db.select().from(deck).where(eq(deck.id, 'deck-1')).get()?.groupName).toBe(
      'JLPT'
    );
  });

  it('turns an empty group into null', () => {
    const result = create(ctx, { id: 'deck-1', groupName: '   ', name: 'Top level' });
    expect(result.groupName).toBeNull();
  });

  it('rejects duplicates in the same group case-insensitively', () => {
    create(ctx, { id: 'deck-1', groupName: 'G', name: 'Deck' });
    expect(() => create(ctx, { id: 'deck-2', groupName: 'G', name: ' deck ' })).toThrowError(
      expect.objectContaining({ code: 'conflict' })
    );

    expect(() => create(ctx, { id: 'deck-3', groupName: 'Other', name: 'Deck' })).not.toThrow();
  });

  it('rejects an empty name', () => {
    expect(() => create(ctx, { id: 'deck-1', name: '  ' })).toThrowError(
      expect.objectContaining({ code: 'invalid_input' })
    );
  });
});

describe('resolveDeckNameConflict', () => {
  it('appends (2), (3)… in the same group', () => {
    create(ctx, { id: 'deck-1', groupName: 'G', name: 'Deck' });
    expect(resolveDeckNameConflict(current.db, 'G', 'Deck')).toBe('Deck (2)');

    create(ctx, { id: 'deck-2', groupName: 'G', name: 'Deck (2)' });
    expect(resolveDeckNameConflict(current.db, 'G', 'Deck')).toBe('Deck (3)');
    expect(deckNameExists(current.db, 'G', 'Deck (2)')).toBe(true);
  });

  it('ignores the excluded deck and soft-deleted rows', () => {
    create(ctx, { id: 'deck-1', groupName: 'G', name: 'Deck' });
    expect(resolveDeckNameConflict(current.db, 'G', 'Deck', 'deck-1')).toBe('Deck');

    current.db.update(deck).set({ deletedAt: NOW }).where(eq(deck.id, 'deck-1')).run();
    expect(resolveDeckNameConflict(current.db, 'G', 'Deck')).toBe('Deck');
  });
});
