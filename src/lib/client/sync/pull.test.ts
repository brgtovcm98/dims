import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { createTestDb, createTestStore, seedBuiltinData } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import type { ClientStore } from '../write/context.js';
import { saveNoteLocally } from '../write/actions/note.js';
import { reviewCardLocally } from '../write/actions/review.js';
import { applyPullPage } from './pull.js';
import { getSyncState } from './state.js';
import { toStudyCard, toStudySettings } from '../db/mappers.js';
import type { PullPage } from './protocol.js';

const NOW = 1_700_000_000_000;

let db: DimsDB;
let store: ClientStore;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
  store = createTestStore(db, () => NOW);
});

afterEach(async () => {
  await db.delete();
});

async function addNote(id = 'note-1') {
  await saveNoteLocally(store, {
    id,
    deckId: 'deck-1',
    notetype: 'basic',
    versionId: 'basic@1',
    fields: { front: 'Front', back: 'Back' },
    now: NOW
  });
}

function page(rows: PullPage['rows'], extra: Partial<PullPage> = {}): PullPage {
  // The server always sets `next_since` to the last row's `server_seq`.
  let nextSince = 0;
  for (const tableRows of Object.values(rows)) {
    for (const row of tableRows ?? []) {
      const seq = Number((row as { server_seq?: unknown }).server_seq ?? 0);
      if (seq > nextSince) nextSince = seq;
    }
  }
  return {
    epoch: 'epoch-1',
    last_backup_at: 123,
    server_time: NOW,
    next_since: nextSince,
    has_more: false,
    rows,
    ...extra
  };
}

const definition = {
  fields: [{ id: 'f1', name: 'Front', kind: 'markdown', required: true }],
  sort_field_id: 'f1',
  templates: [
    {
      id: 't1',
      name: 'T',
      mode: 'blocks',
      front: [{ field_id: 'f1', style: 'body' }],
      back: [{ field_id: 'f1', style: 'body' }]
    }
  ],
  css: ''
};

function noteTypeVersionRow(id: string, parentId: string | null, serverSeq: number | null = 1) {
  return {
    id,
    type_id: 'custom',
    parent_id: parentId,
    definition,
    created_at: NOW,
    device_id: serverSeq === null ? null : 'device-a',
    server_seq: serverSeq ?? 0
  };
}

function customNoteTypeRow(currentVersionId: string, updatedAt = NOW) {
  return {
    id: 'custom',
    name: 'Old name',
    current_version_id: currentVersionId,
    archived_at: null,
    created_at: NOW,
    updated_at: updatedAt,
    deleted_at: null,
    device_id: 'device-a',
    server_seq: 1
  };
}

describe('applyPullPage', () => {
  it('returns the deduplicated tables it actually wrote (empty page writes nothing)', async () => {
    await addNote();
    const card = (await db.card.where('note_id').equals('note-1').first())!;
    const serverCard = { ...(await db.card.get(card.id))!, server_seq: 40, updated_at: NOW - 1 };
    const changed = await applyPullPage(db, page({ card: [serverCard] }));
    expect(changed.tables).toContain('card');
    expect(changed.tables).toContain('sync_state');
    expect(new Set(changed.tables).size).toBe(changed.tables.length);

    const noop = await applyPullPage(db, page({}));
    expect(noop.tables).toEqual([]);
  });

  it('re-applies a pending review after the pulled card row', async () => {
    await addNote();
    const before = (await db.card.where('note_id').equals('note-1').first())!;
    await reviewCardLocally(store, {
      cardId: before.id,
      rating: Rating.Good,
      durationMs: 800,
      now: NOW + 10
    });
    const afterReview = (await db.card.get(before.id))!;

    const serverCard = {
      ...before,
      server_seq: 50,
      updated_at: NOW - 1000
    };
    await applyPullPage(db, page({ card: [serverCard] }));

    const merged = (await db.card.get(before.id))!;
    expect(merged.state).toBe(afterReview.state);
    expect(merged.due_at).toBe(afterReview.due_at);
    expect(merged.server_seq).toBe(50);
  });

  it('applies the whole page or nothing', async () => {
    await addNote();
    await db.deck.put({
      id: 'deck-2',
      group_name: null,
      name: 'Second',
      description: '',
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: null,
      server_seq: 0
    });
    const serverNote = {
      ...(await db.note.get('note-1'))!,
      sort_text: 'SERVER',
      server_seq: 77
    };
    const serverDeck = {
      ...(await db.deck.get('deck-2'))!,
      name: 'Server Name',
      server_seq: 78
    };

    await expect(
      applyPullPage(db, page({ note: [serverNote], deck: [serverDeck] }), {
        beforeCommit: () => {
          throw new Error('tab closed');
        }
      })
    ).rejects.toThrow('tab closed');

    expect((await db.note.get('note-1'))?.sort_text).not.toBe('SERVER');
    expect((await db.deck.get('deck-2'))?.name).toBe('Second');
    expect((await getSyncState(db)).last_server_seq).toBe(0);
  });

  it('holds notes whose version is missing and releases them later', async () => {
    await addNote();
    const note = (await db.note.get('note-1'))!;
    const deferred = {
      ...note,
      id: 'remote-note',
      version_id: 'later@1',
      server_seq: 90
    };

    await applyPullPage(db, page({ note: [deferred] }));
    expect(await db.note.get('remote-note')).toBeUndefined();
    expect(await db.schema_inbox.count()).toBe(1);

    const version = {
      id: 'later@1',
      type_id: 'basic',
      parent_id: 'basic@1',
      definition: (await db.note_type_version.get('basic@1'))!.definition,
      created_at: NOW,
      device_id: null,
      server_seq: 91
    };
    await applyPullPage(db, page({ note_type_version: [version], note: [deferred] }));

    expect((await db.note.get('remote-note'))?.version_id).toBe('later@1');
    expect(await db.schema_inbox.count()).toBe(0);
    expect((await getSyncState(db)).last_server_seq).toBe(91);
  });

  it('re-applies pending note upserts over older server rows', async () => {
    await addNote();
    const local = (await db.note.get('note-1'))!;
    const older = { ...local, sort_text: 'OLD', updated_at: NOW - 5000, server_seq: 10 };

    await applyPullPage(db, page({ note: [older] }));

    expect((await db.note.get('note-1'))?.sort_text).toBe(local.sort_text);
    expect((await getSyncState(db)).server_epoch).toBe('epoch-1');
    expect((await getSyncState(db)).last_backup_at).toBe(123);
  });

  it('does not replay a pending op already preserved in schema_conflict', async () => {
    await addNote();
    const local = (await db.note.get('note-1'))!;
    const pending = (await db.outbox.toArray())[0]!;
    // Existing local DB from the old conflict-retention behavior.
    await db.schema_conflict.put({
      device_seq: pending.device_seq,
      note_id: 'note-1',
      version_id: 'basic@1',
      payload: pending.payload,
      reason: 'schema_changed'
    });

    const serverNote = {
      ...local,
      fields: { front: 'SERVER', back: 'Back' },
      updated_at: NOW + 100,
      server_seq: 50
    };
    await applyPullPage(db, page({ note: [serverNote] }));

    expect((await db.note.get('note-1'))?.fields.front).toBe('SERVER');
    expect(await db.schema_conflict.count()).toBe(1);
  });

  it('preserves the local current version when replaying a metadata-only note_type op', async () => {
    const version = {
      id: 'v2',
      type_id: 'custom',
      parent_id: 'v1',
      definition: {
        fields: [{ id: 'f1', name: 'Front', kind: 'markdown', required: true }],
        sort_field_id: 'f1',
        templates: [
          {
            id: 't1',
            name: 'T',
            mode: 'blocks',
            front: [{ field_id: 'f1', style: 'body' }],
            back: [{ field_id: 'f1', style: 'body' }]
          }
        ],
        css: ''
      },
      created_at: NOW,
      device_id: 'device-a',
      server_seq: 1
    };
    const type = {
      id: 'custom',
      name: 'Old name',
      current_version_id: 'v2',
      archived_at: null,
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: 'device-a',
      server_seq: 1
    };
    const v1 = { ...version, id: 'v1', parent_id: null };
    await db.note_type.put(type);
    await db.note_type_version.put(version);
    await db.note_type_version.put(v1);
    await db.outbox.put({
      device_seq: 7,
      kind: 'upsert',
      entity: 'note_type',
      entity_id: 'custom',
      payload: {
        id: 'custom',
        name: 'Renamed locally',
        archived_at: null,
        created_at: NOW,
        updated_at: NOW + 50,
        deleted_at: null,
        device_id: 'device-a',
        version
      },
      client_time: NOW + 50
    });
    // Legacy metadata op that still carried the old pointer.
    await db.outbox.put({
      device_seq: 8,
      kind: 'upsert',
      entity: 'note_type',
      entity_id: 'custom',
      payload: {
        id: 'custom',
        name: 'Legacy rename',
        current_version_id: 'v1',
        archived_at: null,
        created_at: NOW,
        updated_at: NOW + 60,
        deleted_at: null,
        device_id: 'device-a',
        version: v1
      },
      client_time: NOW + 60
    });
    await db.sync_state.put({ ...(await getSyncState(db)), next_device_seq: 9 });

    await applyPullPage(
      db,
      page({
        note_type: [
          {
            ...type,
            name: 'Legacy rename',
            updated_at: NOW + 60,
            current_version_id: 'v2',
            server_seq: 60
          }
        ]
      })
    );

    expect(await db.note_type.get('custom')).toMatchObject({
      name: 'Legacy rename',
      current_version_id: 'v2'
    });
  });

  it('does not roll back to a sibling version on legacy metadata reapply', async () => {
    const v0 = noteTypeVersionRow('v0', null);
    const v1 = noteTypeVersionRow('v1', 'v0');
    const v2 = noteTypeVersionRow('v2', 'v0');
    await db.note_type.put(customNoteTypeRow('v2'));
    await db.note_type_version.bulkPut([v0, v1, v2]);
    await db.outbox.put({
      device_seq: 7,
      kind: 'upsert',
      entity: 'note_type',
      entity_id: 'custom',
      payload: {
        id: 'custom',
        name: 'Sibling rename',
        current_version_id: 'v1',
        archived_at: null,
        created_at: NOW,
        updated_at: NOW + 50,
        deleted_at: null,
        device_id: 'device-a',
        version: v1
      },
      client_time: NOW + 50
    });
    await db.sync_state.put({ ...(await getSyncState(db)), next_device_seq: 8 });

    await applyPullPage(
      db,
      page({
        note_type: [
          {
            ...customNoteTypeRow('v2', NOW + 50),
            name: 'Sibling rename',
            server_seq: 60
          }
        ]
      })
    );

    expect(await db.note_type.get('custom')).toMatchObject({
      name: 'Sibling rename',
      current_version_id: 'v2'
    });
  });

  it('keeps the existing pointer when replaying an op for an already stored version', async () => {
    const v0 = noteTypeVersionRow('v0', null);
    const v2 = noteTypeVersionRow('v2', 'v0');
    const v3 = noteTypeVersionRow('v3', 'v0');
    await db.note_type.put(customNoteTypeRow('v3'));
    await db.note_type_version.bulkPut([v0, v2, v3]);
    await db.outbox.put({
      device_seq: 7,
      kind: 'upsert',
      entity: 'note_type',
      entity_id: 'custom',
      payload: {
        id: 'custom',
        name: 'Replayed rename',
        current_version_id: 'v2',
        archived_at: null,
        created_at: NOW,
        updated_at: NOW + 50,
        deleted_at: null,
        device_id: 'device-a',
        version: v2
      },
      client_time: NOW + 50
    });
    await db.sync_state.put({ ...(await getSyncState(db)), next_device_seq: 8 });

    await applyPullPage(
      db,
      page({
        note_type: [
          {
            ...customNoteTypeRow('v3', NOW + 50),
            name: 'Replayed rename',
            server_seq: 60
          }
        ]
      })
    );

    expect(await db.note_type.get('custom')).toMatchObject({
      name: 'Replayed rename',
      current_version_id: 'v3'
    });
  });

  it('updates the pointer when a pending op introduces a new version', async () => {
    const v0 = noteTypeVersionRow('v0', null);
    const v2 = noteTypeVersionRow('v2', 'v0');
    const v3Pending = noteTypeVersionRow('v3', 'v2', null);
    await db.note_type.put(customNoteTypeRow('v2'));
    await db.note_type_version.bulkPut([v0, v2, v3Pending]);
    await db.outbox.put({
      device_seq: 7,
      kind: 'upsert',
      entity: 'note_type',
      entity_id: 'custom',
      payload: {
        id: 'custom',
        name: 'New version',
        current_version_id: 'v3',
        archived_at: null,
        created_at: NOW,
        updated_at: NOW + 50,
        deleted_at: null,
        device_id: 'device-a',
        version: v3Pending
      },
      client_time: NOW + 50
    });
    await db.sync_state.put({ ...(await getSyncState(db)), next_device_seq: 8 });

    await applyPullPage(
      db,
      page({
        note_type: [
          {
            ...customNoteTypeRow('v2', NOW),
            name: 'Server name',
            server_seq: 60
          }
        ]
      })
    );

    expect(await db.note_type.get('custom')).toMatchObject({
      name: 'New version',
      current_version_id: 'v3'
    });
    expect((await db.note_type_version.get('v3'))?.server_seq).toBe(0);
  });

  it('applies legacy out-of-range settings rows from a pull without throwing', async () => {
    const before = (await db.settings.get('singleton'))!;
    const legacy = {
      ...before,
      new_per_day: -5,
      reviews_per_day: -1,
      maximum_interval: 0,
      leech_threshold: 0,
      learning_steps: '',
      relearning_steps: '   ',
      server_seq: 52,
      updated_at: NOW - 500
    };

    await applyPullPage(db, page({ settings: [legacy] }));

    const settings = (await db.settings.get('singleton'))!;
    expect(settings.new_per_day).toBe(-5);
    expect(settings.reviews_per_day).toBe(-1);
    expect(settings.maximum_interval).toBe(0);
    expect(settings.leech_threshold).toBe(0);
    expect(settings.learning_steps).toBe('');
  });

  it('converts server wire booleans into local 0/1 rows (F 8.15)', async () => {
    await addNote();
    const before = (await db.card.where('note_id').equals('note-1').first())!;
    const settingsBefore = (await db.settings.get('singleton'))!;

    // Server rows: drizzle `integer({ mode: 'boolean' })` columns arrive as
    // real booleans on the wire.
    const serverCard = { ...before, suspended: true, server_seq: 50, updated_at: NOW - 1000 };
    const serverSettings = {
      ...settingsBefore,
      enable_fuzz: false,
      mcp_notes_as_draft: false,
      bury_siblings: true,
      server_seq: 51,
      updated_at: NOW - 1000
    };

    await applyPullPage(db, page({ card: [serverCard], settings: [serverSettings] }));

    const card = (await db.card.get(before.id))!;
    expect(card.suspended).toBe(1);
    const settings = (await db.settings.get('singleton'))!;
    expect(settings.enable_fuzz).toBe(0);
    expect(settings.mcp_notes_as_draft).toBe(0);
    expect(settings.bury_siblings).toBe(1);
    // The mappers keep reading the local rows correctly after the pull.
    expect(toStudyCard(card).suspended).toBe(true);
    expect(toStudySettings(settings).enableFuzz).toBe(false);
    expect(toStudySettings(settings).burySiblings).toBe(true);
  });
});
