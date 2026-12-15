/**
 * Sync-side delete cascades (B 4절, I 5절).
 *
 * `core/cascade.planCascade` decides *which* rows a delete touches; this
 * module loads the candidate rows inside the push transaction and only
 * stamps `deleted_at`, `updated_at`, `device_id` and a new `server_seq`.
 * Nothing is physically deleted and no `ON DELETE CASCADE` is used.
 * Already-deleted rows are never re-stamped (the core plan skips them).
 */
import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { planCascade } from '../../../core/cascade.js';
import type { AppDatabase } from '../../db/client.js';
import { card, note, noteTag } from '../../db/schema.js';
import { nextServerSeq } from '../../db/seq.js';

export type SyncExecutor = Pick<AppDatabase, 'select' | 'insert' | 'update' | 'delete' | 'run'>;

export interface CascadeOptions {
  now: number;
  deviceId: string | null;
  /** Tombstone time; explicit so two devices agree on the pull ordering. */
  deletedAt: number;
}

function stampNotes(tx: SyncExecutor, noteIds: readonly string[], options: CascadeOptions): void {
  for (const noteId of noteIds) {
    tx.update(note)
      .set({
        deletedAt: options.deletedAt,
        updatedAt: options.now,
        deviceId: options.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(eq(note.id, noteId))
      .run();
  }
}

function stampCards(tx: SyncExecutor, cardIds: readonly string[], options: CascadeOptions): void {
  for (const cardId of cardIds) {
    tx.update(card)
      .set({
        deletedAt: options.deletedAt,
        updatedAt: options.now,
        deviceId: options.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(eq(card.id, cardId))
      .run();
  }
}

function stampNoteTags(
  tx: SyncExecutor,
  noteTags: ReadonlyArray<{ noteId: string; tag: string }>,
  options: CascadeOptions
): void {
  for (const row of noteTags) {
    tx.update(noteTag)
      .set({
        deletedAt: options.deletedAt,
        updatedAt: options.now,
        deviceId: options.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(and(eq(noteTag.noteId, row.noteId), eq(noteTag.tag, row.tag)))
      .run();
  }
}

function deleteNoteSearchIndex(tx: SyncExecutor, noteId: string): void {
  tx.run(sql`DELETE FROM note_fts WHERE note_id = ${noteId}`);
}

/**
 * Note → its cards and note_tag rows (B 4절). Runs *before* the caller
 * (`handleDeleteNote`) stamps the note row, so the plan still sees the note
 * as active; the note stamp itself stays in the handler.
 */
export function cascadeDeleteNote(tx: SyncExecutor, noteId: string, options: CascadeOptions): void {
  const notes = tx
    .select({ id: note.id, deckId: note.deckId, deletedAt: note.deletedAt })
    .from(note)
    .where(eq(note.id, noteId))
    .all();
  const cards = tx
    .select({ id: card.id, noteId: card.noteId, deckId: card.deckId, deletedAt: card.deletedAt })
    .from(card)
    .where(eq(card.noteId, noteId))
    .all();
  const noteTags = tx
    .select({ noteId: noteTag.noteId, tag: noteTag.tag, deletedAt: noteTag.deletedAt })
    .from(noteTag)
    .where(eq(noteTag.noteId, noteId))
    .all();

  const plan = planCascade({ noteIds: [noteId], notes, cards, noteTags });
  stampCards(tx, plan.cardIds, options);
  stampNoteTags(tx, plan.noteTags, options);
  deleteNoteSearchIndex(tx, noteId);
}

/** Deck → every active note in it, then each note's cards and tags (B 4절).
 * The deck row itself is already stamped by the caller (`handleDeleteDeck`). */
export function cascadeDeleteDeck(tx: SyncExecutor, deckId: string, options: CascadeOptions): void {
  const notes = tx
    .select({ id: note.id, deckId: note.deckId, deletedAt: note.deletedAt })
    .from(note)
    .where(eq(note.deckId, deckId))
    .all();
  const noteIds = notes.map((row) => row.id);

  const cardWhere: SQL | undefined =
    noteIds.length > 0
      ? or(eq(card.deckId, deckId), inArray(card.noteId, noteIds))
      : eq(card.deckId, deckId);
  const cards = tx
    .select({ id: card.id, noteId: card.noteId, deckId: card.deckId, deletedAt: card.deletedAt })
    .from(card)
    .where(cardWhere)
    .all();
  const noteTags =
    noteIds.length > 0
      ? tx
          .select({
            noteId: noteTag.noteId,
            tag: noteTag.tag,
            deletedAt: noteTag.deletedAt
          })
          .from(noteTag)
          .where(inArray(noteTag.noteId, noteIds))
          .all()
      : [];

  const plan = planCascade({ deckIds: [deckId], notes, cards, noteTags });
  stampNotes(tx, plan.noteIds, options);
  stampCards(tx, plan.cardIds, options);
  stampNoteTags(tx, plan.noteTags, options);
  for (const noteId of plan.noteIds) {
    deleteNoteSearchIndex(tx, noteId);
  }
}
