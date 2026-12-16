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
import type { SyncEntity } from '../db/tables.js';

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

  it('produces the same final local copy as row-by-row application', async () => {
    const reference = await createTestDb();
    try {
      await seedBuiltinData(reference, NOW);
      const version = (await db.note_type_version.get('basic@1'))!;
      const settings = (await db.settings.get('singleton'))!;
      const customVersion = {
        ...version,
        id: 'custom@1',
        type_id: 'custom',
        parent_id: null,
        server_seq: 5
      };
      const customType = {
        id: 'custom',
        name: 'Custom',
        current_version_id: 'custom@1',
        archived_at: null,
        created_at: NOW,
        updated_at: NOW,
        deleted_at: null,
        device_id: 'device-a',
        server_seq: 4
      };
      const newDeck = {
        id: 'deck-new',
        group_name: null,
        name: 'New Deck',
        description: '',
        created_at: NOW,
        updated_at: NOW,
        deleted_at: null,
        device_id: 'device-a',
        server_seq: 3
      };
      const noteBase = {
        id: 'custom-note',
        deck_id: 'deck-new',
        notetype: 'custom',
        version_id: 'custom@1',
        fields: { front: 'A', back: 'B' },
        sort_text: 'first',
        checksum: 1,
        status: 'active',
        source: 'ui',
        source_ref: null,
        created_at: NOW,
        updated_at: NOW,
        deleted_at: null,
        device_id: 'device-a',
        server_seq: 10
      };
      const duplicateNote = {
        ...noteBase,
        sort_text: 'second',
        updated_at: NOW + 1,
        server_seq: 11
      };
      const deferredNote = {
        ...noteBase,
        id: 'deferred-note',
        version_id: 'missing@1',
        sort_text: 'deferred',
        server_seq: 12
      };
      const cardBase = {
        id: 'card-custom-1',
        note_id: 'custom-note',
        template_id: 't1',
        card_ord: 0,
        deck_id: 'deck-new',
        state: 0,
        due_at: NOW,
        stability: null,
        stability_fast: null,
        difficulty: null,
        step: 0,
        reps: 0,
        lapses: 0,
        last_review_at: null,
        suspended: 0,
        buried_until: null,
        model_version: 'FSRS-7',
        created_at: NOW,
        updated_at: NOW,
        deleted_at: null,
        device_id: 'device-a',
        server_seq: 13
      };
      const secondCard = {
        ...cardBase,
        id: 'card-custom-2',
        card_ord: 1,
        suspended: true,
        server_seq: 14
      };
      const tagBase = {
        note_id: 'custom-note',
        created_at: NOW,
        updated_at: NOW,
        deleted_at: null,
        device_id: 'device-a'
      };
      const reviewLog = {
        id: 'log-custom-1',
        card_id: 'custom-note',
        kind: 'review',
        rating: 3,
        review_time: NOW,
        state_before: 0,
        due_before: NOW,
        last_review_before: null,
        stability_before: null,
        stability_fast_before: null,
        difficulty_before: null,
        step_before: 0,
        reps_before: 0,
        lapses_before: 0,
        duration_ms: 500,
        device_id: 'device-a',
        device_seq: 1,
        server_seq: 17,
        server_received_at: NOW,
        model_version: 'FSRS-7',
        weights_version: 1,
        buried_card_ids: []
      };
      const reviewUndo = {
        id: 'undo-custom-1',
        review_id: 'log-custom-1',
        created_at: NOW,
        device_id: 'device-a',
        device_seq: 1,
        server_seq: 18
      };
      const media = {
        sha256: 'a'.repeat(64),
        original_filename: 'x.png',
        mime: 'image/png',
        size: 10,
        created_at: NOW,
        updated_at: NOW,
        deleted_at: null,
        device_id: 'device-a',
        server_seq: 19
      };
      const serverSettings = {
        ...settings,
        new_per_day: 7,
        mcp_notes_as_draft: false,
        enable_fuzz: false,
        bury_siblings: true,
        updated_at: NOW + 5,
        server_seq: 20
      };
      const pullPage = page({
        settings: [serverSettings],
        deck: [newDeck],
        note_type_version: [customVersion],
        note_type: [customType],
        note: [noteBase, duplicateNote, deferredNote],
        card: [cardBase, secondCard],
        note_tag: [
          { ...tagBase, tag: 'tag-a', server_seq: 15 },
          { ...tagBase, tag: 'tag-b', server_seq: 16 }
        ],
        review_log: [reviewLog],
        review_undo: [reviewUndo],
        media: [media]
      });

      const batched = await applyPullPage(db, pullPage);
      const sequential = await applyPullPageIndividually(reference, pullPage);

      const tables = [
        'settings',
        'deck',
        'note_type',
        'note_type_version',
        'note',
        'card',
        'note_tag',
        'review_log',
        'review_undo',
        'media',
        'schema_inbox',
        'outbox',
        'sync_state'
      ];
      for (const table of tables) {
        expect(await db.table(table).toArray()).toEqual(await reference.table(table).toArray());
      }
      expect((await db.card.get('card-custom-2'))?.suspended).toBe(1);
      expect((await db.note.get('custom-note'))?.sort_text).toBe('second');
      expect(await db.note.get('deferred-note')).toBeUndefined();
      expect(await db.schema_inbox.count()).toBe(1);
      expect(batched).toEqual(sequential);
    } finally {
      await reference.delete();
    }
  });

  it('rolls back earlier table batches when a later table write fails', async () => {
    await addNote();
    const card = (await db.card.where('note_id').equals('note-1').first())!;
    const note = (await db.note.get('note-1'))!;
    const failingId = 'card-rollback-fail';
    const serverCard = { ...card, state: 2, server_seq: 42, updated_at: NOW + 1 };
    const serverNote = { ...note, sort_text: 'ROLLBACK', server_seq: 41 };
    const serverDeck = {
      id: 'deck-rollback',
      group_name: null,
      name: 'Rollback',
      description: '',
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: 'device-a',
      server_seq: 40
    };
    const newCard = { ...card, id: failingId, note_id: 'note-1', server_seq: 43 };
    const hook = (primaryKey: unknown): void => {
      if (primaryKey === failingId) throw new Error('batch failed');
    };
    db.card.hook('creating', hook);
    try {
      await expect(
        applyPullPage(
          db,
          page({ deck: [serverDeck], note: [serverNote], card: [serverCard, newCard] })
        )
      ).rejects.toThrow('batch failed');
    } finally {
      db.card.hook.creating.unsubscribe(hook);
    }

    expect(await db.deck.get('deck-rollback')).toBeUndefined();
    expect((await db.note.get('note-1'))?.sort_text).not.toBe('ROLLBACK');
    expect(await db.card.get(card.id)).toMatchObject({
      state: card.state,
      server_seq: card.server_seq
    });
    expect(await db.card.get(failingId)).toBeUndefined();
    expect((await getSyncState(db)).last_server_seq).toBe(0);
  });
});

async function applyPullPageIndividually(
  target: DimsDB,
  pullPage: PullPage
): Promise<{ applied: number; inboxed: number; lastServerSeq: number; tables: string[] }> {
  const pageVersionIds = new Set(
    (pullPage.rows.note_type_version ?? []).map((row) => String((row as { id?: unknown }).id))
  );
  let applied = 0;
  let inboxed = 0;
  let lastServerSeq = 0;
  const writtenTables = new Set<string>();
  const applyOrder: readonly SyncEntity[] = [
    'note_type_version',
    'note_type',
    'deck',
    'note',
    'card',
    'note_tag',
    'review_log',
    'review_undo',
    'settings',
    'media'
  ];
  const keyOf = (entity: SyncEntity, row: Record<string, unknown>): string | null => {
    if (entity === 'settings') return 'singleton';
    if (entity === 'note_tag') return `${String(row.note_id ?? '')}:${String(row.tag ?? '')}`;
    if (entity === 'media') return String(row.sha256 ?? '');
    return row.id === undefined ? null : String(row.id);
  };
  const toLocal = (entity: SyncEntity, row: Record<string, unknown>): Record<string, unknown> => {
    if (entity === 'card' && typeof row.suspended === 'boolean') {
      return { ...row, suspended: row.suspended ? 1 : 0 };
    }
    if (entity === 'settings') {
      let out = row;
      for (const key of ['mcp_notes_as_draft', 'enable_fuzz', 'bury_siblings'] as const) {
        const value = row[key];
        if (typeof value === 'boolean') {
          if (out === row) out = { ...row };
          out[key] = value ? 1 : 0;
        }
      }
      return out;
    }
    return row;
  };
  const putOne = async (entity: SyncEntity, row: Record<string, unknown>): Promise<void> => {
    await target.table(entity).put(toLocal(entity, row));
  };

  await target.transaction(
    'rw',
    [
      target.settings,
      target.deck,
      target.note_type,
      target.note_type_version,
      target.note,
      target.card,
      target.note_tag,
      target.review_log,
      target.review_undo,
      target.media,
      target.schema_inbox,
      target.schema_conflict,
      target.outbox,
      target.sync_state
    ],
    async () => {
      const changed = new Set<string>();
      for (const entity of applyOrder) {
        const rows = pullPage.rows[entity];
        if (!rows) continue;
        for (const raw of rows) {
          const row = raw as Record<string, unknown>;
          const id = keyOf(entity, row);
          if (!id) continue;
          if (entity === 'note') {
            const versionId = String(row.version_id ?? '');
            const exists =
              pageVersionIds.has(versionId) || (await target.note_type_version.get(versionId));
            if (!exists) {
              await target.schema_inbox.put({
                server_seq: Number(row.server_seq ?? 0),
                entity,
                payload: row
              });
              writtenTables.add('schema_inbox');
              inboxed += 1;
              continue;
            }
          }
          await putOne(entity, row);
          writtenTables.add(entity);
          changed.add(`${entity}:${id}`);
          applied += 1;
          lastServerSeq = Math.max(lastServerSeq, Number(row.server_seq ?? 0));
        }
      }

      for (const inbox of await target.schema_inbox.toArray()) {
        const row = inbox.payload;
        const versionId = inbox.entity === 'note' ? String(row.version_id ?? '') : '';
        const resolvable =
          inbox.entity !== 'note' || (await target.note_type_version.get(versionId)) !== undefined;
        if (!resolvable) continue;
        const id = keyOf(inbox.entity, row);
        await putOne(inbox.entity, row);
        writtenTables.add(inbox.entity);
        await target.schema_inbox.delete([inbox.server_seq, inbox.entity]);
        writtenTables.add('schema_inbox');
        if (id) changed.add(`${inbox.entity}:${id}`);
        applied += 1;
      }

      const previousState = await target.sync_state.get('singleton');
      const state = previousState ?? (await getSyncState(target));
      const nextState = {
        ...state,
        last_server_seq: Math.max(state.last_server_seq, pullPage.next_since ?? lastServerSeq),
        server_epoch: pullPage.epoch,
        last_backup_at: pullPage.last_backup_at
      };
      if (
        nextState.last_server_seq !== state.last_server_seq ||
        nextState.server_epoch !== state.server_epoch ||
        nextState.last_backup_at !== state.last_backup_at
      ) {
        await target.sync_state.put(nextState);
        writtenTables.add('sync_state');
      }
      void changed;
    }
  );
  return { applied, inboxed, lastServerSeq, tables: [...writtenTables] };
}
