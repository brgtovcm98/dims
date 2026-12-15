/**
 * Note writes shared by sync push, MCP and import (I 5절 notes).
 *
 * Rules live only here: version lookup, field validation, card confirmation via
 * `core/cardgen`, `note.sort_text`/`checksum`, tag normalization, `card.deck_id`
 * cache updates and the `note_fts` derived index. Web UI writes still go through
 * the local copy + outbox (A 3절).
 */
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import {
  computeCards,
  diffCards,
  extractSortText,
  hasFieldValue,
  plainText,
  type ComputedCard
} from '../../../core/cardgen/index.js';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { isBuiltinNoteTypeId } from '../../../core/notetype/builtins.js';
import { checksum, normalizeTag } from '../../../core/text/normalize.js';
import {
  NOTE_SOURCES,
  NOTE_STATUSES,
  type NoteSource,
  type NoteStatus,
  type NoteTypeDefinition
} from '../../../shared/types.js';
import type { DbExecutor } from '../../db/client.js';
import {
  card,
  deck,
  media,
  note,
  noteTag,
  noteType,
  noteTypeVersion,
  serverSyncState,
  settings
} from '../../db/schema.js';
import { SERVER_SYNC_STATE_ID, nextServerSeq } from '../../db/seq.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';
import { record as recordAudit } from '../audit/index.js';
import type { AddNotesInput } from '../../../shared/schema/mcp.js';

export type { NoteSource, NoteStatus } from '../../../shared/types.js';

export interface AddNoteInput {
  /** Omitted for server-generated ids (MCP); sync sends the device UUIDv7. */
  id?: string;
  deckId: string;
  notetype: string;
  /** Built-in types may omit this; it defaults to `<notetype>@1`. */
  versionId?: string;
  fields: Record<string, string>;
  status?: NoteStatus;
  source?: NoteSource;
  sourceRef?: string | null;
  tags?: string[];
  createdAt?: number;
  updatedAt?: number;
  deviceId?: string | null;
  /** MCP add_notes must match the server's current version (E 3절). */
  requireCurrentVersion?: boolean;
  /** MCP paths reject missing or malformed media references. */
  validateMedia?: boolean;
  /** Import runner reuses already computed core/cardgen card data (F4). */
  precomputed?: {
    cards: ComputedCard[];
    sortText: string;
    checksum: number;
  };
}

export interface NoteInputError {
  index: number;
  code: 'invalid_input' | 'conflict';
  message: string;
  details?: unknown;
}

export interface AddedNote {
  index: number;
  id: string;
  cardIds: string[];
}

export interface AddNotesResult {
  notes: AddedNote[];
  errors: NoteInputError[];
}

export interface UpdateNotePatch {
  fields?: Record<string, string>;
  deckId?: string;
  status?: NoteStatus;
  /** New version for D11 "새 버전 적용"; requires `applyVersion: true`. */
  versionId?: string;
  applyVersion?: boolean;
  tags?: string[];
  updatedAt?: number;
  deviceId?: string | null;
}

export type UpdateNoteResult =
  | { status: 'updated'; noteId: string; cardIds: string[] }
  | { status: 'schema_changed'; noteId: string; serverVersionId: string };

export type VersionInspection =
  | { status: 'ok'; versionId: string }
  | { status: 'schema_changed'; serverVersionId: string }
  | { status: 'not_found' };

const NOTE_STATUS_SET: ReadonlySet<string> = new Set(NOTE_STATUSES);
const NOTE_SOURCE_SET: ReadonlySet<string> = new Set(NOTE_SOURCES);

interface RawExecutor {
  run(query: SQL): unknown;
}

type VersionRow = typeof noteTypeVersion.$inferSelect;

interface ResolvedVersion {
  row: VersionRow;
  definition: NoteTypeDefinition;
}

function resolveVersion(
  db: DbExecutor,
  notetype: string,
  versionId: string | undefined
): ResolvedVersion | null {
  const requested =
    versionId !== undefined && versionId.trim().length > 0
      ? versionId.trim()
      : isBuiltinNoteTypeId(notetype)
        ? `${notetype}@1`
        : '';

  if (requested.length === 0) {
    return null;
  }

  const row = db
    .select()
    .from(noteTypeVersion)
    .where(and(eq(noteTypeVersion.typeId, notetype), eq(noteTypeVersion.id, requested)))
    .get();

  return row ? { row, definition: row.definition } : null;
}

function requireActiveDeck(db: DbExecutor, deckId: string): void {
  const row = db.select({ deletedAt: deck.deletedAt }).from(deck).where(eq(deck.id, deckId)).get();
  if (!row || row.deletedAt !== null) {
    throw new DomainError('invalid_input', `unknown or deleted deck "${deckId}"`, {
      reason: 'unknown_deck',
      deckId
    });
  }
}

interface InvalidMediaReference {
  fieldId: string;
  reference: string;
}

function findInvalidMediaReference(
  db: DbExecutor,
  fields: Record<string, string>
): InvalidMediaReference | null {
  const candidates: Array<{ fieldId: string; reference: string; sha: string }> = [];
  for (const [fieldId, value] of Object.entries(fields)) {
    for (const match of value.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
      const target = (match[1] ?? '').trim();
      if (target.startsWith('/media/')) {
        candidates.push({ fieldId, reference: target, sha: target.slice('/media/'.length) });
      }
    }
    for (const match of value.matchAll(/<[^>]+\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      const target = (match[1] ?? '').trim();
      if (target.startsWith('/media/')) {
        candidates.push({ fieldId, reference: target, sha: target.slice('/media/'.length) });
      }
    }
    for (const match of value.matchAll(/\[sound:([^\]]*)\]/gi)) {
      const raw = (match[1] ?? '').trim();
      candidates.push({ fieldId, reference: `[sound:${raw}]`, sha: raw });
    }
  }

  for (const candidate of candidates) {
    if (!/^[0-9a-f]{64}$/.test(candidate.sha)) {
      return { fieldId: candidate.fieldId, reference: candidate.reference };
    }
    const row = db
      .select({ sha256: media.sha256, deletedAt: media.deletedAt })
      .from(media)
      .where(eq(media.sha256, candidate.sha))
      .get();
    if (!row || row.deletedAt !== null) {
      return { fieldId: candidate.fieldId, reference: candidate.reference };
    }
  }
  return null;
}

function checkFieldValues(
  definition: NoteTypeDefinition,
  fields: Record<string, string>
): { unknownFields: string[]; nonStringFields: string[]; missingRequired: string[] } {
  const known = new Set(definition.fields.map((field) => field.id));
  const unknownFields = Object.keys(fields).filter((key) => !known.has(key));
  const nonStringFields = Object.entries(fields)
    .filter(([, value]) => typeof value !== 'string')
    .map(([key]) => key);
  const missingRequired = definition.fields
    .filter((field) => field.required && !hasFieldValue(fields[field.id]))
    .map((field) => field.id);

  return { unknownFields, nonStringFields, missingRequired };
}

function normalizeTags(tags: readonly string[] | undefined): string[] {
  if (!tags) return [];
  const unique = new Set<string>();
  for (const tag of tags) {
    const normalized = normalizeTag(tag);
    if (normalized.length > 0) {
      unique.add(normalized);
    }
  }
  return [...unique];
}

function noteFtsBody(fields: Record<string, string>): string {
  return Object.values(fields)
    .map((value) => plainText(value))
    .filter((value) => value.length > 0)
    .join('\n');
}

function insertNoteFts(
  tx: DbExecutor & RawExecutor,
  noteId: string,
  fields: Record<string, string>
) {
  tx.run(sql`INSERT INTO note_fts (note_id, body) VALUES (${noteId}, ${noteFtsBody(fields)})`);
}

function replaceNoteFts(
  tx: DbExecutor & RawExecutor,
  noteId: string,
  fields: Record<string, string>
) {
  tx.run(sql`DELETE FROM note_fts WHERE note_id = ${noteId}`);
  insertNoteFts(tx, noteId, fields);
}

function cardInsertValues(
  ctx: ServiceContext,
  serverSeq: number,
  noteId: string,
  deckId: string,
  computed: ComputedCard
) {
  return {
    id: computed.id,
    createdAt: ctx.now,
    updatedAt: ctx.now,
    deletedAt: null,
    deviceId: ctx.deviceId ?? null,
    serverSeq,
    noteId,
    templateId: computed.templateId,
    cardOrd: computed.cardOrd,
    deckId,
    state: 0,
    dueAt: ctx.now,
    stability: null,
    stabilityFast: null,
    difficulty: null,
    step: 0,
    reps: 0,
    lapses: 0,
    lastReviewAt: null,
    suspended: false,
    buriedUntil: null,
    modelVersion: 'FSRS-7'
  };
}

export interface PreparedNote {
  index: number;
  id: string;
  deckId: string;
  notetype: string;
  versionId: string;
  fields: Record<string, string>;
  status: NoteStatus;
  source: 'ui' | 'import' | 'mcp';
  sourceRef: string | null;
  sortText: string;
  checksum: number;
  cards: ComputedCard[];
  tags: string[];
  createdAt: number;
  updatedAt: number;
  deviceId: string | null;
}

interface PrepareCaches {
  versionCache: Map<string, ResolvedVersion | null>;
  deckErrors: Map<string, DomainError | null>;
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

async function prepareNote(
  ctx: ServiceContext,
  input: AddNoteInput,
  index: number,
  caches?: PrepareCaches
): Promise<{ ok: true; prepared: PreparedNote } | { ok: false; error: NoteInputError }> {
  const fail = (message: string, details: unknown): { ok: false; error: NoteInputError } => ({
    ok: false,
    error: { index, code: 'invalid_input', message, details }
  });

  const id = (input.id ?? '').trim() || uuidv7(ctx.now);
  const deckId = (input.deckId ?? '').trim();
  const notetype = (input.notetype ?? '').trim();

  if (deckId.length === 0) return fail('deck_id is required', { reason: 'missing_deck_id' });
  if (notetype.length === 0) return fail('notetype is required', { reason: 'missing_notetype' });

  const existing = ctx.db.select({ id: note.id }).from(note).where(eq(note.id, id)).get();
  if (existing) {
    return {
      ok: false,
      error: {
        index,
        code: 'conflict',
        message: `note "${id}" already exists`,
        details: { reason: 'note_exists', noteId: id }
      }
    };
  }

  try {
    requireActiveDeckCached(ctx.db, deckId, caches);
  } catch (error) {
    if (error instanceof DomainError) {
      return fail(error.message, error.details);
    }
    throw error;
  }

  const version = resolveVersionCached(ctx.db, notetype, input.versionId, caches);
  if (!version) {
    return fail(`unknown note type version for "${notetype}"`, {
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
      return fail(`unknown note type "${notetype}"`, { reason: 'unknown_notetype', notetype });
    }
    if (typeRow.archivedAt !== null) {
      return fail(`note type "${notetype}" is archived`, {
        reason: 'archived_notetype',
        notetype
      });
    }
    if (typeRow.currentVersionId !== version.row.id) {
      return {
        ok: false,
        error: {
          index,
          code: 'conflict',
          message: `note type "${notetype}" changed`,
          details: {
            reason: 'schema_changed',
            notetype,
            current_version_id: typeRow.currentVersionId,
            version_id: version.row.id
          }
        }
      };
    }
  }

  const fields = input.fields ?? {};
  const fieldCheck = checkFieldValues(version.definition, fields);
  if (fieldCheck.unknownFields.length > 0 || fieldCheck.nonStringFields.length > 0) {
    return fail('note contains invalid fields', {
      reason: 'invalid_fields',
      unknownFields: fieldCheck.unknownFields,
      nonStringFields: fieldCheck.nonStringFields
    });
  }

  if (input.validateMedia) {
    const invalidMedia = findInvalidMediaReference(ctx.db, fields);
    if (invalidMedia) {
      return fail('note contains an invalid media reference', {
        reason: 'invalid_media',
        fieldId: invalidMedia.fieldId,
        reference: invalidMedia.reference
      });
    }
  }

  const status = (input.status ?? 'active') as NoteStatus;
  if (!NOTE_STATUS_SET.has(status)) {
    return fail(`unknown note status "${String(input.status)}"`, { reason: 'unknown_status' });
  }
  const source = (input.source ?? 'ui') as PreparedNote['source'];
  if (!NOTE_SOURCE_SET.has(source)) {
    return fail(`unknown note source "${String(input.source)}"`, { reason: 'unknown_source' });
  }

  let cards: ComputedCard[];
  let sortText: string;
  let noteChecksum: number;

  if (input.precomputed) {
    cards = input.precomputed.cards;
    if (cards.length === 0) {
      return fail('note produces no cards', {
        reason: 'no_cards',
        missingRequired: fieldCheck.missingRequired
      });
    }
    sortText = input.precomputed.sortText;
    noteChecksum = input.precomputed.checksum;
  } else {
    cards = await computeCards(
      { id, notetype, fields },
      {
        id: version.row.id,
        typeId: version.row.typeId,
        definition: version.definition
      }
    );
    if (cards.length === 0) {
      return fail('note produces no cards', {
        reason: 'no_cards',
        missingRequired: fieldCheck.missingRequired
      });
    }

    sortText = extractSortText(
      { id, notetype, fields },
      { id: version.row.id, typeId: version.row.typeId, definition: version.definition }
    );
    noteChecksum = await checksum(sortText);
  }

  return {
    ok: true,
    prepared: {
      index,
      id,
      deckId,
      notetype,
      versionId: version.row.id,
      fields,
      status,
      source,
      sourceRef: input.sourceRef ?? null,
      sortText,
      checksum: noteChecksum,
      cards,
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

/**
 * Validates every input first; only when all pass does it write them in one
 * transaction (E 3절, D 5절). Errors are reported per input index.
 */
export async function add(
  ctx: ServiceContext,
  inputs: readonly AddNoteInput[]
): Promise<AddNotesResult> {
  const { prepared, errors } = await prepareAddNotes(ctx, inputs);

  if (errors.length > 0) {
    return { notes: [], errors };
  }

  ctx.db.transaction((tx) => {
    insertPreparedNotes(tx, ctx, prepared);
    if (ctx.actor === 'mcp') {
      recordAudit(
        tx,
        { now: ctx.now, actor: 'mcp', tokenId: ctx.tokenId ?? null },
        'mcp_add_notes',
        prepared.map((item) => item.id),
        `added ${prepared.length} notes`
      );
    }
  });

  return {
    notes: prepared.map((item) => ({
      index: item.index,
      id: item.id,
      cardIds: item.cards.map((computed) => computed.id)
    })),
    errors: []
  };
}

export interface McpAddedNote {
  index: number;
  note_id: string;
  card_ids: string[];
}

export interface McpAddNotesResult {
  added: McpAddedNote[];
  errors: NoteInputError[];
  status: 'draft' | 'active';
}

/** MCP `add_notes` (E 3절): current version + media checks, draft policy, all-or-nothing. */
export async function addFromMcp(
  ctx: ServiceContext,
  input: AddNotesInput,
  sourceRef: string | null = null
): Promise<McpAddNotesResult> {
  const settingsRow = ctx.db.select().from(settings).where(eq(settings.id, 'singleton')).get();
  const asDraft = input.activate !== true && (settingsRow?.mcpNotesAsDraft ?? true);
  const status = asDraft ? 'draft' : 'active';
  const result = await add(
    ctx,
    input.notes.map((noteInput) => ({
      deckId: noteInput.deck_id,
      notetype: noteInput.notetype,
      versionId: noteInput.version_id,
      fields: noteInput.fields,
      tags: noteInput.tags,
      status,
      source: 'mcp',
      sourceRef,
      requireCurrentVersion: true,
      validateMedia: true
    }))
  );
  return {
    added: result.notes.map((item) => ({
      index: item.index,
      note_id: item.id,
      card_ids: item.cardIds
    })),
    errors: result.errors,
    status
  };
}

/**
 * Version check used by sync push before applying LWW (F 5절): a note edit
 * against a stale version must be rejected before `updated_at` is compared.
 */
export function inspectNoteVersion(
  ctx: ServiceContext,
  noteId: string,
  clientVersionId: string
): VersionInspection {
  const row = ctx.db
    .select({
      notetype: note.notetype,
      versionId: note.versionId,
      deletedAt: note.deletedAt
    })
    .from(note)
    .where(eq(note.id, noteId))
    .get();

  if (!row || row.deletedAt !== null) {
    return { status: 'not_found' };
  }

  const requested =
    clientVersionId.trim().length > 0
      ? clientVersionId
      : isBuiltinNoteTypeId(row.notetype)
        ? `${row.notetype}@1`
        : clientVersionId;

  if (row.versionId !== requested) {
    return { status: 'schema_changed', serverVersionId: row.versionId };
  }
  return { status: 'ok', versionId: row.versionId };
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

  const versionId = patch.versionId ?? stored.versionId;
  if (versionId !== stored.versionId && !patch.applyVersion) {
    return { status: 'schema_changed', noteId, serverVersionId: stored.versionId };
  }

  const version = resolveVersion(ctx.db, stored.notetype, versionId);
  if (!version) {
    throw new DomainError('invalid_input', `unknown note type version "${versionId}"`, {
      reason: 'unknown_version',
      notetype: stored.notetype,
      versionId
    });
  }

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

  const status = patch.status ?? (stored.status as NoteStatus);
  if (!NOTE_STATUS_SET.has(status)) {
    throw new DomainError('invalid_input', `unknown note status "${String(status)}"`, {
      reason: 'unknown_status'
    });
  }

  const deckId = patch.deckId ?? stored.deckId;
  requireActiveDeck(ctx.db, deckId);

  const computed = await computeCards(
    { id: noteId, notetype: stored.notetype, fields },
    {
      id: version.row.id,
      typeId: version.row.typeId,
      definition: version.definition
    }
  );
  if (computed.length === 0) {
    throw new DomainError('invalid_input', 'note produces no cards', {
      reason: 'no_cards',
      missingRequired: fieldCheck.missingRequired
    });
  }

  const sortText = extractSortText(
    { id: noteId, notetype: stored.notetype, fields },
    {
      id: version.row.id,
      typeId: version.row.typeId,
      definition: version.definition
    }
  );
  const nextChecksum = await checksum(sortText);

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
  const diff = diffCards(existingCards, computed);
  const computedById = new Map(computed.map((item) => [item.id, item]));
  const existingCardById = new Map(existingCards.map((row) => [row.id, row]));
  const tags = patch.tags ? normalizeTags(patch.tags) : null;

  const updatedAt = patch.updatedAt ?? ctx.now;
  const deviceId = patch.deviceId ?? ctx.deviceId ?? stored.deviceId;

  ctx.db.transaction((tx) => {
    tx.update(note)
      .set({
        fields,
        versionId: version.row.id,
        deckId,
        status,
        sortText,
        checksum: nextChecksum,
        updatedAt,
        deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(eq(note.id, noteId))
      .run();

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

    if (tags !== null) {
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

    replaceNoteFts(tx, noteId, fields);

    if (ctx.actor === 'mcp') {
      recordAudit(
        tx,
        { now: ctx.now, actor: 'mcp', tokenId: ctx.tokenId ?? null },
        'mcp_update_note',
        [noteId],
        'note updated'
      );
    }
  });

  return { status: 'updated', noteId, cardIds: computed.map((item) => item.id) };
}

/** MCP `delete_notes`: only marks `pending_delete`; a human confirms later (E 3절). */
export function markPendingDelete(
  ctx: ServiceContext,
  ids: readonly string[]
): { updated: string[]; missing: string[]; unchanged?: string[] } {
  const updated: string[] = [];
  const missing: string[] = [];
  const unchanged: string[] = [];

  ctx.db.transaction((tx) => {
    for (const id of new Set(ids)) {
      const row = tx
        .select({ status: note.status, deletedAt: note.deletedAt })
        .from(note)
        .where(eq(note.id, id))
        .get();

      if (!row || row.deletedAt !== null) {
        missing.push(id);
        continue;
      }
      if (row.status === 'pending_delete') {
        unchanged.push(id);
        continue;
      }

      tx.update(note)
        .set({ status: 'pending_delete', updatedAt: ctx.now, serverSeq: nextServerSeq(tx) })
        .where(eq(note.id, id))
        .run();
      updated.push(id);
    }

    if (ctx.actor === 'mcp' && updated.length > 0) {
      recordAudit(
        tx,
        { now: ctx.now, actor: 'mcp', tokenId: ctx.tokenId ?? null },
        'mcp_delete_notes',
        updated,
        `marked ${updated.length} notes pending_delete`
      );
    }
  });

  return { updated, missing, ...(unchanged.length > 0 ? { unchanged } : {}) };
}

export interface NoteCardSummary {
  id: string;
  note_id: string;
  template_id: string | null;
  card_ord: number;
  deck_id: string;
  state: number;
  due_at: number;
  stability: number | null;
  stability_fast: number | null;
  difficulty: number | null;
  step: number;
  reps: number;
  lapses: number;
  last_review_at: number | null;
  suspended: boolean;
  buried_until: number | null;
  model_version: string;
  created_at: number;
  updated_at: number;
}

export interface NoteDetail {
  id: string;
  deck_id: string;
  group_name: string | null;
  notetype: string;
  version_id: string;
  fields: Record<string, string>;
  sort_text: string;
  status: string;
  source: string;
  source_ref: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  tags: string[];
  cards: NoteCardSummary[];
}

export function getDetail(ctx: ServiceContext, id: string): NoteDetail {
  const row = ctx.db
    .select({ note, deck })
    .from(note)
    .leftJoin(deck, eq(note.deckId, deck.id))
    .where(eq(note.id, id))
    .get();
  if (!row || row.note.deletedAt !== null) {
    throw new DomainError('not_found', `note "${id}" does not exist`);
  }

  const tags = ctx.db
    .select({ tag: noteTag.tag })
    .from(noteTag)
    .where(and(eq(noteTag.noteId, id), isNull(noteTag.deletedAt)))
    .all()
    .map((item) => item.tag);

  const cards = ctx.db
    .select()
    .from(card)
    .where(and(eq(card.noteId, id), isNull(card.deletedAt)))
    .all()
    .map((item): NoteCardSummary => ({
      id: item.id,
      note_id: item.noteId,
      template_id: item.templateId,
      card_ord: item.cardOrd,
      deck_id: item.deckId,
      state: item.state,
      due_at: item.dueAt,
      stability: item.stability,
      stability_fast: item.stabilityFast,
      difficulty: item.difficulty,
      step: item.step,
      reps: item.reps,
      lapses: item.lapses,
      last_review_at: item.lastReviewAt,
      suspended: item.suspended,
      buried_until: item.buriedUntil,
      model_version: item.modelVersion,
      created_at: item.createdAt,
      updated_at: item.updatedAt
    }));

  return {
    id: row.note.id,
    deck_id: row.note.deckId,
    group_name: row.deck?.groupName ?? null,
    notetype: row.note.notetype,
    version_id: row.note.versionId,
    fields: row.note.fields,
    sort_text: row.note.sortText,
    status: row.note.status,
    source: row.note.source,
    source_ref: row.note.sourceRef,
    created_at: row.note.createdAt,
    updated_at: row.note.updatedAt,
    deleted_at: row.note.deletedAt,
    tags,
    cards
  };
}
