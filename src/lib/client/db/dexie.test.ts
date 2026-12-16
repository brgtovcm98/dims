import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { createDimsDB } from './dexie.js';

let dbName: string | undefined;

afterEach(async () => {
  if (!dbName) return;
  const db = createDimsDB(dbName);
  try {
    await db.delete();
  } finally {
    db.close();
  }
  dbName = undefined;
});

describe('DimsDB schema upgrade', () => {
  it('keeps v1 rows and adds the deleted_at indexes for active row counts', async () => {
    dbName = `dims-upgrade-${Date.now()}`;
    const v1 = new Dexie(dbName);
    v1.version(1).stores({
      settings: 'id',
      deck: 'id, group_name, server_seq',
      note_type: 'id, server_seq',
      note_type_version: 'id, type_id, server_seq',
      note: 'id, deck_id, status, [notetype+checksum], updated_at, server_seq',
      card: 'id, note_id, [deck_id+suspended+state+due_at], buried_until, server_seq',
      note_tag: '[note_id+tag], tag, note_id, server_seq',
      review_log: 'id, card_id, review_time, [card_id+review_time], server_seq',
      review_undo: 'id, review_id, server_seq',
      media: 'sha256, server_seq',
      outbox: 'device_seq, entity_id',
      media_cache: 'sha256, uploaded, last_used_at',
      schema_inbox: '[server_seq+entity], entity',
      schema_conflict: 'device_seq, note_id',
      sync_state: 'id'
    });
    await v1.open();
    await v1.table('deck').bulkPut([
      {
        id: 'deck-v1-active',
        group_name: null,
        name: 'Active',
        description: '',
        created_at: 1,
        updated_at: 1,
        deleted_at: null,
        device_id: null,
        server_seq: 1
      },
      {
        id: 'deck-v1-deleted',
        group_name: null,
        name: 'Deleted',
        description: '',
        created_at: 1,
        updated_at: 1,
        deleted_at: 2,
        device_id: null,
        server_seq: 2
      }
    ]);
    v1.close();

    const db = createDimsDB(dbName);
    try {
      await db.open();
      expect(await db.deck.count()).toBe(2);
      expect(
        await db.deck.where('deleted_at').between(0, Number.MAX_SAFE_INTEGER, true, true).count()
      ).toBe(1);
      expect((await db.deck.get('deck-v1-active'))?.name).toBe('Active');
    } finally {
      db.close();
    }
  });
});
