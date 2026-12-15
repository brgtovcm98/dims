/** Local "reset memory" write (C 6절, F 3절). */
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { createResetLog, resetCardState } from '../../../core/study/reset.js';
import { toStudyCard, toStudySettings } from '../../db/mappers.js';
import type { ClientStore } from '../context.js';
import { reviewLogRow } from './review.js';

export async function resetCardLocally(
  store: ClientStore,
  input: { cardId: string; now?: number }
): Promise<{ cardId: string; deviceSeq: number }> {
  const now = input.now ?? store.now();
  const { db } = store;

  const [settingsRow, cardRow, state] = await Promise.all([
    db.settings.get('singleton'),
    db.card.get(input.cardId),
    db.sync_state.get('singleton')
  ]);
  if (!settingsRow) throw new Error('settings row is missing');
  if (!cardRow) throw new Error(`card not found: ${input.cardId}`);

  const before = toStudyCard(cardRow);
  const after = resetCardState(before, now);
  const log = createResetLog(before, now, toStudySettings(settingsRow));
  const logId = uuidv7(now);
  const deviceId = state?.device_id || 'local-device';
  let deviceSeq = 0;

  await store.write(['card', 'review_log'], async (write) => {
    deviceSeq = await write.allocateSeq();

    // C 8절: on a deleted card the reset is only logged (the server applies
    // the same rule to the op); schedule columns are untouched.
    if (cardRow.deleted_at === null) {
      await write.put('card', {
        ...cardRow,
        state: after.state,
        due_at: after.dueAt,
        stability: after.stability,
        stability_fast: after.stabilityFast,
        difficulty: after.difficulty,
        step: after.step,
        reps: after.reps,
        lapses: after.lapses,
        last_review_at: after.lastReviewAt,
        buried_until: after.buriedUntil,
        updated_at: now
      });
    }

    await write.put('review_log', reviewLogRow(logId, log, deviceId, deviceSeq, now));
    await write.outbox(
      'reset',
      'card',
      after.id,
      { id: logId, card_id: after.id, review_time: now },
      deviceSeq
    );
  });

  return { cardId: after.id, deviceSeq };
}
