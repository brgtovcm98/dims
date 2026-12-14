/**
 * Local note/deck deletion (B 4절, F 3절, J 5절).
 *
 * `core/cascade.planCascade` selects the rows to tombstone. The row updates
 * and the single `delete` outbox op happen in one transaction; card/tag
 * cascades are never sent as separate ops because the server applies the same
 * cascade when it receives the note/deck delete (F 3절).
 */
import { planCascade } from '../../../core/cascade.js';
import type { ClientStore } from '../context.js';

export interface DeleteLocallyResult {
  noteIds: string[];
  cardIds: string[];
  noteTags: Array<{ noteId: string; tag: string }>;
}

function emptyResult(): DeleteLocallyResult {
  return { noteIds: [], cardIds: [], noteTags: [] };
}

function deletePayload(
  row: { updated_at: number; deleted_at: number | null; device_id: string | null },
  now: number
) {
  return {
    updated_at: now,
    deleted_at: now,
    device_id: row.device_id
  };
}

export async function deleteNoteLocally(
  store: ClientStore,
  input: { noteId: string; now?: number }
): Promise<DeleteLocallyResult> {
  const now = input.now ?? store.now();
  const noteRow = await store.db.note.get(input.noteId);
  if (!noteRow) throw new Error(`note not found: ${input.noteId}`);
  if (noteRow.deleted_at !== null) return emptyResult();

  const [cards, noteTags] = await Promise.all([
    store.db.card.where('note_id').equals(input.noteId).toArray(),
    store.db.note_tag.where('note_id').equals(input.noteId).toArray()
  ]);

  const plan = planCascade({
    noteIds: [noteRow.id],
    notes: [{ id: noteRow.id, deckId: noteRow.deck_id, deletedAt: noteRow.deleted_at }],
    cards: cards.map((row) => ({
      id: row.id,
      noteId: row.note_id,
      deckId: row.deck_id,
      deletedAt: row.deleted_at
    })),
    noteTags: noteTags.map((row) => ({
      noteId: row.note_id,
      tag: row.tag,
      deletedAt: row.deleted_at
    }))
  });

  if (plan.noteIds.length === 0) return emptyResult();

  const cardById = new Map(cards.map((row) => [row.id, row]));
  const tagByKey = new Map(noteTags.map((row) => [`${row.note_id}\u0000${row.tag}`, row]));

  await store.write(['note', 'card', 'note_tag'], async (write) => {
    for (const cardId of plan.cardIds) {
      const row = cardById.get(cardId);
      if (!row) continue;
      await write.put('card', { ...row, deleted_at: now, updated_at: now });
    }

    for (const key of plan.noteTags) {
      const row = tagByKey.get(`${key.noteId}\u0000${key.tag}`);
      if (!row) continue;
      await write.put('note_tag', { ...row, deleted_at: now, updated_at: now });
    }

    await write.put('note', { ...noteRow, deleted_at: now, updated_at: now });
    await write.outbox('delete', 'note', noteRow.id, deletePayload(noteRow, now));
  });

  return plan;
}

export async function deleteDeckLocally(
  store: ClientStore,
  input: { deckId: string; now?: number }
): Promise<DeleteLocallyResult> {
  const now = input.now ?? store.now();
  const deckRow = await store.db.deck.get(input.deckId);
  if (!deckRow) throw new Error(`deck not found: ${input.deckId}`);
  if (deckRow.deleted_at !== null) return emptyResult();

  const notes = await store.db.note.where('deck_id').equals(input.deckId).toArray();
  const noteIds = notes.map((row) => row.id);

  // `card` only has the compound `[deck_id+suspended+state+due_at]` index, so
  // cards are loaded through their notes; `card.deck_id` mirrors `note.deck_id`.
  const [cards, noteTags] = await Promise.all([
    noteIds.length > 0
      ? store.db.card.where('note_id').anyOf(noteIds).toArray()
      : Promise.resolve([]),
    noteIds.length > 0
      ? store.db.note_tag.where('note_id').anyOf(noteIds).toArray()
      : Promise.resolve([])
  ]);

  const cardById = new Map(cards.map((row) => [row.id, row]));
  const tagByKey = new Map(noteTags.map((row) => [`${row.note_id}\u0000${row.tag}`, row]));
  const noteById = new Map(notes.map((row) => [row.id, row]));

  const plan = planCascade({
    deckIds: [deckRow.id],
    notes: notes.map((row) => ({
      id: row.id,
      deckId: row.deck_id,
      deletedAt: row.deleted_at
    })),
    cards: cards.map((row) => ({
      id: row.id,
      noteId: row.note_id,
      deckId: row.deck_id,
      deletedAt: row.deleted_at
    })),
    noteTags: noteTags.map((row) => ({
      noteId: row.note_id,
      tag: row.tag,
      deletedAt: row.deleted_at
    }))
  });

  await store.write(['deck', 'note', 'card', 'note_tag'], async (write) => {
    for (const noteId of plan.noteIds) {
      const row = noteById.get(noteId);
      if (!row) continue;
      await write.put('note', { ...row, deleted_at: now, updated_at: now });
    }

    for (const cardId of plan.cardIds) {
      const row = cardById.get(cardId);
      if (!row) continue;
      await write.put('card', { ...row, deleted_at: now, updated_at: now });
    }

    for (const key of plan.noteTags) {
      const row = tagByKey.get(`${key.noteId}\u0000${key.tag}`);
      if (!row) continue;
      await write.put('note_tag', { ...row, deleted_at: now, updated_at: now });
    }

    await write.put('deck', { ...deckRow, deleted_at: now, updated_at: now });
    await write.outbox('delete', 'deck', deckRow.id, deletePayload(deckRow, now));
  });

  return plan;
}
