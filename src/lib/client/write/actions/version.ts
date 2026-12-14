/**
 * D11 apply-new-version write (D 1절, J 5절, F 5절).
 *
 * One local transaction updates `note.version_id` + migrated `fields`, applies
 * the `core/cardgen` card diff (same template ids keep card ids, schedule and
 * review history; removed templates are soft-deleted) and queues one note
 * upsert whose payload carries `original_version_id` so the server can check
 * the version transition before row LWW (F 5절).
 */
import { extractSortText } from '../../../core/cardgen/index.js';
import { planVersionApply, type VersionApplyPlan } from '../../../core/notetype/index.js';
import { checksum } from '../../../core/text/normalize.js';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import { toStudySettings } from '../../db/mappers.js';
import type { CardRow, NoteRow, NoteTagRow, NoteTypeVersionRow } from '../../db/tables.js';
import type { ClientStore } from '../context.js';
import { normalizeTags } from './note.js';

export interface ApplyNoteVersionInput {
  noteId: string;
  toVersionId: string;
  /** Current editor field values; old ids not in the target are ignored. */
  fields?: Record<string, string>;
  /** Current editor deck selection; omitted keeps the stored note deck. */
  deckId?: string;
  /** Current editor tags; omitted keeps the stored note tags. */
  tags?: readonly string[];
  now?: number;
}

export interface ApplyNoteVersionResult {
  note: NoteRow;
  plan: VersionApplyPlan;
}

function definitionOf(row: NoteTypeVersionRow): NoteTypeDefinition {
  return row.definition as NoteTypeDefinition;
}

/** Saved/edited fields merged by id so discarded old fields keep their values. */
function sourceFields(
  note: NoteRow,
  edited: Record<string, string> | undefined
): Record<string, string> {
  const merged: Record<string, string> = { ...note.fields };
  if (edited) {
    for (const [fieldId, value] of Object.entries(edited)) {
      if (typeof value === 'string') merged[fieldId] = value;
    }
  }
  return merged;
}

export async function planNoteVersionLocally(
  store: ClientStore,
  input: ApplyNoteVersionInput
): Promise<{
  note: NoteRow;
  from: NoteTypeVersionRow;
  to: NoteTypeVersionRow;
  plan: VersionApplyPlan;
}> {
  const { db } = store;
  const note = await db.note.get(input.noteId);
  if (!note || note.deleted_at !== null) {
    throw new Error(`note not found: ${input.noteId}`);
  }
  const [from, to, cards] = await Promise.all([
    db.note_type_version.get(note.version_id),
    db.note_type_version.get(input.toVersionId),
    db.card.where('note_id').equals(note.id).toArray()
  ]);
  if (!from) throw new Error(`note type version not found: ${note.version_id}`);
  if (!to) throw new Error(`note type version not found: ${input.toVersionId}`);
  if (to.type_id !== note.notetype) {
    throw new Error(`version ${to.id} belongs to ${to.type_id}, not ${note.notetype}`);
  }

  const plan = await planVersionApply(
    {
      id: note.id,
      notetype: note.notetype,
      fields: sourceFields(note, input.fields)
    },
    { id: from.id, definition: definitionOf(from) },
    { id: to.id, definition: definitionOf(to) },
    cards.map((card) => ({ id: card.id, deletedAt: card.deleted_at }))
  );

  return { note, from, to, plan };
}

export async function applyNoteVersionLocally(
  store: ClientStore,
  input: ApplyNoteVersionInput
): Promise<ApplyNoteVersionResult> {
  const now = input.now ?? store.now();
  const { db } = store;
  const { note, from, to, plan } = await planNoteVersionLocally(store, input);

  if (plan.missingRequired.length > 0) {
    const names = plan.missingRequired
      .map((fieldId) => {
        const field = definitionOf(to).fields.find((candidate) => candidate.id === fieldId);
        return field?.name ?? fieldId;
      })
      .join(', ');
    throw new Error(`missing required fields: ${names}`);
  }
  const remainingCards =
    plan.cards.create.length + plan.cards.revive.length + plan.cards.keep.length;
  if (remainingCards === 0) {
    throw new Error('note would create no cards');
  }

  const definition = definitionOf(to);
  const deckId = input.deckId ?? note.deck_id;
  const sortText = extractSortText(
    { id: note.id, notetype: note.notetype, fields: plan.fields },
    { id: to.id, typeId: note.notetype, definition }
  );
  const noteChecksum = await checksum(sortText);

  const noteRow: NoteRow = {
    ...note,
    deck_id: deckId,
    version_id: to.id,
    fields: { ...plan.fields },
    sort_text: sortText,
    checksum: noteChecksum,
    updated_at: now,
    deleted_at: null
  };

  const [existingCards, existingTags, settingsRow] = await Promise.all([
    db.card.where('note_id').equals(note.id).toArray(),
    db.note_tag.where('note_id').equals(note.id).toArray(),
    db.settings.get('singleton')
  ]);
  const existingById = new Map(existingCards.map((row) => [row.id, row]));
  const computedById = new Map(plan.computedCards.map((card) => [card.id, card]));
  const modelVersion = settingsRow ? toStudySettings(settingsRow).model : 'FSRS-7';

  const activeTags = existingTags.filter((row) => row.deleted_at === null);
  const existingTagNames = new Set(activeTags.map((row) => row.tag));
  const wantedTags = input.tags === undefined ? null : new Set(normalizeTags(input.tags));

  await store.write(['note', 'card', 'note_tag'], async (write) => {
    await write.put('note', noteRow);

    for (const id of plan.cards.create) {
      const computed = computedById.get(id);
      if (!computed) continue;
      const row: CardRow = {
        id,
        note_id: note.id,
        template_id: computed.templateId,
        card_ord: computed.cardOrd,
        deck_id: deckId,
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

    for (const id of plan.cards.revive) {
      const row = existingById.get(id);
      const computed = computedById.get(id);
      if (!row || !computed) continue;
      await write.put('card', {
        ...row,
        template_id: computed.templateId,
        card_ord: computed.cardOrd,
        deck_id: deckId,
        deleted_at: null,
        updated_at: now
      });
    }

    for (const id of plan.cards.keep) {
      const row = existingById.get(id);
      const computed = computedById.get(id);
      if (!row || !computed) continue;
      if (
        row.template_id === computed.templateId &&
        row.card_ord === computed.cardOrd &&
        row.deck_id === deckId
      ) {
        continue;
      }
      // Same card id keeps its FSRS schedule and review history.
      await write.put('card', {
        ...row,
        template_id: computed.templateId,
        card_ord: computed.cardOrd,
        deck_id: deckId,
        updated_at: now
      });
    }

    for (const id of plan.cards.drop) {
      const row = existingById.get(id);
      if (!row) continue;
      await write.put('card', { ...row, deleted_at: now, updated_at: now });
    }

    if (wantedTags) {
      // D11 saves editor tag changes in the same transaction/outbox (B 3절).
      for (const tag of wantedTags) {
        if (existingTagNames.has(tag)) continue;
        const row: NoteTagRow = {
          note_id: note.id,
          tag,
          created_at: now,
          updated_at: now,
          deleted_at: null,
          device_id: null,
          server_seq: 0
        };
        await write.put('note_tag', row);
        await write.outbox('upsert', 'note_tag', `${note.id}:${tag}`, {
          note_id: note.id,
          tag,
          created_at: now,
          updated_at: now
        });
      }

      for (const row of activeTags) {
        if (wantedTags.has(row.tag)) continue;
        await write.put('note_tag', { ...row, deleted_at: now, updated_at: now });
        await write.outbox('delete', 'note_tag', `${note.id}:${row.tag}`, {
          note_id: note.id,
          tag: row.tag,
          updated_at: now,
          deleted_at: now
        });
      }
    }

    await write.outbox('upsert', 'note', note.id, {
      ...noteRow,
      original_version_id: from.id
    });
  });

  return { note: noteRow, plan };
}
