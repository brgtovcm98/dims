/**
 * Soft-delete cascade rules (B 4절, I 5절).
 *
 * The core decides *which* rows a delete touches; the service layer stamps
 * `deleted_at`, `updated_at` and a new `server_seq` on each returned row.
 * Deleting a deck removes its notes, their cards and their tags; deleting a
 * note removes its cards and tags. Already-deleted rows are not returned.
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */

export interface CascadeNoteRow {
  id: string;
  deckId: string;
  deletedAt: number | null;
}

export interface CascadeCardRow {
  id: string;
  noteId: string;
  deckId: string;
  deletedAt: number | null;
}

export interface CascadeNoteTagRow {
  noteId: string;
  tag: string;
  deletedAt: number | null;
}

export interface CascadeInput {
  /** Notes deleted explicitly (for example a `delete note` sync op). */
  noteIds?: readonly string[];
  /** Decks deleted explicitly (for example a `delete deck` sync op). */
  deckIds?: readonly string[];
  notes: readonly CascadeNoteRow[];
  cards: readonly CascadeCardRow[];
  noteTags: readonly CascadeNoteTagRow[];
}

export interface CascadePlan {
  noteIds: string[];
  cardIds: string[];
  noteTags: Array<{ noteId: string; tag: string }>;
}

export function planCascade(input: CascadeInput): CascadePlan {
  const requestedNotes = new Set(input.noteIds ?? []);
  const requestedDecks = new Set(input.deckIds ?? []);

  const notes = input.notes.filter(
    (note) =>
      note.deletedAt === null &&
      (requestedNotes.has(note.id) || (note.deckId !== null && requestedDecks.has(note.deckId)))
  );
  const affectedNotes = new Set(notes.map((note) => note.id));

  const cards = input.cards.filter(
    (card) =>
      card.deletedAt === null && (affectedNotes.has(card.noteId) || requestedDecks.has(card.deckId))
  );

  const noteTags = input.noteTags.filter(
    (row) => row.deletedAt === null && affectedNotes.has(row.noteId)
  );

  return {
    noteIds: notes.map((note) => note.id),
    cardIds: cards.map((card) => card.id),
    noteTags: noteTags.map((row) => ({ noteId: row.noteId, tag: row.tag }))
  };
}
