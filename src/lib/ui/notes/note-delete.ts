/**
 * D04 note delete confirmation source info (H D04, J 8절).
 *
 * The path is the deck path plus the note title from the saved note source.
 * The card count follows `core/cardgen` on the note fields and version
 * definition instead of reading cached card rows.
 */
import type { DimsDB } from '../../client/db/dexie.js';
import type { DeckRow, NoteRow } from '../../client/db/tables.js';
import { computeCards } from '../../core/cardgen/index.js';
import { definitionOf } from './editor.js';
import { deckLabel, noteSubtitle } from './model.js';

export interface NoteDeleteInfo {
  path: string;
  notes: number;
  cards: number | null;
}

export function noteDeletePath(
  note: Pick<NoteRow, 'sort_text' | 'fields'>,
  deck: Pick<DeckRow, 'group_name' | 'name'> | undefined
): string {
  const sortText = note.sort_text.trim() || '(빈 노트)';
  const subtitle = noteSubtitle(note.fields, note.sort_text);
  const title = subtitle ? `${sortText} · ${subtitle}` : sortText;
  return `${deckLabel(deck)} / ${title}`;
}

export async function loadNoteDeleteInfo(
  db: Pick<DimsDB, 'deck' | 'note_type_version'>,
  note: NoteRow
): Promise<NoteDeleteInfo> {
  const [deck, version] = await Promise.all([
    db.deck.get(note.deck_id),
    db.note_type_version.get(note.version_id)
  ]);
  const definition = version ? definitionOf(version.definition) : null;
  let cards: number | null = null;
  if (definition) {
    const computed = await computeCards(
      { id: note.id, notetype: note.notetype, fields: note.fields },
      { id: note.version_id, typeId: note.notetype, definition }
    );
    cards = computed.length;
  }
  return {
    path: noteDeletePath(note, deck),
    notes: 1,
    cards
  };
}
