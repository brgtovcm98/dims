import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  card,
  deck,
  note,
  noteType,
  noteTypeVersion,
  reviewLog,
  reviewUndo,
  serverSyncState,
  settings
} from './schema.js';
import { BUILTIN_NOTE_TYPES } from '../../core/notetype/builtins.js';
import { BUILTIN_TYPES, seedInitialData } from './seed.js';
import { createTestDatabase, type TestDatabase } from './testing.js';

const NOW = 1_700_000_000_000;

let current: TestDatabase | undefined;

afterEach(() => {
  current?.cleanup();
  current = undefined;
});

describe('schema and initial data', () => {
  it('creates every B document table plus note_fts', () => {
    current = createTestDatabase(NOW);
    const tables = current.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => (row as { name: string }).name);

    for (const name of [
      'api_token',
      'audit_log',
      'card',
      'deck',
      'device',
      'import_job',
      'media',
      'note',
      'note_tag',
      'note_type',
      'note_type_version',
      'review_log',
      'review_undo',
      'schema_rejection',
      'server_sync_state',
      'session',
      'settings',
      'note_fts'
    ]) {
      expect(tables).toContain(name);
    }
  });

  it('creates the partial expression indexes that Drizzle cannot express', () => {
    current = createTestDatabase(NOW);
    const indexes = current.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all()
      .map((row) => (row as { name: string }).name);

    expect(indexes).toContain('deck_group_name_lower_name_unique');
    expect(indexes).toContain('card_note_template_unique');
  });

  it('seeds the singleton settings, four built-in types and server_seq', () => {
    current = createTestDatabase(NOW);
    const settingsRow = current.db.select().from(settings).get();
    expect(settingsRow?.id).toBe('singleton');
    expect(settingsRow?.model).toBe('FSRS-7');
    expect(settingsRow?.weights).toEqual([]);

    const types = current.db.select().from(noteType).all();
    expect(types.map((row) => row.id).sort()).toEqual(['basic', 'cloze', 'reversed', 'type']);
    for (const row of types) {
      expect(row.currentVersionId).toBe(`${row.id}@1`);
    }

    const versions = current.db.select().from(noteTypeVersion).all();
    expect(versions).toHaveLength(4);
    expect(versions.every((row) => row.id.endsWith('@1'))).toBe(true);

    const syncState = current.db.select().from(serverSyncState).get();
    expect(syncState?.lastSeq).toBe(9);
    expect(syncState?.epoch).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('installs the same built-in definitions as core/notetype/builtins', () => {
    const fromSeed = BUILTIN_TYPES.map(({ id, name, definition }) => ({ id, name, definition }));
    const fromCore = BUILTIN_NOTE_TYPES.map(({ id, name, definition }) => ({
      id,
      name,
      definition
    }));

    expect(fromCore).toEqual(fromSeed);
  });

  it('is idempotent when initial data already exists', () => {
    current = createTestDatabase(NOW);
    expect(seedInitialData({ db: current.db, sqlite: current.sqlite }, NOW)).toBe(false);
  });

  it('enforces case-insensitive deck names within a group, ignoring tombstones', () => {
    current = createTestDatabase(NOW);
    const insert = (id: string, name: string, deletedAt: number | null) =>
      current!.db
        .insert(deck)
        .values({
          id,
          createdAt: NOW,
          updatedAt: NOW,
          deletedAt,
          deviceId: null,
          serverSeq: 100 + id.length,
          groupName: 'Group',
          name,
          description: ''
        })
        .run();

    insert('d1', 'Alpha', null);
    expect(() => insert('d2', 'alpha', null)).toThrow();
    insert('d3', 'alpha', NOW);
  });

  it('preserves append-only review logs after a card row is permanently deleted', () => {
    current = createTestDatabase(NOW);
    const db = current.db;

    db.insert(deck)
      .values({
        id: 'deck-1',
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        deviceId: null,
        serverSeq: 100,
        groupName: null,
        name: 'Deck',
        description: ''
      })
      .run();

    db.insert(note)
      .values({
        id: 'note-1',
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        deviceId: null,
        serverSeq: 101,
        deckId: 'deck-1',
        notetype: 'basic',
        versionId: 'basic@1',
        fields: { front: 'a', back: 'b' },
        sortText: 'a',
        checksum: 1,
        status: 'active',
        source: 'ui',
        sourceRef: null
      })
      .run();

    db.insert(card)
      .values({
        id: 'card-1',
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        deviceId: null,
        serverSeq: 102,
        noteId: 'note-1',
        templateId: null,
        cardOrd: 0,
        deckId: 'deck-1'
      })
      .run();

    db.insert(reviewLog)
      .values({
        id: 'review-1',
        cardId: 'card-1',
        kind: 'review',
        rating: 3,
        reviewTime: NOW,
        stateBefore: 0,
        dueBefore: NOW,
        lastReviewBefore: null,
        stabilityBefore: null,
        stabilityFastBefore: null,
        difficultyBefore: null,
        stepBefore: 0,
        repsBefore: 0,
        lapsesBefore: 0,
        durationMs: 1_500,
        deviceId: 'device-1',
        deviceSeq: 1,
        serverSeq: 103,
        serverReceivedAt: NOW,
        modelVersion: 'FSRS-7',
        weightsVersion: 1,
        buriedCardIds: []
      })
      .run();

    db.insert(reviewUndo)
      .values({
        id: 'undo-1',
        reviewId: 'review-1',
        createdAt: NOW,
        deviceId: 'device-1',
        deviceSeq: 2,
        serverSeq: 104
      })
      .run();

    const foreignKeys = current.sqlite
      .prepare('PRAGMA foreign_key_list(review_log)')
      .all() as Array<{ from: string }>;
    expect(foreignKeys.some((key) => key.from === 'card_id')).toBe(false);

    db.delete(card).where(eq(card.id, 'card-1')).run();

    expect(db.select().from(reviewLog).all()).toHaveLength(1);
    expect(db.select().from(reviewUndo).all()).toHaveLength(1);
    expect(db.select().from(reviewLog).get()?.cardId).toBe('card-1');
  });

  it('creates a usable trigram FTS5 table', () => {
    current = createTestDatabase(NOW);
    current.sqlite
      .prepare('INSERT INTO note_fts (note_id, body) VALUES (?, ?)')
      .run('note-1', '日本語の文章です');
    const rows = current.sqlite
      .prepare("SELECT note_id FROM note_fts WHERE body LIKE '%日本語%'")
      .all();
    expect(rows).toHaveLength(1);
  });
});
