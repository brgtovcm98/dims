/**
 * Note writes shared by sync push, MCP and import (I 5절 notes).
 *
 * Rules live only here: version lookup, field validation, card confirmation via
 * `core/cardgen`, `note.sort_text`/`checksum`, tag normalization, `card.deck_id`
 * cache updates and the `note_fts` derived index. Web UI writes still go through
 * the local copy + outbox (A 3절).
 */
import { and, eq, isNull } from 'drizzle-orm';
import { isBuiltinNoteTypeId } from '../../../core/notetype/builtins.js';
import type { AddNotesInput } from '../../../shared/schema/mcp.js';
import { card, deck, note, noteTag, settings } from '../../db/schema.js';
import { nextServerSeq } from '../../db/seq.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';
import { record as recordAudit } from '../audit/index.js';
import { insertPreparedNotes, prepareAddNotes } from './prepare.js';
import type {
  AddNoteInput,
  AddNotesResult,
  McpAddNotesResult,
  NoteCardSummary,
  NoteDetail,
  VersionInspection
} from './types.js';

export * from './types.js';
export { prepareAddNotes, insertPreparedNotes } from './prepare.js';
export { update } from './update.js';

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
