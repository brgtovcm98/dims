/**
 * Sync handlers for settings, deck, note type, note, note_tag, card and delete
 * operations (F 3~5절, B 4절, I 5절).
 *
 * Notes always win the card-list decision through `core/cardgen`; the client
 * only sends notes, never card creations. Deletes are applied before LWW and
 * cascade through the note/deck scope of B 4절.
 */
import { and, eq } from 'drizzle-orm';
import { normalizeTag } from '../../../core/text/normalize.js';
import { nextServerSeq } from '../../db/seq.js';
import { card, deck, note, noteTag, settings } from '../../db/schema.js';
import type { SyncExecutor } from './cascade.js';
import { cascadeAndStampDeck, cascadeAndStampNote, insertAudit, lwwOf } from './entity-shared.js';
import type { OpResult, SyncContext } from './types.js';
import { incomingWins } from './util.js';
import type {
  CardPayload,
  DeleteNotePayload,
  DeleteNoteTagPayload,
  NoteTagPayload,
  SettingsPayload
} from '../../../shared/schema/sync.js';

export { handleDeckUpsert } from './deck-upsert.js';
export { handleNoteTypeUpsert } from './note-type-upsert.js';
export { handleNoteUpsert } from './note-upsert.js';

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
