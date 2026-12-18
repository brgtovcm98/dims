import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createDimsDB, type DimsDB } from '../../client/db/dexie.js';
import type { NoteRow } from '../../client/db/tables.js';
import { countReviewPendingNotes, isReviewPendingNote } from './review-count.js';

const NOW = Date.UTC(2026, 11, 18);

function note(overrides: Partial<NoteRow> & { id: string }): NoteRow {
  return {
    deck_id: 'deck-1',
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: 'front', back: 'back' },
    sort_text: 'front',
    checksum: 1,
    status: 'active',
    source: 'mcp',
    source_ref: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: 'device-1',
    server_seq: 1,
    ...overrides
  };
}

let db: DimsDB | null = null;

afterEach(async () => {
  if (!db) return;
  const name = db.name;
  db.close();
  await createDimsDB(name).delete();
  db = null;
});

describe('AI review pending note count (H 2절, J 2·8절)', () => {
  it('counts alive draft and pending_delete notes with one indexed query', async () => {
    db = createDimsDB(`review-count-${Math.random().toString(36).slice(2)}`);
    await db.note.bulkPut([
      note({ id: 'active-1', status: 'active' }),
      note({ id: 'active-2', status: 'active' }),
      note({ id: 'draft-1', status: 'draft' }),
      note({ id: 'draft-2', status: 'draft' }),
      note({ id: 'pending-1', status: 'pending_delete' }),
      note({ id: 'deleted-draft', status: 'draft', deleted_at: NOW }),
      note({ id: 'deleted-pending', status: 'pending_delete', deleted_at: NOW }),
      note({ id: 'deleted-active', status: 'active', deleted_at: NOW })
    ]);

    expect(await countReviewPendingNotes(db)).toBe(3);
    expect(isReviewPendingNote(note({ id: 'active-3', status: 'active' }))).toBe(false);
    expect(isReviewPendingNote(note({ id: 'draft-3', status: 'draft' }))).toBe(true);
    expect(isReviewPendingNote(note({ id: 'pending-2', status: 'pending_delete' }))).toBe(true);
    expect(
      isReviewPendingNote(note({ id: 'draft-deleted', status: 'draft', deleted_at: NOW }))
    ).toBe(false);
  });
});
