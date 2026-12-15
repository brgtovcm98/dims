/**
 * Human AI-review transitions (H P04, E 2·3·5절, I 5절 review).
 *
 * `draft` notes become active or are rejected (soft deleted); `pending_delete`
 * notes are confirmed (soft deleted + audit) or cancelled back to active.
 * Every row change bumps `server_seq` so the next pull reaches devices.
 */
import { eq } from 'drizzle-orm';
import { note } from '../../db/schema.js';
import { nextServerSeq } from '../../db/seq.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';
import { cascadeDeleteNote } from '../sync/cascade.js';
import { record as recordAudit } from '../audit/index.js';

export type ReviewStatus = 'active' | 'draft' | 'pending_delete';

export interface ReviewResult {
  id: string;
  status: ReviewStatus;
  deleted_at: number | null;
}

function requireNote(ctx: ServiceContext, id: string) {
  const row = ctx.db.select().from(note).where(eq(note.id, id)).get();
  if (!row || row.deletedAt !== null) {
    throw new DomainError('not_found', `note "${id}" does not exist`);
  }
  return row;
}

function requireStatus(
  row: typeof note.$inferSelect,
  expected: ReviewStatus,
  reason: string
): void {
  if (row.status !== expected) {
    throw new DomainError('conflict', `note "${row.id}" is not ${expected}`, {
      reason,
      status: row.status
    });
  }
}

export function approveDraft(ctx: ServiceContext, id: string): ReviewResult {
  const row = requireNote(ctx, id);
  requireStatus(row, 'draft', 'not_draft');

  ctx.db.transaction((tx) => {
    tx.update(note)
      .set({ status: 'active', updatedAt: ctx.now, serverSeq: nextServerSeq(tx) })
      .where(eq(note.id, id))
      .run();
  });
  return { id, status: 'active', deleted_at: null };
}

export function cancelPendingDelete(ctx: ServiceContext, id: string): ReviewResult {
  const row = requireNote(ctx, id);
  requireStatus(row, 'pending_delete', 'not_pending_delete');

  ctx.db.transaction((tx) => {
    tx.update(note)
      .set({ status: 'active', updatedAt: ctx.now, serverSeq: nextServerSeq(tx) })
      .where(eq(note.id, id))
      .run();
  });
  return { id, status: 'active', deleted_at: null };
}

function softDeleteNote(
  ctx: ServiceContext,
  row: typeof note.$inferSelect,
  options: { audit: boolean }
): ReviewResult {
  const deletedAt = ctx.now;
  const deviceId = ctx.deviceId ?? row.deviceId ?? null;

  ctx.db.transaction((tx) => {
    cascadeDeleteNote(tx, row.id, { now: ctx.now, deviceId, deletedAt });
    tx.update(note)
      .set({
        deletedAt,
        updatedAt: ctx.now,
        deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(eq(note.id, row.id))
      .run();

    if (options.audit) {
      recordAudit(
        tx,
        { now: ctx.now, actor: 'ui', tokenId: null },
        'note_delete_confirmed',
        [row.id],
        'pending_delete confirmed'
      );
    }
  });

  return {
    id: row.id,
    status: row.status as ReviewStatus,
    deleted_at: deletedAt
  };
}

export function rejectDraft(ctx: ServiceContext, id: string): ReviewResult {
  const row = requireNote(ctx, id);
  requireStatus(row, 'draft', 'not_draft');
  return softDeleteNote(ctx, row, { audit: false });
}

export function confirmPendingDelete(ctx: ServiceContext, id: string): ReviewResult {
  const row = requireNote(ctx, id);
  requireStatus(row, 'pending_delete', 'not_pending_delete');
  return softDeleteNote(ctx, row, { audit: true });
}
