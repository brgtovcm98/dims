/**
 * Sync-side delete cascades (B 4절, I 5절).
 *
 * t3g is implementing the shared `core/cascade` module in parallel. Until it
 * lands, the sync service keeps this small SQLite implementation with the same
 * contract: note delete soft-deletes its cards and note_tags; deck delete does
 * the same for every note in the deck. Nothing is physically deleted and no
 * `ON DELETE CASCADE` is used.
 */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../../db/client.js';
import { card, note, noteTag } from '../../db/schema.js';
import { nextServerSeq } from '../../db/seq.js';

export type SyncExecutor = Pick<AppDatabase, 'select' | 'insert' | 'update' | 'delete' | 'run'>;

export interface CascadeOptions {
  now: number;
  deviceId: string;
  /** Tombstone time; explicit so two devices agree on the pull ordering. */
  deletedAt: number;
}

function softDeleteCards(tx: SyncExecutor, where: SQL, options: CascadeOptions): void {
  const rows = tx.select({ id: card.id, deletedAt: card.deletedAt }).from(card).where(where).all();
  for (const row of rows) {
    const seq = nextServerSeq(tx);
    tx.update(card)
      .set({
        deletedAt: row.deletedAt ?? options.deletedAt,
        updatedAt: options.now,
        deviceId: options.deviceId,
        serverSeq: seq
      })
      .where(eq(card.id, row.id))
      .run();
  }
}

function softDeleteTags(tx: SyncExecutor, where: SQL, options: CascadeOptions): void {
  const rows = tx
    .select({ noteId: noteTag.noteId, tag: noteTag.tag, deletedAt: noteTag.deletedAt })
    .from(noteTag)
    .where(where)
    .all();
  for (const row of rows) {
    const seq = nextServerSeq(tx);
    tx.update(noteTag)
      .set({
        deletedAt: row.deletedAt ?? options.deletedAt,
        updatedAt: options.now,
        deviceId: options.deviceId,
        serverSeq: seq
      })
      .where(and(eq(noteTag.noteId, row.noteId), eq(noteTag.tag, row.tag)))
      .run();
  }
}

function deleteNoteSearchIndex(tx: SyncExecutor, noteId: string): void {
  tx.run(sql`DELETE FROM note_fts WHERE note_id = ${noteId}`);
}

/** Note → its cards and note_tag rows (B 4절). */
export function cascadeDeleteNote(tx: SyncExecutor, noteId: string, options: CascadeOptions): void {
  softDeleteCards(tx, eq(card.noteId, noteId), options);
  softDeleteTags(tx, eq(noteTag.noteId, noteId), options);
  deleteNoteSearchIndex(tx, noteId);
}

/** Deck → every note in it, then each note's cards and tags (B 4절). */
export function cascadeDeleteDeck(tx: SyncExecutor, deckId: string, options: CascadeOptions): void {
  const notes = tx
    .select({ id: note.id, deletedAt: note.deletedAt })
    .from(note)
    .where(eq(note.deckId, deckId))
    .all();

  for (const row of notes) {
    if (row.deletedAt === null) {
      const seq = nextServerSeq(tx);
      tx.update(note)
        .set({
          deletedAt: options.deletedAt,
          updatedAt: options.now,
          deviceId: options.deviceId,
          serverSeq: seq
        })
        .where(eq(note.id, row.id))
        .run();
    }
    cascadeDeleteNote(tx, row.id, options);
  }
}
