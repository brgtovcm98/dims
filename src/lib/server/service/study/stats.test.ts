import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { apiToken, auditLog, card, reviewUndo } from '../../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import type { ServiceContext } from '../context.js';
import { create as createDeck } from '../decks/index.js';
import { add } from '../notes/index.js';
import { getStats, setCardsSuspended } from './stats.js';
import {
  configureSettings,
  insertCard,
  insertDeck,
  insertNote,
  insertReviewLog,
  TEST_NOW
} from '../study/testing.js';

let current: TestDatabase;
let ctx: ServiceContext;

beforeEach(() => {
  current = createTestDatabase(TEST_NOW - 100_000);
  configureSettings(current.db, { timezone: 'UTC', dayStartHour: 4, leechThreshold: 8 });
  ctx = { db: current.db, now: TEST_NOW + 60_000, actor: 'mcp', tokenId: 'token-1' };
  current.db
    .insert(apiToken)
    .values({
      id: 'token-1',
      name: 'MCP',
      tokenHash: 'hash-token-1',
      scopes: ['read', 'write'],
      createdAt: TEST_NOW,
      expiresAt: null,
      lastUsedAt: null,
      revokedAt: null
    })
    .run();
});

afterEach(() => {
  current.cleanup();
});

describe('study.getStats (MCP get_stats)', () => {
  it('computes today summary, 30-day retention, deck/group counts and leeches', async () => {
    createDeck(ctx, { id: 'deck-1', groupName: 'Group A', name: 'One' });
    createDeck(ctx, { id: 'deck-2', groupName: 'Group A', name: 'Two' });
    await add(ctx, [
      {
        id: 'note-due',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: 'front', back: 'back' },
        tags: ['leech']
      },
      {
        id: 'note-leech',
        deckId: 'deck-2',
        notetype: 'basic',
        fields: { front: 'front2', back: 'back2' }
      }
    ]);
    const cards = current.db.select().from(card).all();
    const cardOne = cards.find((row) => row.noteId === 'note-due')!;
    const cardTwo = cards.find((row) => row.noteId === 'note-leech')!;
    current.db.update(card).set({ lapses: 8 }).where(eq(card.id, cardTwo.id)).run();

    insertReviewLog(current.db, {
      id: 'log-today-good',
      cardId: cardOne.id,
      reviewTime: TEST_NOW + 1_000,
      stateBefore: 2,
      rating: 3
    });
    insertReviewLog(current.db, {
      id: 'log-old-again',
      cardId: cardOne.id,
      reviewTime: TEST_NOW - 20 * 86_400_000,
      stateBefore: 2,
      rating: 1
    });
    insertReviewLog(current.db, {
      id: 'log-new-card',
      cardId: cardOne.id,
      reviewTime: TEST_NOW + 2_000,
      stateBefore: 0,
      rating: 4
    });

    const stats = getStats(ctx);
    expect(stats.today).toEqual({ reviewed: 2, study_ms: 2_000 });
    expect(stats.retention_30d).toBe(0.5);
    expect(stats.decks.find((deck) => deck.id === 'deck-1')?.counts.new).toBe(1);
    expect(stats.decks.find((deck) => deck.id === 'deck-2')?.counts.new).toBe(1);
    expect(stats.groups).toEqual([
      { name: 'Group A', counts: expect.objectContaining({ new: 2 }) }
    ]);
    expect(stats.leeches.map((item) => item.note_id)).toEqual(['note-due', 'note-leech']);
  });

  it('excludes future review_time logs beyond the day boundary from today and retention', async () => {
    createDeck(ctx, { id: 'deck-1', name: 'One' });
    await add(ctx, [
      {
        id: 'note-1',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: 'front', back: 'back' }
      }
    ]);
    const cardRow = current.db.select().from(card).get()!;

    // UTC day start 04:00: ctx.now is 2026-01-01 10:01 UTC, so the day ends 2026-01-02 04:00 UTC.
    insertReviewLog(current.db, {
      id: 'log-future-boundary',
      cardId: cardRow.id,
      reviewTime: Date.parse('2026-01-02T04:00:00.000Z'),
      stateBefore: 2,
      rating: 1
    });
    insertReviewLog(current.db, {
      id: 'log-future-later',
      cardId: cardRow.id,
      reviewTime: Date.parse('2026-01-03T10:00:00.000Z'),
      stateBefore: 2,
      rating: 1
    });
    insertReviewLog(current.db, {
      id: 'log-today',
      cardId: cardRow.id,
      reviewTime: ctx.now - 1_000,
      stateBefore: 2,
      rating: 3
    });

    const stats = getStats(ctx);
    expect(stats.today).toEqual({ reviewed: 1, study_ms: 1_000 });
    expect(stats.retention_30d).toBe(1);
  });

  it('excludes undone reviews from today summary and 30-day retention', () => {
    createDeck(ctx, { id: 'deck-1', name: 'One' });
    insertNote(current.db, { id: 'note-1', deckId: 'deck-1' });
    insertCard(current.db, { id: 'card-1', noteId: 'note-1', deckId: 'deck-1' });
    insertReviewLog(current.db, {
      id: 'log-kept',
      cardId: 'card-1',
      reviewTime: ctx.now - 1_000,
      stateBefore: 2,
      rating: 3
    });
    insertReviewLog(current.db, {
      id: 'log-undone',
      cardId: 'card-1',
      reviewTime: ctx.now - 500,
      stateBefore: 2,
      rating: 1
    });
    current.db
      .insert(reviewUndo)
      .values({
        id: 'undo-1',
        reviewId: 'log-undone',
        createdAt: ctx.now,
        deviceId: 'device-1',
        deviceSeq: 1,
        serverSeq: 9001
      })
      .run();

    const stats = getStats(ctx);
    expect(stats.today).toEqual({ reviewed: 1, study_ms: 1_000 });
    expect(stats.retention_30d).toBe(1);
  });
});

describe('study.setCardsSuspended (MCP suspend_cards)', () => {
  it('updates changed cards once, reports unchanged/missing and audits mcp_suspend_cards', () => {
    insertDeck(current.db, { id: 'deck-1' });
    insertNote(current.db, { id: 'note-1', deckId: 'deck-1' });
    insertCard(current.db, { id: 'card-1', noteId: 'note-1', deckId: 'deck-1' });
    insertCard(current.db, { id: 'card-2', noteId: 'note-1', deckId: 'deck-1', cardOrd: 1 });

    const first = setCardsSuspended(ctx, {
      cardIds: ['card-1', 'missing'],
      suspended: true
    });
    expect(first).toEqual({ updated: ['card-1'], unchanged: [], missing: ['missing'] });
    expect(current.db.select().from(card).where(eq(card.id, 'card-1')).get()?.suspended).toBe(true);

    const second = setCardsSuspended(ctx, { cardIds: ['card-1'], suspended: true });
    expect(second).toEqual({ updated: [], unchanged: ['card-1'], missing: [] });

    const audits = current.db.select().from(auditLog).all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor: 'mcp',
      tokenId: 'token-1',
      action: 'mcp_suspend_cards',
      targetIds: ['card-1']
    });

    const unsuspend = setCardsSuspended(
      { ...ctx, now: TEST_NOW + 2_000 },
      {
        cardIds: ['card-1'],
        suspended: false
      }
    );
    expect(unsuspend.updated).toEqual(['card-1']);
    expect(current.db.select().from(card).where(eq(card.id, 'card-1')).get()?.suspended).toBe(
      false
    );
  });

  it('deduplicates repeated card ids into one updated or unchanged result', () => {
    insertDeck(current.db, { id: 'deck-1' });
    insertNote(current.db, { id: 'note-1', deckId: 'deck-1' });
    insertCard(current.db, { id: 'card-1', noteId: 'note-1', deckId: 'deck-1' });

    const first = setCardsSuspended(ctx, {
      cardIds: ['card-1', 'card-1', 'missing', 'missing'],
      suspended: true
    });
    expect(first).toEqual({ updated: ['card-1'], unchanged: [], missing: ['missing'] });
    const audits = current.db.select().from(auditLog).all();
    expect(audits).toHaveLength(1);
    expect(audits[0]?.targetIds).toEqual(['card-1']);

    const second = setCardsSuspended(ctx, { cardIds: ['card-1', 'card-1'], suspended: true });
    expect(second).toEqual({ updated: [], unchanged: ['card-1'], missing: [] });
  });
});
