/**
 * Merges legacy duplicate local review_log/review_undo rows after a pull
 * (F 4·5절).
 *
 * Older syncs omitted `device_seq` on the pulled review_log wire and generated
 * a fresh server id, so the device kept both its local row (server_seq 0) and
 * the server row. Undo rows had the same duplicate shape. This only touches
 * the local IndexedDB copy; server review_log/review_undo remain append-only.
 * `review_undo.review_id` and pending undo outbox payloads are remapped to the
 * surviving server row id.
 */
import type { DimsDB } from '../db/dexie.js';
import type { ReviewLogRow, ReviewUndoRow } from '../db/tables.js';

export interface ReviewMergeResult {
  mergedLogs: number;
  mergedUndos: number;
  /** Tables actually modified in the local copy (for the sync bus). */
  changedTables: string[];
}

function sameBuriedIds(left: unknown, right: unknown): boolean {
  const a = Array.isArray(left) ? left : [];
  const b = Array.isArray(right) ? right : [];
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameReviewPayload(left: ReviewLogRow, right: ReviewLogRow): boolean {
  return (
    left.card_id === right.card_id &&
    left.kind === right.kind &&
    left.rating === right.rating &&
    left.review_time === right.review_time &&
    left.state_before === right.state_before &&
    left.due_before === right.due_before &&
    left.last_review_before === right.last_review_before &&
    left.stability_before === right.stability_before &&
    left.stability_fast_before === right.stability_fast_before &&
    left.difficulty_before === right.difficulty_before &&
    left.step_before === right.step_before &&
    left.reps_before === right.reps_before &&
    left.lapses_before === right.lapses_before &&
    left.duration_ms === right.duration_ms &&
    sameBuriedIds(left.buried_card_ids, right.buried_card_ids)
  );
}

function sameDevice(serverDeviceId: string, localDeviceId: string): boolean {
  return serverDeviceId === localDeviceId || localDeviceId === 'local-device';
}

export async function mergeDuplicateLocalReviewData(db: DimsDB): Promise<ReviewMergeResult> {
  let changedLog = false;
  let changedUndo = false;
  let changedOutbox = false;
  let mergedLogs = 0;
  let mergedUndos = 0;

  // Pull pages run on every sync; avoid scanning the whole review_log table.
  // Query only temporary local rows (server_seq === 0) and, only when any
  // exist, the candidate server rows for those card ids.
  const localRows = await db.review_log.where('server_seq').equals(0).toArray();
  if (localRows.length > 0) {
    const cardIds = [...new Set(localRows.map((row) => row.card_id))];
    const serverRows = (await db.review_log.where('card_id').anyOf(cardIds).toArray()).filter(
      (row) => row.server_seq > 0
    );
    if (serverRows.length > 0) {
      const usedServerIds = new Set<string>();
      const remap = new Map<string, string>();

      for (const local of localRows) {
        let match = serverRows.find((server) => {
          if (usedServerIds.has(server.id)) return false;
          const serverSeq = (server as Partial<ReviewLogRow>).device_seq;
          return (
            server.device_id === local.device_id &&
            typeof serverSeq === 'number' &&
            serverSeq === local.device_seq
          );
        });
        if (!match) {
          // Legacy pulled rows lack `device_seq`; match the same payload from
          // the same device (or a pre-login local fallback) one-to-one.
          match = serverRows.find((server) => {
            if (usedServerIds.has(server.id)) return false;
            if (!sameDevice(server.device_id, local.device_id)) return false;
            return sameReviewPayload(server, local);
          });
        }
        if (!match) continue;

        usedServerIds.add(match.id);
        remap.set(local.id, match.id);
        if (typeof (match as Partial<ReviewLogRow>).device_seq !== 'number') {
          await db.review_log.put({ ...match, device_seq: local.device_seq });
          changedLog = true;
        }
      }

      if (remap.size > 0) {
        for (const undo of await db.review_undo.toArray()) {
          const nextReviewId = remap.get(undo.review_id);
          if (nextReviewId !== undefined) {
            await db.review_undo.put({ ...undo, review_id: nextReviewId });
            changedUndo = true;
          }
        }

        for (const op of await db.outbox.toArray()) {
          if (op.kind !== 'undo' || typeof op.payload.review_id !== 'string') continue;
          const nextReviewId = remap.get(op.payload.review_id);
          if (nextReviewId === undefined) continue;
          await db.outbox.put({
            ...op,
            payload: { ...op.payload, review_id: nextReviewId }
          });
          changedOutbox = true;
        }

        for (const localId of remap.keys()) {
          await db.review_log.delete(localId);
          changedLog = true;
          mergedLogs += 1;
        }
      }
    }
  }

  // Legacy duplicate review_undo rows: local temporary row (server_seq 0) +
  // pulled server row (server_seq > 0) for the same review/device operation.
  // Keep the server row and delete only the local temporary copy.
  const localUndos = await db.review_undo.where('server_seq').equals(0).toArray();
  if (localUndos.length > 0) {
    const reviewIds = [...new Set(localUndos.map((row) => row.review_id))];
    const serverUndos = (await db.review_undo.where('review_id').anyOf(reviewIds).toArray()).filter(
      (row) => row.server_seq > 0
    );

    if (serverUndos.length > 0) {
      const usedServerIds = new Set<string>();
      for (const local of localUndos) {
        const serverSeq = (local as Partial<ReviewUndoRow>).device_seq;
        let match = serverUndos.find((server) => {
          if (usedServerIds.has(server.id)) return false;
          const remoteSeq = (server as Partial<ReviewUndoRow>).device_seq;
          return (
            server.review_id === local.review_id &&
            server.device_id === local.device_id &&
            typeof serverSeq === 'number' &&
            typeof remoteSeq === 'number' &&
            remoteSeq === serverSeq
          );
        });
        if (!match) {
          match = serverUndos.find((server) => {
            if (usedServerIds.has(server.id)) return false;
            return (
              server.review_id === local.review_id &&
              sameDevice(server.device_id, local.device_id) &&
              server.created_at === local.created_at
            );
          });
        }
        if (!match) {
          // Old pulled undo rows may lack device_seq and carry server receive
          // time as created_at; match the single remaining server undo for the
          // same review from this device.
          match = serverUndos.find((server) => {
            if (usedServerIds.has(server.id)) return false;
            return (
              server.review_id === local.review_id && sameDevice(server.device_id, local.device_id)
            );
          });
        }
        if (!match) continue;

        usedServerIds.add(match.id);
        if (typeof (match as Partial<ReviewUndoRow>).device_seq !== 'number') {
          await db.review_undo.put({ ...match, device_seq: local.device_seq });
        }
        await db.review_undo.delete(local.id);
        changedUndo = true;
        mergedUndos += 1;
      }
    }
  }

  const changedTables: string[] = [];
  if (changedLog) changedTables.push('review_log');
  if (changedUndo) changedTables.push('review_undo');
  if (changedOutbox) changedTables.push('outbox');
  return { mergedLogs, mergedUndos, changedTables };
}

/** Backwards-compatible helper: returns the number of merged review_log rows. */
export async function mergeDuplicateLocalReviewLogs(db: DimsDB): Promise<number> {
  return (await mergeDuplicateLocalReviewData(db)).mergedLogs;
}
