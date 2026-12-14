/**
 * Local note write (J 5절): note + cardgen result + tags + outbox in one
 * transaction. Card creation is never sent as an outbox op (F 3절).
 */
import { computeCards, diffCards, extractSortText } from '../../../core/cardgen/index.js';
import { checksum, normalizeTag } from '../../../core/text/normalize.js';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import { toStudySettings } from '../../db/mappers.js';
import type { CardRow, NoteRow, NoteTagRow } from '../../db/tables.js';
import type { ClientStore } from '../context.js';

export interface SaveNoteInput {
  id: string;
  deckId: string;
  notetype: string;
  versionId: string;
  fields: Record<string, string>;
  tags?: readonly string[];
  status?: string;
  source?: string;
  sourceRef?: string | null;
  now?: number;
}

export async function saveNoteLocally(store: ClientStore, input: SaveNoteInput): Promise<NoteRow> {
  const now = input.now ?? store.now();
  const { db } = store;

  const [versionRow, existingRow, settingsRow] = await Promise.all([
    db.note_type_version.get(input.versionId),
    db.note.get(input.id),
    db.settings.get('singleton')
  ]);
  if (!versionRow) throw new Error(`note type version not found: ${input.versionId}`);
  if (versionRow.type_id !== input.notetype) {
    throw new Error(
      `version ${input.versionId} belongs to ${versionRow.type_id}, not ${input.notetype}`
    );
  }

  const definition = versionRow.definition as NoteTypeDefinition;
  const sortText = extractSortText(
    { id: input.id, notetype: input.notetype, fields: input.fields },
    { id: versionRow.id, typeId: versionRow.type_id, definition }
  );
  // I 3절: the same `core/text.checksum` the server uses, so a note gets one
  // checksum on the device and the server (duplicate detection agreement).
  const noteChecksum = await checksum(sortText);
  const computed = await computeCards(
    { id: input.id, notetype: input.notetype, fields: input.fields },
    { id: versionRow.id, typeId: versionRow.type_id, definition }
  );
  if (computed.length === 0) {
    throw new Error('note would create no cards');
  }

  const noteRow: NoteRow = {
    id: input.id,
    deck_id: input.deckId,
    notetype: input.notetype,
    version_id: input.versionId,
    fields: { ...input.fields },
    sort_text: sortText,
    checksum: noteChecksum,
    status: input.status ?? existingRow?.status ?? 'active',
    source: input.source ?? existingRow?.source ?? 'ui',
    source_ref: input.sourceRef ?? existingRow?.source_ref ?? null,
    created_at: existingRow?.created_at ?? now,
    updated_at: now,
    deleted_at: null,
    device_id: existingRow?.device_id ?? null,
    server_seq: existingRow?.server_seq ?? 0
  };

  const existingCards = await db.card.where('note_id').equals(input.id).toArray();
  const diff = diffCards(
    existingCards.map((row) => ({ id: row.id, deletedAt: row.deleted_at })),
    computed
  );
  const computedById = new Map(computed.map((card) => [card.id, card]));
  const existingById = new Map(existingCards.map((row) => [row.id, row]));

  const tags = normalizeTags(input.tags ?? []);
  const existingTags = (await db.note_tag.where('note_id').equals(input.id).toArray()).filter(
    (row) => row.deleted_at === null
  );
  const existingTagNames = new Set(existingTags.map((row) => row.tag));
  const wantedTags = new Set(tags);

  const modelVersion = settingsRow ? toStudySettings(settingsRow).model : 'FSRS-7';

  await store.write(['note', 'card', 'note_tag'], async (write) => {
    await write.put('note', noteRow);

    for (const id of diff.create) {
      const card = computedById.get(id);
      if (!card) continue;
      const row: CardRow = {
        id,
        note_id: input.id,
        template_id: card.templateId,
        card_ord: card.cardOrd,
        deck_id: input.deckId,
        state: 0,
        due_at: now,
        stability: null,
        stability_fast: null,
        difficulty: null,
        step: 0,
        reps: 0,
        lapses: 0,
        last_review_at: null,
        suspended: 0,
        buried_until: null,
        model_version: modelVersion,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        device_id: null,
        server_seq: 0
      };
      await write.put('card', row);
    }

    for (const id of diff.revive) {
      const row = existingById.get(id);
      const card = computedById.get(id);
      if (!row || !card) continue;
      await write.put('card', {
        ...row,
        template_id: card.templateId,
        card_ord: card.cardOrd,
        deck_id: input.deckId,
        deleted_at: null,
        updated_at: now
      });
    }

    // Deck moves update the cached `card.deck_id` with the note.
    for (const id of diff.keep) {
      const row = existingById.get(id);
      if (!row || row.deck_id === input.deckId) continue;
      await write.put('card', { ...row, deck_id: input.deckId, updated_at: now });
    }

    for (const id of diff.softDelete) {
      const row = existingById.get(id);
      if (!row) continue;
      await write.put('card', { ...row, deleted_at: now, updated_at: now });
    }

    for (const tag of wantedTags) {
      if (existingTagNames.has(tag)) continue;
      const row: NoteTagRow = {
        note_id: input.id,
        tag,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        device_id: null,
        server_seq: 0
      };
      await write.put('note_tag', row);
      await write.outbox('upsert', 'note_tag', `${input.id}:${tag}`, {
        note_id: input.id,
        tag,
        created_at: now,
        updated_at: now
      });
    }

    for (const row of existingTags) {
      if (wantedTags.has(row.tag)) continue;
      await write.put('note_tag', { ...row, deleted_at: now, updated_at: now });
      await write.outbox('delete', 'note_tag', `${input.id}:${row.tag}`, {
        note_id: input.id,
        tag: row.tag,
        updated_at: now,
        deleted_at: now
      });
    }

    await write.outbox('upsert', 'note', input.id, { ...noteRow });
  });

  return noteRow;
}

/**
 * Tag names for `note_tag` rows, normalized with the shared `core/text` rule
 * (B 3절) so the device key matches the server key.
 */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const raw of tags) {
    const tag = normalizeTag(raw);
    if (tag.length > 0) seen.add(tag);
  }
  return [...seen].sort();
}
