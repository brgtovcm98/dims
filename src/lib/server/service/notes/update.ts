/**
 * Note update pipeline (E 3절, F 5절): load → version check → merge/validate
 * fields and status/deck → async cardgen/checksum → one write transaction.
 */
import { and, eq } from 'drizzle-orm';
import {
  computeCards,
  diffCards,
  extractSortText,
  type ComputedCard
} from '../../../core/cardgen/index.js';
import { checksum } from '../../../core/text/normalize.js';
import type { NoteStatus } from '../../../shared/types.js';
import type { DbExecutor } from '../../db/client.js';
import { card, note, noteTag } from '../../db/schema.js';
import { nextServerSeq } from '../../db/seq.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';
import { record as recordAudit } from '../audit/index.js';
import { findInvalidMediaReference } from './media-refs.js';
import {
  NOTE_STATUS_SET,
  cardInsertValues,
  checkFieldValues,
  normalizeTags,
  replaceNoteFts,
  requireActiveDeck,
  resolveVersion,
  type RawExecutor,
  type ResolvedVersion
} from './note-rules.js';
import type { UpdateNotePatch, UpdateNoteResult } from './types.js';

type StoredNote = typeof note.$inferSelect;
type ExistingCardRow = Pick<
  typeof card.$inferSelect,
  'id' | 'deletedAt' | 'deckId' | 'templateId' | 'cardOrd'
>;

interface UpdatedContent {
  computed: ComputedCard[];
  sortText: string;
  checksum: number;
}

interface CardChanges {
  diff: ReturnType<typeof diffCards>;
  computedById: Map<string, ComputedCard>;
  existingCardById: Map<string, ExistingCardRow>;
}

interface UpdateWriteInput {
  noteId: string;
  fields: Record<string, string>;
  versionId: string;
  deckId: string;
  status: NoteStatus;
  sortText: string;
  checksum: number;
  updatedAt: number;
  deviceId: string | null;
  cardChanges: CardChanges;
  tags: string[] | null;
}

function loadStoredNote(ctx: ServiceContext, noteId: string): StoredNote {
  const stored = ctx.db.select().from(note).where(eq(note.id, noteId)).get();
  if (!stored || stored.deletedAt !== null) {
    throw new DomainError('not_found', `note "${noteId}" does not exist`);
  }
  if (ctx.actor === 'mcp' && stored.status === 'pending_delete') {
    throw new DomainError('conflict', `note "${noteId}" is pending_delete`, {
      reason: 'pending_delete',
      noteId
    });
  }
  return stored;
}

function checkRequestedVersion(
  stored: StoredNote,
  patch: UpdateNotePatch
): { versionId: string; schemaChanged: boolean } {
  const versionId = patch.versionId ?? stored.versionId;
  return {
    versionId,
    schemaChanged: versionId !== stored.versionId && !patch.applyVersion
  };
}

function requireUpdateVersion(
  ctx: ServiceContext,
  stored: StoredNote,
  versionId: string
): ResolvedVersion {
  const version = resolveVersion(ctx.db, stored.notetype, versionId);
  if (!version) {
    throw new DomainError('invalid_input', `unknown note type version "${versionId}"`, {
      reason: 'unknown_version',
      notetype: stored.notetype,
      versionId
    });
  }
  return version;
}

function mergeAndValidateFields(
  ctx: ServiceContext,
  stored: StoredNote,
  patch: UpdateNotePatch,
  version: ResolvedVersion
): { fields: Record<string, string>; fieldCheck: ReturnType<typeof checkFieldValues> } {
  const fields: Record<string, string> = { ...stored.fields, ...(patch.fields ?? {}) };
  const fieldCheck = checkFieldValues(version.definition, fields);
  if (fieldCheck.unknownFields.length > 0 || fieldCheck.nonStringFields.length > 0) {
    throw new DomainError('invalid_input', 'note contains invalid fields', {
      reason: 'invalid_fields',
      unknownFields: fieldCheck.unknownFields,
      nonStringFields: fieldCheck.nonStringFields
    });
  }
  if (ctx.actor === 'mcp') {
    const invalidMedia = findInvalidMediaReference(ctx.db, fields);
    if (invalidMedia) {
      throw new DomainError('invalid_input', 'note contains an invalid media reference', {
        reason: 'invalid_media',
        fieldId: invalidMedia.fieldId,
        reference: invalidMedia.reference
      });
    }
  }
  return { fields, fieldCheck };
}

function resolveStatusAndDeck(
  ctx: ServiceContext,
  stored: StoredNote,
  patch: UpdateNotePatch
): { status: NoteStatus; deckId: string } {
  const status = patch.status ?? (stored.status as NoteStatus);
  if (!NOTE_STATUS_SET.has(status)) {
    throw new DomainError('invalid_input', `unknown note status "${String(status)}"`, {
      reason: 'unknown_status'
    });
  }
  const deckId = patch.deckId ?? stored.deckId;
  requireActiveDeck(ctx.db, deckId);
  return { status, deckId };
}

async function buildUpdatedContent(
  noteId: string,
  stored: StoredNote,
  fields: Record<string, string>,
  version: ResolvedVersion,
  fieldCheck: ReturnType<typeof checkFieldValues>
): Promise<UpdatedContent> {
  const noteInput = { id: noteId, notetype: stored.notetype, fields };
  const versionInput = {
    id: version.row.id,
    typeId: version.row.typeId,
    definition: version.definition
  };
  const computed = await computeCards(noteInput, versionInput);
  if (computed.length === 0) {
    throw new DomainError('invalid_input', 'note produces no cards', {
      reason: 'no_cards',
      missingRequired: fieldCheck.missingRequired
    });
  }
  const sortText = extractSortText(noteInput, versionInput);
  return { computed, sortText, checksum: await checksum(sortText) };
}

function loadCardChanges(
  ctx: ServiceContext,
  noteId: string,
  computed: ComputedCard[]
): CardChanges {
  const existingCards = ctx.db
    .select({
      id: card.id,
      deletedAt: card.deletedAt,
      deckId: card.deckId,
      templateId: card.templateId,
      cardOrd: card.cardOrd
    })
    .from(card)
    .where(eq(card.noteId, noteId))
    .all();
  return {
    diff: diffCards(existingCards, computed),
    computedById: new Map(computed.map((item) => [item.id, item])),
    existingCardById: new Map(existingCards.map((row) => [row.id, row]))
  };
}

function updateNoteRow(tx: DbExecutor & RawExecutor, input: UpdateWriteInput): void {
  tx.update(note)
    .set({
      fields: input.fields,
      versionId: input.versionId,
      deckId: input.deckId,
      status: input.status,
      sortText: input.sortText,
      checksum: input.checksum,
      updatedAt: input.updatedAt,
      deviceId: input.deviceId,
      serverSeq: nextServerSeq(tx)
    })
    .where(eq(note.id, input.noteId))
    .run();
}

function applyCardChanges(
  tx: DbExecutor & RawExecutor,
  ctx: ServiceContext,
  input: UpdateWriteInput
): void {
  const { noteId, deckId, updatedAt, deviceId, cardChanges } = input;
  const { diff, computedById, existingCardById } = cardChanges;

  for (const id of diff.create) {
    const item = computedById.get(id);
    if (!item) continue;
    tx.insert(card)
      .values(cardInsertValues(ctx, nextServerSeq(tx), noteId, deckId, item))
      .run();
  }

  for (const id of diff.revive) {
    const item = computedById.get(id);
    if (!item) continue;
    tx.update(card)
      .set({
        deletedAt: null,
        updatedAt,
        deckId,
        templateId: item.templateId,
        cardOrd: item.cardOrd,
        deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(eq(card.id, id))
      .run();
  }

  for (const id of diff.softDelete) {
    tx.update(card)
      .set({ deletedAt: updatedAt, updatedAt, deviceId, serverSeq: nextServerSeq(tx) })
      .where(eq(card.id, id))
      .run();
  }

  for (const id of diff.keep) {
    const item = computedById.get(id);
    const row = existingCardById.get(id);
    if (!item || !row) continue;
    if (
      row.deckId !== deckId ||
      row.templateId !== item.templateId ||
      row.cardOrd !== item.cardOrd
    ) {
      tx.update(card)
        .set({
          deckId,
          templateId: item.templateId,
          cardOrd: item.cardOrd,
          updatedAt,
          deviceId,
          serverSeq: nextServerSeq(tx)
        })
        .where(eq(card.id, id))
        .run();
    }
  }
}

function applyTagChanges(
  tx: DbExecutor & RawExecutor,
  ctx: ServiceContext,
  noteId: string,
  tags: string[],
  updatedAt: number,
  deviceId: string | null
): void {
  const existingTags = tx
    .select({ tag: noteTag.tag, deletedAt: noteTag.deletedAt })
    .from(noteTag)
    .where(eq(noteTag.noteId, noteId))
    .all();
  const existingByTag = new Map(existingTags.map((row) => [row.tag, row]));
  const wanted = new Set(tags);

  for (const row of existingTags) {
    if (!wanted.has(row.tag) && row.deletedAt === null) {
      tx.update(noteTag)
        .set({ deletedAt: updatedAt, updatedAt, deviceId, serverSeq: nextServerSeq(tx) })
        .where(and(eq(noteTag.noteId, noteId), eq(noteTag.tag, row.tag)))
        .run();
    }
  }

  for (const tag of tags) {
    const existingTag = existingByTag.get(tag);
    if (!existingTag) {
      tx.insert(noteTag)
        .values({
          noteId,
          tag,
          createdAt: ctx.now,
          updatedAt,
          deletedAt: null,
          deviceId,
          serverSeq: nextServerSeq(tx)
        })
        .run();
    } else if (existingTag.deletedAt !== null) {
      tx.update(noteTag)
        .set({ deletedAt: null, updatedAt, deviceId, serverSeq: nextServerSeq(tx) })
        .where(and(eq(noteTag.noteId, noteId), eq(noteTag.tag, tag)))
        .run();
    }
  }
}

function applyUpdateTransaction(
  tx: DbExecutor & RawExecutor,
  ctx: ServiceContext,
  input: UpdateWriteInput
): void {
  updateNoteRow(tx, input);
  applyCardChanges(tx, ctx, input);
  if (input.tags !== null) {
    applyTagChanges(tx, ctx, input.noteId, input.tags, input.updatedAt, input.deviceId);
  }
  replaceNoteFts(tx, input.noteId, input.fields);
  if (ctx.actor === 'mcp') {
    recordAudit(
      tx,
      { now: ctx.now, actor: 'mcp', tokenId: ctx.tokenId ?? null },
      'mcp_update_note',
      [input.noteId],
      'note updated'
    );
  }
}

/**
 * Merges a patch into the stored note and validates the whole result
 * (E 3절). A version change requires `applyVersion: true`; otherwise the
 * caller receives `schema_changed` and can reject the sync op (F 5절).
 */
export async function update(
  ctx: ServiceContext,
  noteId: string,
  patch: UpdateNotePatch
): Promise<UpdateNoteResult> {
  const stored = loadStoredNote(ctx, noteId);
  const versionRequest = checkRequestedVersion(stored, patch);
  if (versionRequest.schemaChanged) {
    return { status: 'schema_changed', noteId, serverVersionId: stored.versionId };
  }

  const version = requireUpdateVersion(ctx, stored, versionRequest.versionId);
  const { fields, fieldCheck } = mergeAndValidateFields(ctx, stored, patch, version);
  const { status, deckId } = resolveStatusAndDeck(ctx, stored, patch);
  const content = await buildUpdatedContent(noteId, stored, fields, version, fieldCheck);
  const cardChanges = loadCardChanges(ctx, noteId, content.computed);
  const tags = patch.tags ? normalizeTags(patch.tags) : null;
  const updatedAt = patch.updatedAt ?? ctx.now;
  const deviceId = patch.deviceId ?? ctx.deviceId ?? stored.deviceId;

  const writeInput: UpdateWriteInput = {
    noteId,
    fields,
    versionId: version.row.id,
    deckId,
    status,
    sortText: content.sortText,
    checksum: content.checksum,
    updatedAt,
    deviceId,
    cardChanges,
    tags
  };
  ctx.db.transaction((tx) => {
    applyUpdateTransaction(tx, ctx, writeInput);
  });

  return { status: 'updated', noteId, cardIds: content.computed.map((item) => item.id) };
}
