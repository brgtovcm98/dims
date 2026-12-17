// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestDb, seedBuiltinData } from '../../client/__fixtures__/testing.js';
import type { DimsDB } from '../../client/db/dexie.js';
import type { NoteRow } from '../../client/db/tables.js';
import { loadNoteDeleteInfo, noteDeletePath } from './note-delete.js';

const NOW = 1_700_000_000_000;
let db: DimsDB | null = null;

afterEach(async () => {
  await db?.delete();
  db = null;
});

function noteRow(overrides: Partial<NoteRow> = {}): NoteRow {
  return {
    id: 'note-1',
    deck_id: 'deck-1',
    notetype: 'reversed',
    version_id: 'reversed@1',
    fields: { front: '見直す', back: '다시 검토하다' },
    sort_text: '見直す',
    checksum: 1,
    status: 'active',
    source: 'ui',
    source_ref: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 1,
    ...overrides
  };
}

describe('note delete confirmation source info (D04, H D04)', () => {
  it('computes card count from note fields and version definition via core/cardgen, not card rows', async () => {
    db = await createTestDb();
    await seedBuiltinData(db, NOW);
    await db.deck.put({
      id: 'deck-1',
      group_name: null,
      name: 'JLPT N2 어휘',
      description: '',
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: 'device-a',
      server_seq: 1
    });
    const note = noteRow();
    await db.note.put(note);

    // No card rows exist: the count must still come from cardgen on the source note.
    expect(await db.card.count()).toBe(0);
    const info = await loadNoteDeleteInfo(db, note);
    expect(info).toEqual({
      path: 'JLPT N2 어휘 / 見直す · 다시 검토하다',
      notes: 1,
      cards: 2
    });
  });

  it('formats grouped deck paths and omits the subtitle when there is none', async () => {
    db = await createTestDb();
    await seedBuiltinData(db, NOW);
    const note = noteRow({
      notetype: 'basic',
      version_id: 'basic@1',
      fields: { front: '앞면만', back: '' },
      sort_text: '앞면만'
    });
    expect(
      noteDeletePath(note, {
        group_name: '일본어',
        name: 'N3 단어'
      } as never)
    ).toBe('일본어 / N3 단어 / 앞면만');

    const info = await loadNoteDeleteInfo(db, note);
    expect(info.notes).toBe(1);
    expect(info.cards).toBe(1);
  });
});
