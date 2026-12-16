/** Sync `upsert note` handler (F 5절, B 4절, D 1절). */
import { and, eq, sql } from 'drizzle-orm';
import { diffCards } from '../../../core/cardgen/index.js';
import { plainText } from '../../../core/text/plain.js';
import { NOTE_SOURCES, NOTE_STATUSES } from '../../../shared/types.js';
import type { NotePayload } from '../../../shared/schema/sync.js';
import { nextServerSeq } from '../../db/seq.js';
import { card, deck, note, noteTypeVersion, settings } from '../../db/schema.js';
import type { SyncExecutor } from './cascade.js';
import { cascadeAndStampNote, lwwOf } from './entity-shared.js';
import type { OpResult, PreparedNote, SyncContext } from './types.js';
import { incomingWins } from './util.js';

type ExistingNote = typeof note.$inferSelect;

function noteSearchBody(fields: Record<string, string>): string {
  return Object.values(fields)
    .map((value) => plainText(value))
    .filter((value) => value.trim() !== '')
    .join('\n');
}

function validateExistingNote(
  tx: SyncExecutor,
  payload: NotePayload
): { existing: ExistingNote | undefined } | { result: OpResult } {
  const existing = tx.select().from(note).where(eq(note.id, payload.id)).get();

  // F 5절 "삭제 우선": a later edit never revives a deleted note.
  if (existing && existing.deletedAt !== null) {
    return { result: { status: 'applied' } };
  }

  // D 1절 / F 5절: a note's notetype never changes after creation.
  if (existing && existing.notetype !== payload.notetype) {
    return { result: { status: 'rejected', reason: 'invalid_input' } };
  }

  // F 5절: version mismatch is checked before LWW.
  if (existing && existing.versionId !== payload.version_id) {
    if (payload.original_version_id !== existing.versionId) {
      return {
        result: {
          status: 'rejected',
          reason: 'schema_changed',
          rejection: {
            reason: 'schema_changed',
            noteId: payload.id,
            serverVersionId: existing.versionId
          }
        }
      };
    }
  }
  return { existing };
}

function validateNoteReferences(tx: SyncExecutor, payload: NotePayload): OpResult | null {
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
  return null;
}

function insertDeletedNote(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NotePayload,
  prepared: PreparedNote | undefined
): void {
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
}

function applyDeletedNoteUpsert(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NotePayload,
  existing: ExistingNote | undefined,
  prepared: PreparedNote | undefined,
  deletedAt: number
): void {
  if (existing) {
    cascadeAndStampNote(tx, ctx, payload.id, deletedAt);
  } else {
    insertDeletedNote(tx, ctx, payload, prepared);
    cascadeAndStampNote(tx, ctx, payload.id, deletedAt);
  }
}

function writeActiveNoteRow(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NotePayload,
  existing: ExistingNote | undefined,
  prepared: PreparedNote
): void {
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
}

function resolveModelVersion(tx: SyncExecutor): string {
  const settingsRow = tx.select().from(settings).get();
  return settingsRow?.model ?? 'FSRS-7';
}

interface NoteCardChanges {
  diff: ReturnType<typeof diffCards>;
  computedById: Map<string, PreparedNote['cards'][number]>;
  existingCardById: Map<
    string,
    {
      id: string;
      deletedAt: number | null;
      deckId: string;
      templateId: string | null;
      cardOrd: number;
    }
  >;
}

function loadCardChanges(
  tx: SyncExecutor,
  noteId: string,
  prepared: PreparedNote
): NoteCardChanges {
  const existingCards = tx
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
  const diff = diffCards(
    existingCards,
    prepared.cards.map((computed) => ({
      id: computed.id,
      templateId: computed.templateId,
      cardOrd: computed.cardOrd
    }))
  );
  return {
    diff,
    computedById: new Map(prepared.cards.map((computed) => [computed.id, computed])),
    existingCardById: new Map(existingCards.map((row) => [row.id, row]))
  };
}

function createMissingCards(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NotePayload,
  modelVersion: string,
  changes: NoteCardChanges
): void {
  for (const id of changes.diff.create) {
    const computed = changes.computedById.get(id);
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
}

function reviveCards(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NotePayload,
  changes: NoteCardChanges
): void {
  for (const id of changes.diff.revive) {
    const computed = changes.computedById.get(id);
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
}

function softDeleteCards(tx: SyncExecutor, ctx: SyncContext, changes: NoteCardChanges): void {
  for (const id of changes.diff.softDelete) {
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
}

function updateKeptCards(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NotePayload,
  changes: NoteCardChanges
): void {
  // Kept cards retain their schedule and review history, but version changes
  // can reorder templates (`card_ord`) and deck moves update the cached
  // `card.deck_id` (same rule as `service/notes`).
  for (const id of changes.diff.keep) {
    const computed = changes.computedById.get(id);
    const existingCard = changes.existingCardById.get(id);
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
}

function applyCardChanges(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NotePayload,
  prepared: PreparedNote
): void {
  const modelVersion = resolveModelVersion(tx);
  const changes = loadCardChanges(tx, payload.id, prepared);
  createMissingCards(tx, ctx, payload, modelVersion, changes);
  reviveCards(tx, ctx, payload, changes);
  softDeleteCards(tx, ctx, changes);
  updateKeptCards(tx, ctx, payload, changes);
}

function replaceNoteSearchIndex(
  tx: SyncExecutor,
  noteId: string,
  fields: Record<string, string>
): void {
  tx.run(sql`DELETE FROM note_fts WHERE note_id = ${noteId}`);
  tx.run(sql`INSERT INTO note_fts (note_id, body) VALUES (${noteId}, ${noteSearchBody(fields)})`);
}

export function handleNoteUpsert(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NotePayload,
  prepared: PreparedNote | undefined
): OpResult {
  const existingCheck = validateExistingNote(tx, payload);
  if ('result' in existingCheck) return existingCheck.result;
  const { existing } = existingCheck;

  const referenceError = validateNoteReferences(tx, payload);
  if (referenceError) return referenceError;

  const incoming = { updatedAt: payload.updated_at, deviceId: ctx.deviceId };
  if (existing && !incomingWins(incoming, lwwOf(existing))) {
    return { status: 'applied' };
  }

  const deletedAt = payload.deleted_at ?? null;
  if (deletedAt !== null) {
    applyDeletedNoteUpsert(tx, ctx, payload, existing, prepared, deletedAt);
    return { status: 'applied' };
  }

  if (!prepared) {
    return { status: 'rejected', reason: 'cardgen_failed' };
  }

  writeActiveNoteRow(tx, ctx, payload, existing, prepared);
  applyCardChanges(tx, ctx, payload, prepared);
  replaceNoteSearchIndex(tx, payload.id, payload.fields);

  return { status: 'applied', card_ids: prepared.cards.map((computed) => computed.id) };
}
