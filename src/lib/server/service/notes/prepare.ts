/**
 * Note input validation and cardgen preparation (shared by add, MCP add and
 * import). Kept separate from writes so callers can validate a whole batch
 * before opening the insert transaction (E 3절, D 5절).
 */
import { eq } from 'drizzle-orm';
import { computeCards, extractSortText, type ComputedCard } from '../../../core/cardgen/index.js';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { checksum } from '../../../core/text/normalize.js';
import type { NoteStatus } from '../../../shared/types.js';
import type { DbExecutor } from '../../db/client.js';
import { card, note, noteTag, noteType, serverSyncState } from '../../db/schema.js';
import { SERVER_SYNC_STATE_ID } from '../../db/seq.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';
import { findInvalidMediaReference } from './media-refs.js';
import {
  NOTE_SOURCE_SET,
  NOTE_STATUS_SET,
  cardInsertValues,
  checkFieldValues,
  insertNoteFts,
  normalizeTags,
  requireActiveDeck,
  resolveVersion,
  type RawExecutor,
  type ResolvedVersion
} from './note-rules.js';
import type { AddNoteInput, NoteInputError, PreparedNote } from './types.js';

interface PrepareCaches {
  versionCache: Map<string, ResolvedVersion | null>;
  deckErrors: Map<string, DomainError | null>;
}

type PrepareFailure = { ok: false; error: NoteInputError };
type PrepareStep<T> = { ok: true; value: T } | PrepareFailure;

function inputFailure(index: number, message: string, details: unknown): PrepareFailure {
  return { ok: false, error: { index, code: 'invalid_input', message, details } };
}

function conflictFailure(index: number, message: string, details: unknown): PrepareFailure {
  return { ok: false, error: { index, code: 'conflict', message, details } };
}

function requireActiveDeckCached(
  db: DbExecutor,
  deckId: string,
  cache: PrepareCaches | undefined
): void {
  if (!cache) {
    requireActiveDeck(db, deckId);
    return;
  }
  if (cache.deckErrors.has(deckId)) {
    const cached = cache.deckErrors.get(deckId);
    if (cached) throw cached;
    return;
  }
  try {
    requireActiveDeck(db, deckId);
    cache.deckErrors.set(deckId, null);
  } catch (error) {
    if (error instanceof DomainError) {
      cache.deckErrors.set(deckId, error);
    }
    throw error;
  }
}

function resolveVersionCached(
  db: DbExecutor,
  notetype: string,
  versionId: string | undefined,
  cache: PrepareCaches | undefined
): ResolvedVersion | null {
  if (!cache) {
    return resolveVersion(db, notetype, versionId);
  }
  const key = `${notetype}\u0000${versionId ?? ''}`;
  if (cache.versionCache.has(key)) {
    return cache.versionCache.get(key) ?? null;
  }
  const resolved = resolveVersion(db, notetype, versionId);
  cache.versionCache.set(key, resolved);
  return resolved;
}

function prepareIdentity(
  ctx: ServiceContext,
  input: AddNoteInput,
  index: number
): PrepareStep<{ id: string; deckId: string; notetype: string }> {
  const id = (input.id ?? '').trim() || uuidv7(ctx.now);
  const deckId = (input.deckId ?? '').trim();
  const notetype = (input.notetype ?? '').trim();

  if (deckId.length === 0)
    return inputFailure(index, 'deck_id is required', { reason: 'missing_deck_id' });
  if (notetype.length === 0) {
    return inputFailure(index, 'notetype is required', { reason: 'missing_notetype' });
  }

  const existing = ctx.db.select({ id: note.id }).from(note).where(eq(note.id, id)).get();
  if (existing) {
    return conflictFailure(index, `note "${id}" already exists`, {
      reason: 'note_exists',
      noteId: id
    });
  }
  return { ok: true, value: { id, deckId, notetype } };
}

function validateDeck(
  ctx: ServiceContext,
  deckId: string,
  index: number,
  caches: PrepareCaches | undefined
): PrepareStep<null> {
  try {
    requireActiveDeckCached(ctx.db, deckId, caches);
    return { ok: true, value: null };
  } catch (error) {
    if (error instanceof DomainError) {
      return inputFailure(index, error.message, error.details);
    }
    throw error;
  }
}

function validateVersion(
  ctx: ServiceContext,
  notetype: string,
  input: AddNoteInput,
  index: number,
  caches: PrepareCaches | undefined
): PrepareStep<ResolvedVersion> {
  const version = resolveVersionCached(ctx.db, notetype, input.versionId, caches);
  if (!version) {
    return inputFailure(index, `unknown note type version for "${notetype}"`, {
      reason: 'unknown_version',
      notetype,
      versionId: input.versionId ?? null
    });
  }

  if (input.requireCurrentVersion) {
    const typeRow = ctx.db
      .select({
        currentVersionId: noteType.currentVersionId,
        archivedAt: noteType.archivedAt,
        deletedAt: noteType.deletedAt
      })
      .from(noteType)
      .where(eq(noteType.id, notetype))
      .get();
    if (!typeRow || typeRow.deletedAt !== null) {
      return inputFailure(index, `unknown note type "${notetype}"`, {
        reason: 'unknown_notetype',
        notetype
      });
    }
    if (typeRow.archivedAt !== null) {
      return inputFailure(index, `note type "${notetype}" is archived`, {
        reason: 'archived_notetype',
        notetype
      });
    }
    if (typeRow.currentVersionId !== version.row.id) {
      return conflictFailure(index, `note type "${notetype}" changed`, {
        reason: 'schema_changed',
        notetype,
        current_version_id: typeRow.currentVersionId,
        version_id: version.row.id
      });
    }
  }
  return { ok: true, value: version };
}

function validateFields(
  ctx: ServiceContext,
  version: ResolvedVersion,
  input: AddNoteInput,
  index: number
): PrepareStep<{
  fields: Record<string, string>;
  fieldCheck: ReturnType<typeof checkFieldValues>;
}> {
  const fields = input.fields ?? {};
  const fieldCheck = checkFieldValues(version.definition, fields);
  if (fieldCheck.unknownFields.length > 0 || fieldCheck.nonStringFields.length > 0) {
    return inputFailure(index, 'note contains invalid fields', {
      reason: 'invalid_fields',
      unknownFields: fieldCheck.unknownFields,
      nonStringFields: fieldCheck.nonStringFields
    });
  }

  if (input.validateMedia) {
    const invalidMedia = findInvalidMediaReference(ctx.db, fields);
    if (invalidMedia) {
      return inputFailure(index, 'note contains an invalid media reference', {
        reason: 'invalid_media',
        fieldId: invalidMedia.fieldId,
        reference: invalidMedia.reference
      });
    }
  }
  return { ok: true, value: { fields, fieldCheck } };
}

function validateClassification(
  input: AddNoteInput,
  index: number
): PrepareStep<{ status: NoteStatus; source: PreparedNote['source'] }> {
  const status = (input.status ?? 'active') as NoteStatus;
  if (!NOTE_STATUS_SET.has(status)) {
    return inputFailure(index, `unknown note status "${String(input.status)}"`, {
      reason: 'unknown_status'
    });
  }
  const source = (input.source ?? 'ui') as PreparedNote['source'];
  if (!NOTE_SOURCE_SET.has(source)) {
    return inputFailure(index, `unknown note source "${String(input.source)}"`, {
      reason: 'unknown_source'
    });
  }
  return { ok: true, value: { status, source } };
}

async function buildContent(
  input: AddNoteInput,
  identity: { id: string; notetype: string },
  version: ResolvedVersion,
  fields: Record<string, string>,
  fieldCheck: ReturnType<typeof checkFieldValues>,
  index: number
): Promise<PrepareStep<{ cards: ComputedCard[]; sortText: string; checksum: number }>> {
  if (input.precomputed) {
    const cards = input.precomputed.cards;
    if (cards.length === 0) {
      return inputFailure(index, 'note produces no cards', {
        reason: 'no_cards',
        missingRequired: fieldCheck.missingRequired
      });
    }
    return {
      ok: true,
      value: {
        cards,
        sortText: input.precomputed.sortText,
        checksum: input.precomputed.checksum
      }
    };
  }

  const noteInput = { id: identity.id, notetype: identity.notetype, fields };
  const versionInput = {
    id: version.row.id,
    typeId: version.row.typeId,
    definition: version.definition
  };
  const cards = await computeCards(noteInput, versionInput);
  if (cards.length === 0) {
    return inputFailure(index, 'note produces no cards', {
      reason: 'no_cards',
      missingRequired: fieldCheck.missingRequired
    });
  }
  const sortText = extractSortText(noteInput, versionInput);
  return { ok: true, value: { cards, sortText, checksum: await checksum(sortText) } };
}

async function prepareNote(
  ctx: ServiceContext,
  input: AddNoteInput,
  index: number,
  caches?: PrepareCaches
): Promise<{ ok: true; prepared: PreparedNote } | { ok: false; error: NoteInputError }> {
  const identity = prepareIdentity(ctx, input, index);
  if (!identity.ok) return identity;

  const deckStep = validateDeck(ctx, identity.value.deckId, index, caches);
  if (!deckStep.ok) return deckStep;

  const versionStep = validateVersion(ctx, identity.value.notetype, input, index, caches);
  if (!versionStep.ok) return versionStep;

  const fieldsStep = validateFields(ctx, versionStep.value, input, index);
  if (!fieldsStep.ok) return fieldsStep;

  const classification = validateClassification(input, index);
  if (!classification.ok) return classification;

  const content = await buildContent(
    input,
    identity.value,
    versionStep.value,
    fieldsStep.value.fields,
    fieldsStep.value.fieldCheck,
    index
  );
  if (!content.ok) return content;

  return {
    ok: true,
    prepared: {
      index,
      id: identity.value.id,
      deckId: identity.value.deckId,
      notetype: identity.value.notetype,
      versionId: versionStep.value.row.id,
      fields: fieldsStep.value.fields,
      status: classification.value.status,
      source: classification.value.source,
      sourceRef: input.sourceRef ?? null,
      sortText: content.value.sortText,
      checksum: content.value.checksum,
      cards: content.value.cards,
      tags: normalizeTags(input.tags),
      createdAt: input.createdAt ?? ctx.now,
      updatedAt: input.updatedAt ?? ctx.now,
      deviceId: input.deviceId ?? ctx.deviceId ?? null
    }
  };
}

/**
 * Runs the async validation/cardgen preparation for a batch of notes without
 * writing. Used by `add` and by callers that need one wider transaction (the
 * import runner, D 5절).
 */
export async function prepareAddNotes(
  ctx: ServiceContext,
  inputs: readonly AddNoteInput[]
): Promise<{ prepared: PreparedNote[]; errors: NoteInputError[] }> {
  const prepared: PreparedNote[] = [];
  const errors: NoteInputError[] = [];

  const caches: PrepareCaches = {
    versionCache: new Map(),
    deckErrors: new Map()
  };
  for (const [index, input] of inputs.entries()) {
    const result = await prepareNote(ctx, input, index, caches);
    if (result.ok) {
      prepared.push(result.prepared);
    } else {
      errors.push(result.error);
    }
  }
  return { prepared, errors };
}

/**
 * Inserts already-prepared notes (and their cards, tags and FTS rows) on the
 * caller's transaction executor. The caller owns the enclosing transaction.
 */
export function insertPreparedNotes(
  tx: DbExecutor & RawExecutor,
  ctx: ServiceContext,
  prepared: readonly PreparedNote[]
): void {
  if (prepared.length === 0) {
    return;
  }

  // Allocate the server_seq block in memory and persist the counter once at
  // the end instead of re-reading/updating the singleton for every row/card/tag.
  const state = tx
    .select({ lastSeq: serverSyncState.lastSeq })
    .from(serverSyncState)
    .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
    .get();
  if (!state) {
    throw new Error('server_sync_state is not initialized');
  }
  let lastSeq = state.lastSeq;
  const nextSeq = () => {
    lastSeq += 1;
    return lastSeq;
  };

  for (const item of prepared) {
    tx.insert(note)
      .values({
        id: item.id,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        deletedAt: null,
        deviceId: item.deviceId,
        serverSeq: nextSeq(),
        deckId: item.deckId,
        notetype: item.notetype,
        versionId: item.versionId,
        fields: item.fields,
        sortText: item.sortText,
        checksum: item.checksum,
        status: item.status,
        source: item.source,
        sourceRef: item.sourceRef
      })
      .run();

    for (const computed of item.cards) {
      tx.insert(card)
        .values(cardInsertValues(ctx, nextSeq(), item.id, item.deckId, computed))
        .run();
    }

    for (const tag of item.tags) {
      tx.insert(noteTag)
        .values({
          noteId: item.id,
          tag,
          createdAt: ctx.now,
          updatedAt: ctx.now,
          deletedAt: null,
          deviceId: item.deviceId,
          serverSeq: nextSeq()
        })
        .run();
    }

    // New notes never have an FTS row yet; deleting by UNINDEXED note_id
    // scans the whole FTS5 table and made large imports quadratic.
    insertNoteFts(tx, item.id, item.fields);
  }

  tx.update(serverSyncState)
    .set({ lastSeq })
    .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
    .run();
}
