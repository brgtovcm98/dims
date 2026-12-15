/**
 * Fills protocol 3 ids on legacy outbox ops queued before the upgrade (F 4절).
 *
 * Old review/reset/undo ops had no payload id because the server generated the
 * review_log/review_undo id itself. The local rows already carry the device
 * UUID, so fill it right before push; an undo that references a review in the
 * same outbox then matches the server row when protocol 3 preserves that id.
 */
import type { DimsDB } from '../db/dexie.js';
import type { OutboxRow } from '../db/tables.js';

function hasId(payload: Record<string, unknown>): boolean {
  return typeof payload.id === 'string' && payload.id.length > 0;
}

export async function hydrateLegacyOutboxIds(
  db: DimsDB,
  ops: readonly OutboxRow[]
): Promise<OutboxRow[]> {
  const needs = ops.filter(
    (op) =>
      (op.kind === 'review' || op.kind === 'reset' || op.kind === 'undo') && !hasId(op.payload)
  );
  if (needs.length === 0) return [...ops];

  const cardIds = new Set<string>();
  for (const op of needs) {
    if (op.kind === 'review' || op.kind === 'reset') cardIds.add(op.entity_id);
  }
  const logs =
    cardIds.size > 0
      ? await db.review_log
          .where('card_id')
          .anyOf([...cardIds])
          .toArray()
      : [];

  const reviewIds = new Set<string>();
  for (const op of needs) {
    if (op.kind === 'undo' && typeof op.payload.review_id === 'string') {
      reviewIds.add(op.payload.review_id);
    }
  }
  const undos =
    reviewIds.size > 0
      ? await db.review_undo
          .where('review_id')
          .anyOf([...reviewIds])
          .toArray()
      : [];

  const updated = new Map<number, OutboxRow>();
  for (const op of needs) {
    if (op.kind === 'review' || op.kind === 'reset') {
      const kind = op.kind;
      const candidates = logs.filter(
        (row) =>
          row.card_id === op.entity_id && row.kind === kind && row.device_seq === op.device_seq
      );
      const log = candidates.find((row) => row.server_seq === 0) ?? candidates[0];
      if (log) {
        updated.set(op.device_seq, { ...op, payload: { ...op.payload, id: log.id } });
      }
      continue;
    }
    if (op.kind === 'undo' && typeof op.payload.review_id === 'string') {
      const candidates = undos.filter(
        (row) => row.review_id === op.payload.review_id && row.device_seq === op.device_seq
      );
      const undo = candidates.find((row) => row.server_seq === 0) ?? candidates[0];
      if (undo) {
        updated.set(op.device_seq, { ...op, payload: { ...op.payload, id: undo.id } });
      }
    }
  }

  if (updated.size === 0) return [...ops];
  await db.transaction('rw', db.outbox, async () => {
    for (const op of updated.values()) await db.outbox.put(op);
  });
  return ops.map((op) => updated.get(op.device_seq) ?? op);
}
