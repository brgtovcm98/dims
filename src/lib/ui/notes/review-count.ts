/**
 * Shared AI review pending note calculation (H 2절, J 2·8절).
 *
 * The sidebar / phone bottom tab badge and the note list AI review tab badge
 * both count alive `draft` + `pending_delete` notes. Keep the status set,
 * predicate and indexed count query here so the two call sites cannot drift.
 */
import type { DimsDB } from '../../client/db/dexie.js';
import type { NoteRow } from '../../client/db/tables.js';

export const REVIEW_PENDING_STATUSES = ['draft', 'pending_delete'] as const;
export type ReviewPendingStatus = (typeof REVIEW_PENDING_STATUSES)[number];

export function isReviewStatus(status: string): status is ReviewPendingStatus {
  return status === 'draft' || status === 'pending_delete';
}

/** Notes counted in the AI review badge: alive `draft`/`pending_delete` notes. */
export function isReviewPendingNote(note: Pick<NoteRow, 'deleted_at' | 'status'>): boolean {
  return note.deleted_at === null && isReviewStatus(note.status);
}

/** Count from already-loaded rows (the note list owns its row cache). */
export function countReviewPendingNotesFromRows(
  notes: readonly Pick<NoteRow, 'deleted_at' | 'status'>[]
): number {
  let count = 0;
  for (const note of notes) {
    if (isReviewPendingNote(note)) count += 1;
  }
  return count;
}

/**
 * One indexed count query over the local IndexedDB copy. Excludes deleted
 * notes without materializing rows (5만 장 경로 유지).
 */
export async function countReviewPendingNotes(db: Pick<DimsDB, 'note'>): Promise<number> {
  return db.note
    .where('status')
    .anyOf(...REVIEW_PENDING_STATUSES)
    .filter((note) => note.deleted_at === null)
    .count();
}
