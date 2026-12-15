/**
 * Sync handlers for settings, deck, note type, note, note_tag, card and delete
 * operations (F 3~5절, B 4절, I 5절).
 *
 * Notes always win the card-list decision through `core/cardgen`; the client
 * only sends notes, never card creations. Deletes are applied before LWW and
 * cascade through the note/deck scope of B 4절.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { diffCards } from '../../../core/cardgen/index.js';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { builtinNoteType } from '../../../core/notetype/builtins.js';
import { validateNoteTypeDefinition } from '../../../core/notetype/index.js';
import { normalizeGroupName, normalizeTag } from '../../../core/text/normalize.js';
import { plainText } from '../../../core/text/plain.js';
import { nextServerSeq } from '../../db/seq.js';
import { NOTE_SOURCES, NOTE_STATUSES, type NoteTypeDefinition } from '../../../shared/types.js';
import {
  auditLog,
  card,
  deck,
  note,
  noteTag,
  noteType,
  noteTypeVersion,
  settings
} from '../../db/schema.js';
import { cascadeDeleteDeck, cascadeDeleteNote, type SyncExecutor } from './cascade.js';
import type { OpResult, PreparedNote, SyncContext } from './types.js';
import { deckNameKey, incomingWins, type LwwRow } from './util.js';
import { stableJson } from '../notetypes/index.js';
import type {
  CardPayload,
  DeleteNotePayload,
  DeleteNoteTagPayload,
  DeckPayload,
  NotePayload,
  NoteTagPayload,
  NoteTypePayload,
  SettingsPayload
} from '../../../shared/schema/sync.js';

/**
 * Shared tombstone paths for delete ops and upsert payloads that carry
 * `deleted_at` (B 4절, F 5절).
 */
function cascadeAndStampNote(
  tx: SyncExecutor,
  ctx: SyncContext,
  noteId: string,
  deletedAt: number
): void {
  // Cascade first: planCascade skips notes already marked deleted.
  cascadeDeleteNote(tx, noteId, { now: ctx.now, deviceId: ctx.deviceId, deletedAt });
  tx.update(note)
    .set({
      deletedAt,
      updatedAt: ctx.now,
      deviceId: ctx.deviceId,
      serverSeq: nextServerSeq(tx)
    })
    .where(eq(note.id, noteId))
    .run();
}

function cascadeAndStampDeck(
  tx: SyncExecutor,
  ctx: SyncContext,
  deckId: string,
  deletedAt: number
): void {
  tx.update(deck)
    .set({
      deletedAt,
      updatedAt: ctx.now,
      deviceId: ctx.deviceId,
      serverSeq: nextServerSeq(tx)
    })
    .where(eq(deck.id, deckId))
    .run();
  cascadeDeleteDeck(tx, deckId, { now: ctx.now, deviceId: ctx.deviceId, deletedAt });
}

function lwwOf(row: { updatedAt: number; deviceId: string | null }): LwwRow {
  return { updatedAt: row.updatedAt, deviceId: row.deviceId };
}

function insertAudit(
  tx: SyncExecutor,
  ctx: SyncContext,
  actor: 'ui' | 'sync',
  action: string,
  targetIds: string[],
  summary: string
): void {
  tx.insert(auditLog)
    .values({
      id: uuidv7(ctx.now),
      createdAt: ctx.now,
      actor,
      tokenId: null,
      action,
      targetIds,
      summary
    })
    .run();
}

export function handleSettings(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: SettingsPayload
): OpResult {
  const existing = tx.select().from(settings).where(eq(settings.id, 'singleton')).get();
  const incoming = { updatedAt: payload.updated_at, deviceId: ctx.deviceId };
  if (existing && !incomingWins(incoming, lwwOf(existing))) {
    return { status: 'applied' };
  }

  const values = {
    timezone: payload.timezone,
    dayStartHour: payload.day_start_hour,
    theme: payload.theme,
    mcpNotesAsDraft: payload.mcp_notes_as_draft,
    desiredRetention: payload.desired_retention,
    learningSteps: payload.learning_steps,
    relearningSteps: payload.relearning_steps,
    maximumInterval: payload.maximum_interval,
    enableFuzz: payload.enable_fuzz,
    newPerDay: payload.new_per_day,
    reviewsPerDay: payload.reviews_per_day,
    burySiblings: payload.bury_siblings,
    leechThreshold: payload.leech_threshold,
    leechAction: payload.leech_action,
    model: payload.model,
    weights: payload.weights,
    weightsVersion: payload.weights_version,
    updatedAt: payload.updated_at,
    deletedAt: payload.deleted_at ?? null,
    deviceId: ctx.deviceId,
    serverSeq: nextServerSeq(tx)
  };

  if (existing) {
    tx.update(settings).set(values).where(eq(settings.id, 'singleton')).run();
  } else {
    tx.insert(settings)
      .values({ id: 'singleton', createdAt: payload.created_at, ...values })
      .run();
  }

  return { status: 'applied' };
}

export function handleDeckUpsert(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: DeckPayload
): OpResult {
  const existing = tx.select().from(deck).where(eq(deck.id, payload.id)).get();
  if (existing && existing.deletedAt !== null) {
    return { status: 'applied' };
  }
  const incoming = { updatedAt: payload.updated_at, deviceId: ctx.deviceId };
  if (existing && !incomingWins(incoming, lwwOf(existing))) {
    return { status: 'applied' };
  }

  const groupName = normalizeGroupName(payload.group_name);
  let name = payload.name.trim();
  if (name === '') {
    return { status: 'rejected', reason: 'invalid_input' };
  }
  let renamed = false;
  const deletedAt = payload.deleted_at ?? null;

  if (existing && deletedAt !== null) {
    cascadeAndStampDeck(tx, ctx, payload.id, deletedAt);
    return { status: 'applied' };
  }

  if (deletedAt === null) {
    const family = tx
      .select()
      .from(deck)
      .where(
        groupName === null
          ? and(isNull(deck.groupName), isNull(deck.deletedAt))
          : and(eq(deck.groupName, groupName), isNull(deck.deletedAt))
      )
      .all();
    const taken = new Set(
      family
        .filter((row) => row.id !== payload.id)
        .map((row) => deckNameKey(row.groupName, row.name))
    );

    if (taken.has(deckNameKey(groupName, name))) {
      let suffix = 2;
      while (taken.has(deckNameKey(groupName, `${name} (${suffix})`))) {
        suffix += 1;
      }
      name = `${name} (${suffix})`;
      renamed = true;
    }
  }

  const values = {
    groupName,
    name,
    description: payload.description,
    createdAt: payload.created_at,
    updatedAt: payload.updated_at,
    deletedAt,
    deviceId: ctx.deviceId,
    serverSeq: nextServerSeq(tx)
  };

  if (existing) {
    tx.update(deck)
      .set({ ...values, createdAt: existing.createdAt })
      .where(eq(deck.id, payload.id))
      .run();
  } else {
    tx.insert(deck)
      .values({ id: payload.id, ...values })
      .run();
  }

  if (deletedAt !== null) {
    cascadeDeleteDeck(tx, payload.id, { now: ctx.now, deviceId: ctx.deviceId, deletedAt });
    return { status: 'applied' };
  }

  if (renamed) {
    insertAudit(tx, ctx, 'sync', 'deck_name_conflict', [payload.id], `renamed to ${name}`);
    return { status: 'conflict_resolved', renamed_to: name };
  }

  return { status: 'applied' };
}

export function handleNoteTypeUpsert(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NoteTypePayload
): OpResult {
  const version = payload.version ?? payload.note_type_version;
  if (!version) {
    return { status: 'rejected', reason: 'invalid_input' };
  }
  if (version.type_id !== payload.id) {
    return { status: 'rejected', reason: 'invalid_input' };
  }

  // Built-in note types are read-only (same rule as `service/notetypes`):
  // a sync upsert may only repeat the exact built-in definition; any name,
  // definition or pointer change is rejected as `builtin_read_only`.
  const builtin = builtinNoteType(payload.id);
  if (builtin) {
    const same =
      payload.name === builtin.name &&
      version.id === builtin.versionId &&
      stableJson(version.definition) === stableJson(builtin.definition) &&
      (payload.current_version_id ?? version.id) === builtin.versionId;
    return same ? { status: 'applied' } : { status: 'rejected', reason: 'builtin_read_only' };
  }

  const validation = validateNoteTypeDefinition(version.definition as NoteTypeDefinition);
  if (validation.errors.length > 0) {
    return { status: 'rejected', reason: `invalid_definition:${validation.errors[0].code}` };
  }

  const existingVersion = tx
    .select()
    .from(noteTypeVersion)
    .where(eq(noteTypeVersion.id, version.id))
    .get();
  if (existingVersion) {
    // Same-content check with sorted keys, matching `service/notetypes`:
    // a definition that only differs in key order is the same definition.
    const same =
      existingVersion.typeId === version.type_id &&
      stableJson(existingVersion.definition) === stableJson(version.definition);
    if (!same) {
      return {
        status: 'rejected',
        reason: 'version_conflict',
        rejection: { reason: 'version_conflict', serverVersionId: existingVersion.id }
      };
    }
  }

  const existingType = tx.select().from(noteType).where(eq(noteType.id, payload.id)).get();
  // F 5절: a delayed edit never makes a stored (archived) type public again.
  const archivedAt =
    existingType && existingType.archivedAt !== null
      ? existingType.archivedAt
      : (payload.archived_at ?? null);
  // Only a newly created immutable version can move the current pointer.
  // Replayed/metadata-only upserts carry an existing version and must not
  // roll the pointer back (e.g. a stale device renaming after another device
  // saved v2).
  const isNewVersion = !existingVersion;
  const pointerWins =
    existingType !== undefined &&
    isNewVersion &&
    (payload.updated_at > existingType.updatedAt ||
      (payload.updated_at === existingType.updatedAt &&
        version.id > (existingType.currentVersionId ?? '')));
  const metadataWins =
    existingType !== undefined &&
    incomingWins({ updatedAt: payload.updated_at, deviceId: ctx.deviceId }, lwwOf(existingType));

  if (!existingType) {
    tx.insert(noteType)
      .values({
        id: payload.id,
        name: payload.name,
        currentVersionId: null,
        archivedAt,
        createdAt: payload.created_at,
        updatedAt: payload.updated_at,
        deletedAt: payload.deleted_at ?? null,
        deviceId: ctx.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .run();
  }

  if (!existingVersion) {
    tx.insert(noteTypeVersion)
      .values({
        id: version.id,
        typeId: version.type_id,
        parentId: version.parent_id ?? null,
        definition: version.definition as NoteTypeDefinition,
        createdAt: version.created_at,
        deviceId: ctx.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .run();
  }

  if (existingType && (pointerWins || metadataWins)) {
    tx.update(noteType)
      .set({
        name: payload.name,
        currentVersionId: pointerWins ? version.id : existingType.currentVersionId,
        archivedAt,
        updatedAt: payload.updated_at,
        deletedAt: payload.deleted_at ?? null,
        deviceId: ctx.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(eq(noteType.id, payload.id))
      .run();
  } else if (!existingType) {
    tx.update(noteType)
      .set({
        currentVersionId: version.id,
        deviceId: ctx.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(eq(noteType.id, payload.id))
      .run();
  }

  return { status: 'applied' };
}

function noteSearchBody(fields: Record<string, string>): string {
  return Object.values(fields)
    .map((value) => plainText(value))
    .filter((value) => value.trim() !== '')
    .join('\n');
}

export function handleNoteUpsert(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NotePayload,
  prepared: PreparedNote | undefined
): OpResult {
  const existing = tx.select().from(note).where(eq(note.id, payload.id)).get();

  // F 5절 "삭제 우선": a later edit never revives a deleted note.
  if (existing && existing.deletedAt !== null) {
    return { status: 'applied' };
  }

  // D 1절 / F 5절: a note's notetype never changes after creation.
  if (existing && existing.notetype !== payload.notetype) {
    return { status: 'rejected', reason: 'invalid_input' };
  }

  // F 5절: version mismatch is checked before LWW.
  if (existing && existing.versionId !== payload.version_id) {
    if (payload.original_version_id !== existing.versionId) {
      return {
        status: 'rejected',
        reason: 'schema_changed',
        rejection: {
          reason: 'schema_changed',
          noteId: payload.id,
          serverVersionId: existing.versionId
        }
      };
    }
  }

  const versionRow = tx
    .select()
    .from(noteTypeVersion)
    .where(
      and(eq(noteTypeVersion.typeId, payload.notetype), eq(noteTypeVersion.id, payload.version_id))
    )
    .get();
  if (!versionRow) {
    return { status: 'rejected', reason: 'schema_missing' };
  }

  const deckRow = tx.select().from(deck).where(eq(deck.id, payload.deck_id)).get();
  if (!deckRow || deckRow.deletedAt !== null) {
    return { status: 'rejected', reason: 'deck_missing' };
  }

  if (
    !(NOTE_STATUSES as readonly string[]).includes(payload.status) ||
    !(NOTE_SOURCES as readonly string[]).includes(payload.source)
  ) {
    return { status: 'rejected', reason: 'invalid_input' };
  }

  const incoming = { updatedAt: payload.updated_at, deviceId: ctx.deviceId };
  if (existing && !incomingWins(incoming, lwwOf(existing))) {
    return { status: 'applied' };
  }

  const deletedAt = payload.deleted_at ?? null;
  if (deletedAt !== null) {
    if (existing) {
      cascadeAndStampNote(tx, ctx, payload.id, deletedAt);
    } else {
      tx.insert(note)
        .values({
          id: payload.id,
          deckId: payload.deck_id,
          notetype: payload.notetype,
          versionId: payload.version_id,
          fields: payload.fields,
          sortText: prepared?.sortText ?? '',
          checksum: prepared?.checksum ?? 0,
          status: payload.status,
          source: payload.source,
          sourceRef: payload.source_ref ?? null,
          createdAt: payload.created_at,
          updatedAt: payload.updated_at,
          deletedAt: null,
          deviceId: ctx.deviceId,
          serverSeq: nextServerSeq(tx)
        })
        .run();
      cascadeAndStampNote(tx, ctx, payload.id, deletedAt);
    }
    return { status: 'applied' };
  }

  if (!prepared) {
    return { status: 'rejected', reason: 'cardgen_failed' };
  }

  const values = {
    deckId: payload.deck_id,
    notetype: payload.notetype,
    versionId: payload.version_id,
    fields: payload.fields,
    sortText: prepared.sortText,
    checksum: prepared.checksum,
    status: payload.status,
    source: payload.source,
    sourceRef: payload.source_ref ?? null,
    createdAt: payload.created_at,
    updatedAt: payload.updated_at,
    deletedAt: null,
    deviceId: ctx.deviceId,
    serverSeq: nextServerSeq(tx)
  };

  if (existing) {
    tx.update(note)
      .set({ ...values, createdAt: existing.createdAt })
      .where(eq(note.id, payload.id))
      .run();
  } else {
    tx.insert(note)
      .values({ id: payload.id, ...values })
      .run();
  }

  const settingsRow = tx.select().from(settings).get();
  const modelVersion = settingsRow?.model ?? 'FSRS-7';

  const existingCards = tx
    .select({
      id: card.id,
      deletedAt: card.deletedAt,
      deckId: card.deckId,
      templateId: card.templateId,
      cardOrd: card.cardOrd
    })
    .from(card)
    .where(eq(card.noteId, payload.id))
    .all();
  const diff = diffCards(
    existingCards,
    prepared.cards.map((computed) => ({
      id: computed.id,
      templateId: computed.templateId,
      cardOrd: computed.cardOrd
    }))
  );

  const computedById = new Map(prepared.cards.map((computed) => [computed.id, computed]));
  const existingCardById = new Map(existingCards.map((row) => [row.id, row]));

  for (const id of diff.create) {
    const computed = computedById.get(id);
    if (!computed) continue;
    tx.insert(card)
      .values({
        id,
        noteId: payload.id,
        templateId: computed.templateId,
        cardOrd: computed.cardOrd,
        deckId: payload.deck_id,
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
        modelVersion,
        createdAt: ctx.now,
        updatedAt: ctx.now,
        deletedAt: null,
        deviceId: ctx.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .run();
  }

  for (const id of diff.revive) {
    const computed = computedById.get(id);
    if (!computed) continue;
    tx.update(card)
      .set({
        deletedAt: null,
        deckId: payload.deck_id,
        templateId: computed.templateId,
        cardOrd: computed.cardOrd,
        updatedAt: ctx.now,
        deviceId: ctx.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(eq(card.id, id))
      .run();
  }

  for (const id of diff.softDelete) {
    tx.update(card)
      .set({
        deletedAt: ctx.now,
        updatedAt: ctx.now,
        deviceId: ctx.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(eq(card.id, id))
      .run();
  }

  // Kept cards retain their schedule and review history, but version changes
  // can reorder templates (`card_ord`) and deck moves update the cached
  // `card.deck_id` (same rule as `service/notes`).
  for (const id of diff.keep) {
    const computed = computedById.get(id);
    const existingCard = existingCardById.get(id);
    if (!computed || !existingCard) continue;
    if (
      existingCard.deckId !== payload.deck_id ||
      existingCard.templateId !== computed.templateId ||
      existingCard.cardOrd !== computed.cardOrd
    ) {
      tx.update(card)
        .set({
          deckId: payload.deck_id,
          templateId: computed.templateId,
          cardOrd: computed.cardOrd,
          updatedAt: ctx.now,
          deviceId: ctx.deviceId,
          serverSeq: nextServerSeq(tx)
        })
        .where(eq(card.id, id))
        .run();
    }
  }

  tx.run(sql`DELETE FROM note_fts WHERE note_id = ${payload.id}`);
  tx.run(
    sql`INSERT INTO note_fts (note_id, body) VALUES (${payload.id}, ${noteSearchBody(payload.fields)})`
  );

  return { status: 'applied', card_ids: prepared.cards.map((computed) => computed.id) };
}

export function handleNoteTagUpsert(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NoteTagPayload
): OpResult {
  const tag = normalizeTag(payload.tag);
  if (tag === '') {
    return { status: 'rejected', reason: 'invalid_input' };
  }
  const noteRow = tx.select().from(note).where(eq(note.id, payload.note_id)).get();
  if (!noteRow || noteRow.deletedAt !== null) {
    return { status: 'applied' };
  }

  const existing = tx
    .select()
    .from(noteTag)
    .where(and(eq(noteTag.noteId, payload.note_id), eq(noteTag.tag, tag)))
    .get();
  const incoming = { updatedAt: payload.updated_at, deviceId: ctx.deviceId };
  if (existing && !incomingWins(incoming, lwwOf(existing))) {
    return { status: 'applied' };
  }

  const values = {
    createdAt: payload.created_at,
    updatedAt: payload.updated_at,
    deletedAt: payload.deleted_at ?? null,
    deviceId: ctx.deviceId,
    serverSeq: nextServerSeq(tx)
  };

  if (existing) {
    tx.update(noteTag)
      .set({ ...values, createdAt: existing.createdAt })
      .where(and(eq(noteTag.noteId, payload.note_id), eq(noteTag.tag, tag)))
      .run();
  } else {
    tx.insert(noteTag)
      .values({ noteId: payload.note_id, tag, ...values })
      .run();
  }

  return { status: 'applied' };
}

export function handleCardUpsert(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: CardPayload
): OpResult {
  const existing = tx.select().from(card).where(eq(card.id, payload.id)).get();
  if (!existing || existing.deletedAt !== null) {
    return { status: 'rejected', reason: 'card_missing' };
  }

  const incoming = { updatedAt: payload.updated_at, deviceId: ctx.deviceId };
  if (!incomingWins(incoming, lwwOf(existing))) {
    return { status: 'applied' };
  }

  // F 3절: card upserts carry only the manual columns; schedule columns are
  // always server-owned.
  tx.update(card)
    .set({
      suspended: payload.suspended,
      buriedUntil: payload.buried_until ?? null,
      updatedAt: payload.updated_at,
      deviceId: ctx.deviceId,
      serverSeq: nextServerSeq(tx)
    })
    .where(eq(card.id, payload.id))
    .run();

  return { status: 'applied' };
}

export function handleDeleteNoteTag(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: DeleteNoteTagPayload
): OpResult {
  const tag = normalizeTag(payload.tag);
  if (tag === '') {
    return { status: 'rejected', reason: 'invalid_input' };
  }
  const existing = tx
    .select()
    .from(noteTag)
    .where(and(eq(noteTag.noteId, payload.note_id), eq(noteTag.tag, tag)))
    .get();
  if (!existing) {
    return { status: 'applied' };
  }

  const updatedAt = payload.updated_at ?? ctx.now;
  const incoming = { updatedAt, deviceId: ctx.deviceId };
  if (!incomingWins(incoming, lwwOf(existing))) {
    return { status: 'applied' };
  }

  tx.update(noteTag)
    .set({
      deletedAt: payload.deleted_at ?? updatedAt,
      updatedAt,
      deviceId: ctx.deviceId,
      serverSeq: nextServerSeq(tx)
    })
    .where(and(eq(noteTag.noteId, payload.note_id), eq(noteTag.tag, tag)))
    .run();

  return { status: 'applied' };
}

export function handleDeleteNote(
  tx: SyncExecutor,
  ctx: SyncContext,
  noteId: string,
  payload: DeleteNotePayload
): OpResult {
  const existing = tx.select().from(note).where(eq(note.id, noteId)).get();
  if (!existing || existing.deletedAt !== null) {
    return { status: 'applied' };
  }

  const deletedAt = payload.deleted_at ?? payload.updated_at ?? ctx.now;

  // The cascade must run while the note row is still active: `planCascade`
  // skips already-deleted notes, and the note stamp would hide its cards and
  // tags from the plan.
  cascadeAndStampNote(tx, ctx, noteId, deletedAt);

  // E 5절 / I 12절: deleting a pending_delete note is a human confirmation.
  if (existing.status === 'pending_delete') {
    insertAudit(tx, ctx, 'ui', 'note_delete_confirmed', [noteId], 'pending_delete confirmed');
  }

  return { status: 'applied' };
}

export function handleDeleteDeck(
  tx: SyncExecutor,
  ctx: SyncContext,
  deckId: string,
  payload: DeleteNotePayload
): OpResult {
  const existing = tx.select().from(deck).where(eq(deck.id, deckId)).get();
  if (!existing || existing.deletedAt !== null) {
    return { status: 'applied' };
  }

  const deletedAt = payload.deleted_at ?? payload.updated_at ?? ctx.now;
  cascadeAndStampDeck(tx, ctx, deckId, deletedAt);
  return { status: 'applied' };
}
