import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../db/testing.js';
import {
  auditLog,
  card,
  deck,
  importJob,
  media,
  note,
  noteTag,
  reviewLog,
  reviewUndo,
  serverSyncState,
  settings
} from '../db/schema.js';
import { resetOpsRuntimeForTest, getOpsRuntimeSnapshot } from './ops-state.js';
import { cleanupExpiredSessions, runPurgeJob } from './purge.js';

const NOW = Date.parse('2026-06-20T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const OLD = NOW - 30 * DAY - 5_000;
const RECENT = NOW - 30 * DAY + 5_000;

let current: TestDatabase | undefined;

afterEach(() => {
  if (current) resetOpsRuntimeForTest(current.dir);
  current?.cleanup();
  current = undefined;
});

function setup(): TestDatabase {
  current = createTestDatabase(NOW);
  return current;
}

function insertDeck(db: TestDatabase, id: string, deletedAt: number | null, seq: number) {
  db.db
    .insert(deck)
    .values({
      id,
      createdAt: NOW - 100 * DAY,
      updatedAt: NOW,
      deletedAt,
      deviceId: 'device-1',
      serverSeq: seq,
      groupName: null,
      name: id,
      description: ''
    })
    .run();
}

function insertNote(
  db: TestDatabase,
  id: string,
  deckId: string,
  status: string,
  deletedAt: number | null,
  seq: number
) {
  db.db
    .insert(note)
    .values({
      id,
      createdAt: NOW - 100 * DAY,
      updatedAt: NOW,
      deletedAt,
      deviceId: 'device-1',
      serverSeq: seq,
      deckId,
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: id, back: id },
      sortText: id,
      checksum: seq,
      status,
      source: 'ui',
      sourceRef: null
    })
    .run();
}

function insertCard(
  db: TestDatabase,
  id: string,
  noteId: string,
  deckId: string,
  deletedAt: number | null,
  seq: number
) {
  db.db
    .insert(card)
    .values({
      id,
      createdAt: NOW - 100 * DAY,
      updatedAt: NOW,
      deletedAt,
      deviceId: 'device-1',
      serverSeq: seq,
      noteId,
      templateId: null,
      cardOrd: 0,
      deckId,
      state: 0,
      dueAt: NOW,
      stability: null,
      stabilityFast: null,
      difficulty: null,
      step: 0,
      reps: 0,
      lapses: 0,
      lastReviewAt: null,
      suspended: false,
      buriedUntil: null,
      modelVersion: 'FSRS-7'
    })
    .run();
}

function insertTag(
  db: TestDatabase,
  noteId: string,
  tag: string,
  deletedAt: number | null,
  seq: number
) {
  db.db
    .insert(noteTag)
    .values({
      noteId,
      tag,
      createdAt: NOW - 100 * DAY,
      updatedAt: NOW,
      deletedAt,
      deviceId: 'device-1',
      serverSeq: seq
    })
    .run();
}

describe('tombstone purge job (B 1·4절, G 3절, I 8절)', () => {
  it('permanently deletes only old tombstone rows in cascade tables and advances purged_through_seq', () => {
    const db = setup();
    const dataDir = db.dir;

    insertDeck(db, 'deck-old', OLD, 40);
    insertDeck(db, 'deck-active', null, 10);
    insertDeck(db, 'deck-recent', RECENT, 900);
    insertNote(db, 'note-old', 'deck-old', 'active', OLD, 41);
    insertNote(db, 'note-active', 'deck-active', 'active', null, 11);
    insertNote(db, 'note-recent', 'deck-recent', 'active', RECENT, 901);
    insertCard(db, 'card-old', 'note-old', 'deck-old', OLD, 42);
    insertCard(db, 'card-active', 'note-active', 'deck-active', null, 12);
    insertCard(db, 'card-recent', 'note-recent', 'deck-recent', RECENT, 902);
    insertTag(db, 'note-old', 'old', OLD, 43);
    insertTag(db, 'note-active', 'keep', null, 13);
    insertTag(db, 'note-recent', 'recent', RECENT, 903);

    // Append-only rows referencing the purged card must survive.
    db.db
      .insert(reviewLog)
      .values({
        id: 'review-old',
        cardId: 'card-old',
        kind: 'review',
        rating: 3,
        reviewTime: NOW - 90 * DAY,
        stateBefore: 0,
        dueBefore: NOW - 90 * DAY,
        lastReviewBefore: null,
        stabilityBefore: null,
        stabilityFastBefore: null,
        difficultyBefore: null,
        stepBefore: 0,
        repsBefore: 0,
        lapsesBefore: 0,
        durationMs: 1000,
        deviceId: 'device-1',
        deviceSeq: 1,
        serverSeq: 44,
        serverReceivedAt: NOW - 90 * DAY,
        modelVersion: 'FSRS-7',
        weightsVersion: 1,
        buriedCardIds: []
      })
      .run();
    db.db
      .insert(reviewUndo)
      .values({
        id: 'undo-old',
        reviewId: 'review-old',
        createdAt: NOW - 89 * DAY,
        deviceId: 'device-1',
        deviceSeq: 2,
        serverSeq: 45
      })
      .run();
    db.db
      .insert(auditLog)
      .values({
        id: 'audit-old',
        createdAt: NOW - 89 * DAY,
        actor: 'ui',
        tokenId: null,
        action: 'device_revoke',
        targetIds: ['device-old'],
        summary: 'kept'
      })
      .run();

    db.db.run(sql`INSERT INTO note_fts (note_id, body) VALUES (${'note-old'}, ${'old body'})`);
    db.db.run(sql`INSERT INTO note_fts (note_id, body) VALUES (${'note-active'}, ${'keep body'})`);

    // Media tombstones/files are not part of the purge scope.
    db.db
      .insert(media)
      .values({
        sha256: 'a'.repeat(64),
        createdAt: NOW - 100 * DAY,
        updatedAt: NOW,
        deletedAt: OLD,
        deviceId: 'device-1',
        serverSeq: 46,
        originalFilename: 'old.png',
        mime: 'image/png',
        size: 3
      })
      .run();
    mkdirSync(join(dataDir, 'media', 'aa'), { recursive: true });
    writeFileSync(join(dataDir, 'media', 'aa', 'a'.repeat(64)), 'png');

    // Import sources older than 30 days are removed; their job rows remain.
    mkdirSync(join(dataDir, 'imports'), { recursive: true });
    db.db
      .insert(importJob)
      .values({
        id: 'job-old',
        createdAt: NOW - 31 * DAY,
        filename: 'old.csv',
        options: {},
        status: 'done',
        summary: {},
        errorRows: []
      })
      .run();
    db.db
      .insert(importJob)
      .values({
        id: 'job-new',
        createdAt: NOW - 1 * DAY,
        filename: 'new.csv',
        options: {},
        status: 'done',
        summary: {},
        errorRows: []
      })
      .run();
    writeFileSync(join(dataDir, 'imports', 'job-old.csv'), 'old');
    writeFileSync(join(dataDir, 'imports', 'job-new.csv'), 'new');

    db.db
      .update(serverSyncState)
      .set({ purgedThroughSeq: 30 })
      .where(eq(serverSyncState.id, 'singleton'))
      .run();

    const result = runPurgeJob({ db, dataDir, now: NOW });

    expect(result).toEqual({
      purged: { note_tag: 1, card: 1, note: 1, deck: 1 },
      max_purged_seq: 43,
      purged_through_seq: 43,
      deleted_import_files: 1
    });

    expect(db.db.select().from(deck).where(eq(deck.id, 'deck-old')).get()).toBeUndefined();
    expect(db.db.select().from(deck).where(eq(deck.id, 'deck-active')).get()).toBeDefined();
    expect(db.db.select().from(deck).where(eq(deck.id, 'deck-recent')).get()).toBeDefined();
    expect(db.db.select().from(note).where(eq(note.id, 'note-old')).get()).toBeUndefined();
    expect(db.db.select().from(note).where(eq(note.id, 'note-active')).get()).toBeDefined();
    expect(db.db.select().from(note).where(eq(note.id, 'note-recent')).get()).toBeDefined();
    expect(db.db.select().from(card).where(eq(card.id, 'card-old')).get()).toBeUndefined();
    expect(db.db.select().from(card).where(eq(card.id, 'card-active')).get()).toBeDefined();
    expect(db.db.select().from(card).where(eq(card.id, 'card-recent')).get()).toBeDefined();
    expect(db.db.select().from(noteTag).where(eq(noteTag.noteId, 'note-old')).all()).toHaveLength(
      0
    );
    expect(
      db.db.select().from(noteTag).where(eq(noteTag.noteId, 'note-active')).all()
    ).toHaveLength(1);

    expect(db.db.select().from(reviewLog).all()).toHaveLength(1);
    expect(db.db.select().from(reviewUndo).all()).toHaveLength(1);
    expect(db.db.select().from(auditLog).all()).toHaveLength(1);
    expect(db.db.select().from(media).all()).toHaveLength(1);
    expect(existsSync(join(dataDir, 'media', 'aa', 'a'.repeat(64)))).toBe(true);

    const fts = db.sqlite.prepare('SELECT note_id FROM note_fts').all() as Array<{
      note_id: string;
    }>;
    expect(fts.map((row) => row.note_id)).toEqual(['note-active']);

    expect(existsSync(join(dataDir, 'imports', 'job-old.csv'))).toBe(false);
    expect(existsSync(join(dataDir, 'imports', 'job-new.csv'))).toBe(true);
    expect(db.db.select().from(importJob).all()).toHaveLength(2);

    const state = db.db
      .select()
      .from(serverSyncState)
      .where(eq(serverSyncState.id, 'singleton'))
      .get();
    expect(state?.purgedThroughSeq).toBe(43);
    expect(getOpsRuntimeSnapshot(dataDir).lastPurgeAt).toBe(NOW);
    expect(getOpsRuntimeSnapshot(dataDir).lastPurgeErrorAt).toBeNull();
  });

  it('keeps purged_through_seq when nothing is old enough and cleans expired sessions separately', () => {
    const db = setup();
    db.db
      .update(serverSyncState)
      .set({ purgedThroughSeq: 77 })
      .where(eq(serverSyncState.id, 'singleton'))
      .run();
    db.db.update(settings).set({ timezone: 'UTC' }).run();

    const result = runPurgeJob({ db, dataDir: db.dir, now: NOW });
    expect(result.purged).toEqual({ note_tag: 0, card: 0, note: 0, deck: 0 });
    expect(result.purged_through_seq).toBe(77);
    expect(
      db.db.select().from(serverSyncState).where(eq(serverSyncState.id, 'singleton')).get()
        ?.purgedThroughSeq
    ).toBe(77);

    // Session cleanup is independent of tombstones; seed minimal rows manually.
    db.db.run(sql`INSERT INTO device (id, name) VALUES (${'device-1'}, ${'Phone'})`);
    db.db.run(
      sql`INSERT INTO session (id, token_hash, device_id, created_at, expires_at, last_seen_at)
          VALUES (${'expired'}, ${'hash-1'}, ${'device-1'}, ${NOW - 10}, ${NOW - 1}, ${NOW - 10})`
    );
    db.db.run(
      sql`INSERT INTO session (id, token_hash, device_id, created_at, expires_at, last_seen_at)
          VALUES (${'live'}, ${'hash-2'}, ${'device-1'}, ${NOW - 10}, ${NOW + 1000}, ${NOW - 10})`
    );
    expect(cleanupExpiredSessions(db, NOW)).toBe(1);
    const sessions = db.sqlite.prepare('SELECT id FROM session').all() as Array<{ id: string }>;
    expect(sessions.map((row) => row.id)).toEqual(['live']);
  });

  it('keeps an old note while recent card/note_tag children remain, then purges it once they age', () => {
    const db = setup();
    const dataDir = db.dir;
    insertDeck(db, 'deck-active', null, 10);
    insertNote(db, 'note-old', 'deck-active', 'deleted', OLD, 41);
    insertCard(db, 'card-recent', 'note-old', 'deck-active', RECENT, 106);
    insertTag(db, 'note-old', 'recent', RECENT, 107);
    db.db.run(sql`INSERT INTO note_fts (note_id, body) VALUES (${'note-old'}, ${'old body'})`);
    db.db
      .update(serverSyncState)
      .set({ purgedThroughSeq: 30 })
      .where(eq(serverSyncState.id, 'singleton'))
      .run();

    const first = runPurgeJob({ db, dataDir, now: NOW });
    expect(first.purged).toEqual({ note_tag: 0, card: 0, note: 0, deck: 0 });
    expect(first.max_purged_seq).toBe(0);
    expect(first.purged_through_seq).toBe(30);
    expect(db.db.select().from(note).where(eq(note.id, 'note-old')).get()).toBeDefined();
    expect(db.db.select().from(card).where(eq(card.id, 'card-recent')).get()).toBeDefined();
    expect(db.db.select().from(noteTag).where(eq(noteTag.noteId, 'note-old')).all()).toHaveLength(
      1
    );
    expect(
      db.db.select().from(serverSyncState).where(eq(serverSyncState.id, 'singleton')).get()
        ?.purgedThroughSeq
    ).toBe(30);
    expect(
      db.sqlite.prepare('SELECT note_id FROM note_fts WHERE note_id = ?').all('note-old')
    ).toHaveLength(1);

    const second = runPurgeJob({ db, dataDir, now: NOW + 10_000 });
    expect(second.purged).toEqual({ note_tag: 1, card: 1, note: 1, deck: 0 });
    expect(second.max_purged_seq).toBe(107);
    expect(second.purged_through_seq).toBe(107);
    expect(db.db.select().from(note).where(eq(note.id, 'note-old')).get()).toBeUndefined();
    expect(db.db.select().from(card).where(eq(card.id, 'card-recent')).get()).toBeUndefined();
    expect(db.db.select().from(noteTag).where(eq(noteTag.noteId, 'note-old')).all()).toHaveLength(
      0
    );
    expect(db.db.select().from(deck).where(eq(deck.id, 'deck-active')).get()).toBeDefined();
    expect(db.sqlite.prepare('SELECT note_id FROM note_fts').all()).toEqual([]);
    expect(
      db.db.select().from(serverSyncState).where(eq(serverSyncState.id, 'singleton')).get()
        ?.purgedThroughSeq
    ).toBe(107);
  });

  it('keeps an old deck while an active note references it, then purges both once the note is an old tombstone', () => {
    const db = setup();
    const dataDir = db.dir;
    insertDeck(db, 'deck-old', OLD, 40);
    insertNote(db, 'note-active', 'deck-old', 'active', null, 41);
    insertDeck(db, 'deck-other', null, 10);

    const first = runPurgeJob({ db, dataDir, now: NOW });
    expect(first.purged).toEqual({ note_tag: 0, card: 0, note: 0, deck: 0 });
    expect(first.max_purged_seq).toBe(0);
    expect(db.db.select().from(deck).where(eq(deck.id, 'deck-old')).get()).toBeDefined();
    expect(db.db.select().from(note).where(eq(note.id, 'note-active')).get()).toBeDefined();

    db.db.update(note).set({ deletedAt: OLD }).where(eq(note.id, 'note-active')).run();
    const second = runPurgeJob({ db, dataDir, now: NOW });
    expect(second.purged).toEqual({ note_tag: 0, card: 0, note: 1, deck: 1 });
    expect(second.max_purged_seq).toBe(41);
    expect(second.purged_through_seq).toBe(41);
    expect(db.db.select().from(note).where(eq(note.id, 'note-active')).get()).toBeUndefined();
    expect(db.db.select().from(deck).where(eq(deck.id, 'deck-old')).get()).toBeUndefined();
    expect(db.db.select().from(deck).where(eq(deck.id, 'deck-other')).get()).toBeDefined();
  });

  it('skips missing import source files and still records purge success', () => {
    const db = setup();
    db.db
      .insert(importJob)
      .values({
        id: 'job-missing-file',
        createdAt: NOW - 31 * DAY,
        filename: 'gone.csv',
        options: {},
        status: 'done',
        summary: {},
        errorRows: []
      })
      .run();

    const result = runPurgeJob({ db, dataDir: db.dir, now: NOW });
    expect(result.deleted_import_files).toBe(0);
    expect(getOpsRuntimeSnapshot(db.dir).lastPurgeAt).toBe(NOW);
    expect(getOpsRuntimeSnapshot(db.dir).lastPurgeErrorAt).toBeNull();
    expect(db.db.select().from(importJob).all()).toHaveLength(1);
  });

  it('keeps an old note while an active card references it, then purges both once the card is an old tombstone', () => {
    const db = setup();
    const dataDir = db.dir;
    insertDeck(db, 'deck-active', null, 10);
    insertNote(db, 'note-old', 'deck-active', 'deleted', OLD, 41);
    insertCard(db, 'card-active', 'note-old', 'deck-active', null, 42);
    db.db.run(sql`INSERT INTO note_fts (note_id, body) VALUES (${'note-old'}, ${'old body'})`);

    const first = runPurgeJob({ db, dataDir, now: NOW });
    expect(first.purged).toEqual({ note_tag: 0, card: 0, note: 0, deck: 0 });
    expect(first.max_purged_seq).toBe(0);
    expect(db.db.select().from(note).where(eq(note.id, 'note-old')).get()).toBeDefined();
    expect(db.db.select().from(card).where(eq(card.id, 'card-active')).get()).toBeDefined();
    expect(
      db.sqlite.prepare('SELECT note_id FROM note_fts WHERE note_id = ?').all('note-old')
    ).toHaveLength(1);

    db.db.update(card).set({ deletedAt: OLD }).where(eq(card.id, 'card-active')).run();
    const second = runPurgeJob({ db, dataDir, now: NOW });
    expect(second.purged).toEqual({ note_tag: 0, card: 1, note: 1, deck: 0 });
    expect(second.max_purged_seq).toBe(42);
    expect(second.purged_through_seq).toBe(42);
    expect(db.db.select().from(card).where(eq(card.id, 'card-active')).get()).toBeUndefined();
    expect(db.db.select().from(note).where(eq(note.id, 'note-old')).get()).toBeUndefined();
    expect(db.db.select().from(deck).where(eq(deck.id, 'deck-active')).get()).toBeDefined();
    expect(db.sqlite.prepare('SELECT note_id FROM note_fts').all()).toEqual([]);
  });

  it('bulk-deletes FTS rows for many purged notes and keeps active notes indexed', () => {
    const db = setup();
    const dataDir = db.dir;
    insertDeck(db, 'deck-old', OLD, 40);
    insertDeck(db, 'deck-active', null, 10);
    const insertFts = db.sqlite.prepare('INSERT INTO note_fts (note_id, body) VALUES (?, ?)');

    for (let index = 0; index < 500; index += 1) {
      const id = `note-old-${String(index).padStart(3, '0')}`;
      insertNote(db, id, 'deck-old', 'deleted', OLD, 100 + index);
      insertFts.run(id, `old body ${index}`);
    }
    for (let index = 0; index < 3; index += 1) {
      const id = `note-active-${index}`;
      insertNote(db, id, 'deck-active', 'active', null, 2000 + index);
      insertFts.run(id, `keep body ${index}`);
    }

    const result = runPurgeJob({ db, dataDir, now: NOW });

    expect(result.purged).toEqual({ note_tag: 0, card: 0, note: 500, deck: 1 });
    expect(result.max_purged_seq).toBe(599);
    expect(result.purged_through_seq).toBe(599);
    expect(
      db.db
        .select()
        .from(note)
        .all()
        .map((row) => row.id)
        .sort()
    ).toEqual(['note-active-0', 'note-active-1', 'note-active-2']);
    const ftsIds = (
      db.sqlite.prepare('SELECT note_id FROM note_fts ORDER BY note_id').all() as Array<{
        note_id: string;
      }>
    ).map((row) => row.note_id);
    expect(ftsIds).toEqual(['note-active-0', 'note-active-1', 'note-active-2']);
    expect(
      db.sqlite
        .prepare(
          "SELECT COUNT(*) AS count FROM note_fts WHERE note_id IN (SELECT id FROM note WHERE id LIKE 'note-old-%')"
        )
        .get()
    ).toEqual({ count: 0 });
  });
});
