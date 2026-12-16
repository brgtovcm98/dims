/** Shared helpers for sync entity upsert/delete handlers (F 5절, B 4절). */
import { eq } from 'drizzle-orm';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { nextServerSeq } from '../../db/seq.js';
import { auditLog, deck, note } from '../../db/schema.js';
import { cascadeDeleteDeck, cascadeDeleteNote, type SyncExecutor } from './cascade.js';
import type { SyncContext } from './types.js';
import type { LwwRow } from './util.js';

/**
 * Shared tombstone paths for delete ops and upsert payloads that carry
 * `deleted_at` (B 4절, F 5절).
 */
export function cascadeAndStampNote(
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

export function cascadeAndStampDeck(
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

export function lwwOf(row: { updatedAt: number; deviceId: string | null }): LwwRow {
  return { updatedAt: row.updatedAt, deviceId: row.deviceId };
}

export function insertAudit(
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
