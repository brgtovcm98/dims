/** Local undo write (C 8절, F 3절). */
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { isEarlierThanReset, planUndo } from '../../../core/study/undo.js';
import { toReviewLogRecord, toStudyCard } from '../../db/mappers.js';
import type { ReviewUndoRow } from '../../db/tables.js';
import type { ClientStore } from '../context.js';

export async function undoLastReviewLocally(
  store: ClientStore,
  input: { cardId: string; now?: number }
): Promise<{ cardId: string; reviewId: string; deviceSeq: number }> {
  const now = input.now ?? store.now();
  const { db } = store;

  const [cardRow, state] = await Promise.all([
    db.card.get(input.cardId),
    db.sync_state.get('singleton')
  ]);
  if (!cardRow) throw new Error(`card not found: ${input.cardId}`);

  const logRows = await db.review_log.where('card_id').equals(input.cardId).toArray();
  const logs = logRows
    .map(toReviewLogRecord)
    .sort((a, b) =>
      a.reviewTime === b.reviewTime ? b.id.localeCompare(a.id) : b.reviewTime - a.reviewTime
    );

  const logIds = new Set(logs.map((log) => log.id));
  const undoRows = (await db.review_undo.toArray()).filter((row) => logIds.has(row.review_id));
  const undone = new Set(undoRows.map((row) => row.review_id));
  const target = logs.find((log) => log.kind === 'review' && !undone.has(log.id));
  if (!target) throw new Error('no review to undo');

  // C 8절: a review earlier than the card's last reset cannot be undone
  // (`already_reset`). The client rejects locally, so the rejected op never
  // reaches the server.
  const lastReset = logs
    .filter((log) => log.kind === 'reset')
    .reduce((max, log) => Math.max(max, log.reviewTime), -1);
  if (isEarlierThanReset(target, lastReset === -1 ? null : lastReset)) {
    throw new Error('already_reset');
  }

  const siblingRows = await db.card.where('note_id').equals(cardRow.note_id).toArray();
  const plan = planUndo({
    card: toStudyCard(cardRow),
    log: target,
    siblings: siblingRows.map(toStudyCard),
    now,
    // Count unique undone reviews; legacy duplicate review_undo rows must not
    // double-count toward the 10-undo limit (C 8절).
    undoCountInSession: undone.size
  });

  const deviceId = state?.device_id || 'local-device';
  const undoId = uuidv7(now);
  let deviceSeq = 0;

  await store.write(['card', 'review_undo'], async (write) => {
    deviceSeq = await write.allocateSeq();
    const undoRow: ReviewUndoRow = {
      id: undoId,
      review_id: target.id,
      created_at: now,
      device_id: deviceId,
      device_seq: deviceSeq,
      server_seq: 0
    };
    await write.put('review_undo', undoRow);

    for (const unburied of plan.unburiedCards) {
      const row = siblingRows.find((candidate) => candidate.id === unburied.id);
      if (!row) continue;
      await write.put('card', { ...row, buried_until: null, updated_at: now });
    }

    // C 8절: on a deleted card the undo is only logged; the card row stays
    // untouched (the server applies the same rule to the op).
    if (cardRow.deleted_at === null) {
      await write.put('card', {
        ...cardRow,
        state: plan.card.state,
        due_at: plan.card.dueAt,
        stability: plan.card.stability,
        stability_fast: plan.card.stabilityFast,
        difficulty: plan.card.difficulty,
        step: plan.card.step,
        reps: plan.card.reps,
        lapses: plan.card.lapses,
        last_review_at: plan.card.lastReviewAt,
        buried_until: plan.card.buriedUntil,
        updated_at: now
      });
    }

    await write.outbox(
      'undo',
      'card',
      plan.card.id,
      { id: undoId, card_id: plan.card.id, review_id: target.id },
      deviceSeq
    );
  });

  return { cardId: plan.card.id, reviewId: target.id, deviceSeq };
}
