import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, isNotNull, lte, sql } from 'drizzle-orm';
import type { OpenedDatabase } from '../db/client.js';
import { card, deck, importJob, note, noteTag, serverSyncState, session } from '../db/schema.js';
import { SERVER_SYNC_STATE_ID } from '../db/seq.js';
import { recordPurgeFailure, recordPurgeSuccess } from './ops-state.js';

export const TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface PurgeJobResult {
  purged: {
    note_tag: number;
    card: number;
    note: number;
    deck: number;
  };
  max_purged_seq: number;
  purged_through_seq: number;
  deleted_import_files: number;
}

/**
 * Permanently removes tombstones older than 30 days in the B 4절 cascade
 * scope only (G 3절, I 8절). Runs only after a fresh daily backup succeeds.
 * `review_log`, `review_undo` and `audit_log` are append-only and never
 * touched; media files/rows are never purged.
 */
export function runPurgeJob(input: {
  db: OpenedDatabase;
  dataDir: string;
  now: number;
}): PurgeJobResult {
  const { db, dataDir, now } = input;
  const cutoff = now - TOMBSTONE_RETENTION_MS;

  try {
    const result = db.db.transaction((tx) => {
      const noteTagSeqs = tx
        .select({ serverSeq: noteTag.serverSeq })
        .from(noteTag)
        .where(and(isNotNull(noteTag.deletedAt), lte(noteTag.deletedAt, cutoff)))
        .all();
      const cardSeqs = tx
        .select({ serverSeq: card.serverSeq })
        .from(card)
        .where(and(isNotNull(card.deletedAt), lte(card.deletedAt, cutoff)))
        .all();
      const noteRows = tx
        .select({ id: note.id, serverSeq: note.serverSeq })
        .from(note)
        .where(and(isNotNull(note.deletedAt), lte(note.deletedAt, cutoff)))
        .all();
      const deckSeqs = tx
        .select({ serverSeq: deck.serverSeq })
        .from(deck)
        .where(and(isNotNull(deck.deletedAt), lte(deck.deletedAt, cutoff)))
        .all();

      const maxSeq = [...noteTagSeqs, ...cardSeqs, ...noteRows, ...deckSeqs].reduce(
        (max, row) => Math.max(max, row.serverSeq),
        0
      );

      // Child rows before parents because the schema declares foreign keys
      // without ON DELETE CASCADE (AGENTS.md, B 4절).
      tx.delete(noteTag)
        .where(and(isNotNull(noteTag.deletedAt), lte(noteTag.deletedAt, cutoff)))
        .run();
      tx.delete(card)
        .where(and(isNotNull(card.deletedAt), lte(card.deletedAt, cutoff)))
        .run();
      for (const row of noteRows) {
        tx.run(sql`DELETE FROM note_fts WHERE note_id = ${row.id}`);
      }
      tx.delete(note)
        .where(and(isNotNull(note.deletedAt), lte(note.deletedAt, cutoff)))
        .run();
      tx.delete(deck)
        .where(and(isNotNull(deck.deletedAt), lte(deck.deletedAt, cutoff)))
        .run();

      const state = tx
        .select({ purgedThroughSeq: serverSyncState.purgedThroughSeq })
        .from(serverSyncState)
        .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
        .get();
      if (!state) throw new Error('server_sync_state is not initialized');

      const purgedThroughSeq =
        maxSeq > 0 ? Math.max(state.purgedThroughSeq, maxSeq) : state.purgedThroughSeq;
      if (maxSeq > 0) {
        tx.update(serverSyncState)
          .set({ purgedThroughSeq })
          .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
          .run();
      }

      return {
        purged: {
          note_tag: noteTagSeqs.length,
          card: cardSeqs.length,
          note: noteRows.length,
          deck: deckSeqs.length
        },
        max_purged_seq: maxSeq,
        purged_through_seq: purgedThroughSeq
      };
    });

    // Original import files older than 30 days are removed outside the DB
    // transaction; the import_job row itself stays (I 8절).
    let deletedImportFiles = 0;
    const oldJobs = db.db
      .select({ id: importJob.id })
      .from(importJob)
      .where(lte(importJob.createdAt, cutoff))
      .all();
    for (const job of oldJobs) {
      const path = join(dataDir, 'imports', `${job.id}.csv`);
      if (!existsSync(path)) continue;
      try {
        unlinkSync(path);
        deletedImportFiles += 1;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }

    recordPurgeSuccess(dataDir, now);
    return { ...result, deleted_import_files: deletedImportFiles };
  } catch (error) {
    recordPurgeFailure(dataDir, now);
    throw error;
  }
}

/** Session cleanup is separate from tombstones (I 8절): expired sessions only. */
export function cleanupExpiredSessions(db: OpenedDatabase, now: number): number {
  const expired = db.db
    .select({ id: session.id })
    .from(session)
    .where(lte(session.expiresAt, now))
    .all();
  if (expired.length === 0) return 0;
  db.db.delete(session).where(lte(session.expiresAt, now)).run();
  return expired.length;
}
