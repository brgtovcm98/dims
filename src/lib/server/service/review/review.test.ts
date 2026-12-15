import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { card, note, noteTag, auditLog } from '../../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import type { ServiceContext } from '../context.js';
import { create as createDeck } from '../decks/index.js';
import { add } from '../notes/index.js';
import { getQueue } from '../study/queue.js';
import { configureSettings } from '../study/testing.js';
import { approveDraft, cancelPendingDelete, confirmPendingDelete, rejectDraft } from './index.js';

const NOW = 1_700_000_100_000;
let current: TestDatabase;
let ctx: ServiceContext;

beforeEach(() => {
  current = createTestDatabase(NOW - 100_000);
  configureSettings(current.db);
  ctx = { db: current.db, now: NOW, actor: 'ui', deviceId: 'device-a' };
  createDeck(ctx, { id: 'deck-1', name: 'Deck' });
});

afterEach(() => {
  current.cleanup();
});

async function seedNote(id: string, status: 'draft' | 'pending_delete'): Promise<void> {
  const result = await add(ctx, [
    {
      id,
      deckId: 'deck-1',
      notetype: 'basic',
      fields: { front: `front-${id}`, back: `back-${id}` },
      status,
      source: 'mcp',
      tags: ['tag-a']
    }
  ]);
  expect(result.errors).toEqual([]);
}

function queueIds(): string[] {
  return getQueue(
    { db: current.db, now: NOW, deviceId: 'device-a', deviceSeq: 1 },
    { deckId: 'deck-1' }
  ).cardIds;
}

describe('review service — AI review transitions (E 2·3절)', () => {
  it('approves a draft to active and exposes its cards to the study queue', async () => {
    await seedNote('note-draft', 'draft');
    expect(queueIds()).toEqual([]);
    const before = current.db.select().from(note).where(eq(note.id, 'note-draft')).get()!;

    const result = approveDraft({ ...ctx, now: NOW + 10 }, 'note-draft');
    expect(result).toEqual({ id: 'note-draft', status: 'active', deleted_at: null });
    const after = current.db.select().from(note).where(eq(note.id, 'note-draft')).get()!;
    expect(after.status).toBe('active');
    expect(after.updatedAt).toBe(NOW + 10);
    expect(after.serverSeq).toBeGreaterThan(before.serverSeq);
    expect(queueIds()).toHaveLength(1);

    expect(() => approveDraft(ctx, 'note-draft')).toThrowError(
      expect.objectContaining({
        code: 'conflict',
        details: expect.objectContaining({ reason: 'not_draft' })
      })
    );
  });

  it('rejects a draft with a full soft-delete cascade and no deletion-confirm audit', async () => {
    await seedNote('note-draft', 'draft');
    const result = rejectDraft({ ...ctx, now: NOW + 5 }, 'note-draft');
    expect(result).toEqual({ id: 'note-draft', status: 'draft', deleted_at: NOW + 5 });

    const noteRow = current.db.select().from(note).where(eq(note.id, 'note-draft')).get()!;
    expect(noteRow.deletedAt).toBe(NOW + 5);
    expect(
      current.db
        .select()
        .from(card)
        .where(eq(card.noteId, 'note-draft'))
        .all()
        .every((row) => row.deletedAt === NOW + 5)
    ).toBe(true);
    expect(
      current.db
        .select()
        .from(noteTag)
        .where(eq(noteTag.noteId, 'note-draft'))
        .all()
        .every((row) => row.deletedAt === NOW + 5)
    ).toBe(true);
    const fts = current.sqlite
      .prepare('SELECT note_id FROM note_fts WHERE note_id = ?')
      .get('note-draft');
    expect(fts).toBeUndefined();
    expect(current.db.select().from(auditLog).all()).toHaveLength(0);
  });

  it('confirms pending_delete with soft delete cascade and audit, and cancels back to active', async () => {
    await seedNote('note-pending', 'pending_delete');
    expect(queueIds()).toEqual([]);

    const cancelled = cancelPendingDelete({ ...ctx, now: NOW + 1 }, 'note-pending');
    expect(cancelled).toEqual({ id: 'note-pending', status: 'active', deleted_at: null });
    expect(queueIds()).toHaveLength(1);
    expect(() => cancelPendingDelete(ctx, 'note-pending')).toThrowError(
      expect.objectContaining({
        code: 'conflict',
        details: expect.objectContaining({ reason: 'not_pending_delete' })
      })
    );

    await seedNote('note-confirm', 'pending_delete');
    const confirmed = confirmPendingDelete({ ...ctx, now: NOW + 20 }, 'note-confirm');
    expect(confirmed).toEqual({
      id: 'note-confirm',
      status: 'pending_delete',
      deleted_at: NOW + 20
    });
    const row = current.db.select().from(note).where(eq(note.id, 'note-confirm')).get()!;
    expect(row.deletedAt).toBe(NOW + 20);
    expect(
      current.db
        .select()
        .from(card)
        .where(eq(card.noteId, 'note-confirm'))
        .all()
        .every((item) => item.deletedAt === NOW + 20)
    ).toBe(true);
    const audits = current.db.select().from(auditLog).all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor: 'ui',
      action: 'note_delete_confirmed',
      targetIds: ['note-confirm'],
      summary: 'pending_delete confirmed'
    });
    expect(() => confirmPendingDelete(ctx, 'note-confirm')).toThrowError(
      expect.objectContaining({ code: 'not_found' })
    );
  });

  it('returns not_found for missing or deleted notes', async () => {
    expect(() => approveDraft(ctx, 'missing')).toThrowError(
      expect.objectContaining({ code: 'not_found' })
    );
    await seedNote('note-pending', 'pending_delete');
    expect(() => approveDraft(ctx, 'note-pending')).toThrowError(
      expect.objectContaining({
        code: 'conflict',
        details: expect.objectContaining({ reason: 'not_draft' })
      })
    );
  });
});
