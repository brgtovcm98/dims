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
 *
 * Child rows are deleted first, but a parent tombstone (`note`, `deck`) is
 * deleted only when no remaining child row references it. A parent with
 * surviving children stays for a later purge. `purged_through_seq` is
 * computed from the rows actually deleted by this run.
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
      const deletedNoteTags = tx
        .delete(noteTag)
        .where(and(isNotNull(noteTag.deletedAt), lte(noteTag.deletedAt, cutoff)))
        .returning({ serverSeq: noteTag.serverSeq })
        .all();
      const deletedCards = tx
        .delete(card)
        .where(and(isNotNull(card.deletedAt), lte(card.deletedAt, cutoff)))
        .returning({ serverSeq: card.serverSeq })
        .all();
      const deletedNotes = tx
        .delete(note)
        .where(
          and(
            isNotNull(note.deletedAt),
            lte(note.deletedAt, cutoff),
            sql`NOT EXISTS (SELECT 1 FROM "card" WHERE "card"."note_id" = "note"."id")`,
            sql`NOT EXISTS (SELECT 1 FROM "note_tag" WHERE "note_tag"."note_id" = "note"."id")`
          )
        )
        .returning({ id: note.id, serverSeq: note.serverSeq })
        .all();
      if (deletedNotes.length > 0) {
        // `note_id` is UNINDEXED in the FTS5 table, so a per-note DELETE scans
        // the whole table each time. Delete the id set in one statement.
        const ids = JSON.stringify(deletedNotes.map((row) => row.id));
        tx.run(sql`DELETE FROM note_fts WHERE note_id IN (SELECT value FROM json_each(${ids}))`);
      }
      const deletedDecks = tx
        .delete(deck)
        .where(
          and(
            isNotNull(deck.deletedAt),
            lte(deck.deletedAt, cutoff),
            sql`NOT EXISTS (SELECT 1 FROM "note" WHERE "note"."deck_id" = "deck"."id")`,
            sql`NOT EXISTS (SELECT 1 FROM "card" WHERE "card"."deck_id" = "deck"."id")`
          )
        )
        .returning({ serverSeq: deck.serverSeq })
        .all();

      const maxSeq = [...deletedNoteTags, ...deletedCards, ...deletedNotes, ...deletedDecks].reduce(
        (max, row) => Math.max(max, row.serverSeq),
        0
      );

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
          note_tag: deletedNoteTags.length,
          card: deletedCards.length,
          note: deletedNotes.length,
          deck: deletedDecks.length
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
