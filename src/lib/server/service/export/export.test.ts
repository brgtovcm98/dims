import { afterEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import {
  apiToken,
  auditLog,
  card,
  deck,
  device,
  importJob,
  media,
  note,
  noteTag,
  reviewLog,
  reviewUndo,
  schemaRejection,
  session
} from '../../db/schema.js';
import { EXPORT_CHUNK_BYTES, EXPORT_TABLES, stream } from './index.js';

const NOW = Date.parse('2026-07-01T08:00:00.000Z');
let current: TestDatabase | undefined;

afterEach(() => {
  current?.cleanup();
  current = undefined;
});

describe('streaming JSON export (E 2절, G 3절)', () => {
  it('streams thousands of rows with bounded chunks, parses standalone JSON and excludes secrets', async () => {
    const db = createTestDatabase(NOW);
    current = db;

    db.db
      .insert(deck)
      .values({
        id: 'deck-1',
        createdAt: NOW - 10_000,
        updatedAt: NOW - 10_000,
        deletedAt: null,
        deviceId: 'device-1',
        serverSeq: 1,
        groupName: null,
        name: 'Deck',
        description: ''
      })
      .run();

    const count = 2_000;
    db.db.transaction((tx) => {
      for (let index = 0; index < count; index += 1) {
        const id = `note-${String(index).padStart(4, '0')}`;
        tx.insert(note)
          .values({
            id,
            createdAt: NOW - 1000,
            updatedAt: NOW - 1000,
            deletedAt: null,
            deviceId: 'device-1',
            serverSeq: 10 + index,
            deckId: 'deck-1',
            notetype: 'basic',
            versionId: 'basic@1',
            fields: { front: `front ${index}`, back: `back ${index}` },
            sortText: `front ${index}`,
            checksum: index,
            status: 'active',
            source: 'ui',
            sourceRef: null
          })
          .run();
        tx.insert(card)
          .values({
            id: `card-${String(index).padStart(4, '0')}`,
            createdAt: NOW - 1000,
            updatedAt: NOW - 1000,
            deletedAt: null,
            deviceId: 'device-1',
            serverSeq: 10_000 + index,
            noteId: id,
            templateId: null,
            cardOrd: 0,
            deckId: 'deck-1',
            state: 0,
            dueAt: NOW,
            stability: null,
            stabilityFast: null,
            difficulty: null,
            step: 0,
            reps: 0,
            lapses: 0,
            lastReviewAt: null,
            suspended: index === 0,
            buriedUntil: null,
            modelVersion: 'FSRS-7'
          })
          .run();
      }

      // Soft-deleted rows are part of the export too.
      tx.insert(note)
        .values({
          id: 'note-deleted',
          createdAt: NOW - 1000,
          updatedAt: NOW,
          deletedAt: NOW,
          deviceId: 'device-1',
          serverSeq: 30_000,
          deckId: 'deck-1',
          notetype: 'basic',
          versionId: 'basic@1',
          fields: { front: 'deleted', back: 'deleted' },
          sortText: 'deleted',
          checksum: 999,
          status: 'active',
          source: 'ui',
          sourceRef: null
        })
        .run();
      tx.insert(noteTag)
        .values({
          noteId: 'note-deleted',
          tag: 'old',
          createdAt: NOW - 1000,
          updatedAt: NOW,
          deletedAt: NOW,
          deviceId: 'device-1',
          serverSeq: 30_001
        })
        .run();
      tx.insert(reviewLog)
        .values({
          id: 'review-1',
          cardId: 'card-0000',
          kind: 'review',
          rating: 3,
          reviewTime: NOW - 500,
          stateBefore: 0,
          dueBefore: NOW - 500,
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
          serverSeq: 30_002,
          serverReceivedAt: NOW - 499,
          modelVersion: 'FSRS-7',
          weightsVersion: 1,
          buriedCardIds: ['card-0001']
        })
        .run();
      tx.insert(reviewUndo)
        .values({
          id: 'undo-1',
          reviewId: 'review-1',
          createdAt: NOW - 400,
          deviceId: 'device-1',
          deviceSeq: 2,
          serverSeq: 30_003
        })
        .run();
      tx.insert(media)
        .values({
          sha256: 'b'.repeat(64),
          createdAt: NOW - 1000,
          updatedAt: NOW - 1000,
          deletedAt: null,
          deviceId: 'device-1',
          serverSeq: 30_004,
          originalFilename: 'image.png',
          mime: 'image/png',
          size: 123
        })
        .run();
    });

    // Secret-bearing and server-only tables must never appear in the output.
    db.db
      .insert(device)
      .values({
        id: 'device-secret',
        name: 'Device',
        userAgent: 'SECRET-DEVICE-UA-XYZ'
      })
      .run();
    db.db
      .insert(apiToken)
      .values({
        id: 'token-secret',
        name: 'SECRET-TOKEN-NAME-XYZ',
        tokenHash: 'SECRET-TOKEN-HASH-XYZ',
        scopes: ['read'],
        createdAt: NOW
      })
      .run();
    db.db
      .insert(session)
      .values({
        id: 'session-secret',
        tokenHash: 'SECRET-SESSION-HASH-XYZ',
        deviceId: 'device-secret',
        createdAt: NOW,
        expiresAt: NOW + 1000,
        lastSeenAt: NOW
      })
      .run();
    db.db
      .insert(schemaRejection)
      .values({
        deviceId: 'device-secret',
        deviceSeq: 7,
        noteId: 'SECRET-REJECTION-NOTE-XYZ',
        reason: 'schema_changed',
        serverVersionId: 'v1',
        createdAt: NOW
      })
      .run();
    db.db
      .insert(importJob)
      .values({
        id: 'import-secret',
        createdAt: NOW,
        filename: 'SECRET-IMPORT-FILENAME-XYZ',
        options: {},
        status: 'done',
        summary: {},
        errorRows: []
      })
      .run();
    db.db
      .insert(auditLog)
      .values({
        id: 'audit-secret',
        createdAt: NOW,
        actor: 'ui',
        tokenId: 'token-secret',
        action: 'token_issue',
        targetIds: ['SECRET-AUDIT-TARGET-XYZ'],
        summary: 'SECRET-AUDIT-SUMMARY-XYZ'
      })
      .run();

    const body = stream({ db: db.db, now: NOW });
    const reader = body.getReader();
    const decoder = new TextDecoder();
    const chunks: Uint8Array[] = [];
    let raw = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();

    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) {
      expect(chunk.byteLength).toBeLessThan(EXPORT_CHUNK_BYTES + 8 * 1024);
    }

    const parsed = JSON.parse(raw) as {
      format: string;
      format_version: number;
      exported_at: number;
      data: Record<string, Array<Record<string, unknown>>>;
    };
    expect(parsed.format).toBe('dims-export');
    expect(parsed.format_version).toBe(1);
    expect(parsed.exported_at).toBe(NOW);
    expect(Object.keys(parsed.data)).toEqual(EXPORT_TABLES.map((table) => table.name));
    expect(parsed.data.settings).toHaveLength(1);
    expect(parsed.data.settings[0]!.weights).toEqual([]);
    expect(typeof parsed.data.settings[0]!.bury_siblings).toBe('boolean');
    expect(parsed.data.note).toHaveLength(count + 1);
    expect(parsed.data.card).toHaveLength(count);
    expect(
      parsed.data.note.some((row) => row.id === 'note-deleted' && row.deleted_at === NOW)
    ).toBe(true);
    const firstNote = parsed.data.note.find((row) => row.id === 'note-0000')!;
    expect(firstNote.fields).toEqual({ front: 'front 0', back: 'back 0' });
    expect(firstNote).not.toHaveProperty('noteId');
    const firstCard = parsed.data.card.find((row) => row.id === 'card-0000')!;
    expect(firstCard.suspended).toBe(true);
    expect(parsed.data.card.find((row) => row.id === 'card-0001')!.suspended).toBe(false);
    expect(parsed.data.note_tag).toHaveLength(1);
    expect(parsed.data.review_log).toHaveLength(1);
    expect(parsed.data.review_log[0]!.buried_card_ids).toEqual(['card-0001']);
    expect(parsed.data.review_undo).toHaveLength(1);
    expect(parsed.data.media).toHaveLength(1);

    for (const secret of [
      'SECRET-DEVICE-UA-XYZ',
      'SECRET-TOKEN-NAME-XYZ',
      'SECRET-TOKEN-HASH-XYZ',
      'SECRET-SESSION-HASH-XYZ',
      'SECRET-REJECTION-NOTE-XYZ',
      'SECRET-IMPORT-FILENAME-XYZ',
      'SECRET-AUDIT-TARGET-XYZ',
      'SECRET-AUDIT-SUMMARY-XYZ'
    ]) {
      expect(raw).not.toContain(secret);
    }
    for (const excluded of [
      'session',
      'api_token',
      'device',
      'schema_rejection',
      'import_job',
      'audit_log',
      'server_sync_state',
      'note_fts'
    ]) {
      expect(parsed.data).not.toHaveProperty(excluded);
    }
  });
});
