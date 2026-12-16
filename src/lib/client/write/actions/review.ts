/** Local review write: scheduler + review_log + outbox in one transaction (F 3·5절). */
import type { Grade } from 'ts-fsrs';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { planReview } from '../../../core/study/review.js';
import type { ReviewLogSeed } from '../../../core/study/types.js';
import { nextDayStart } from '../../../core/time/day.js';
import { toStudyCard, toStudySettings } from '../../db/mappers.js';
import type { CardRow, ReviewLogRow } from '../../db/tables.js';
import type { ClientStore } from '../context.js';

export interface LocalReviewInput {
  cardId: string;
  rating: Grade;
  durationMs: number;
  now?: number;
}

export interface LocalReviewResult {
  cardId: string;
  logId: string;
  deviceSeq: number;
  buriedCardIds: string[];
  leech: boolean;
  /** Updated reviewed card row (includes leech suspension). */
  card: CardRow;
  /** Sibling rows updated by bury_siblings in the same transaction. */
  buriedCards: CardRow[];
  /** The appended review_log row, used for incremental session state. */
  log: ReviewLogRow;
}

export async function reviewCardLocally(
  store: ClientStore,
  input: LocalReviewInput
): Promise<LocalReviewResult> {
  const now = input.now ?? store.now();
  const { db } = store;

  const [settingsRow, cardRow, state] = await Promise.all([
    db.settings.get('singleton'),
    db.card.get(input.cardId),
    db.sync_state.get('singleton')
  ]);
  if (!settingsRow) throw new Error('settings row is missing');
  if (!cardRow || cardRow.deleted_at !== null) throw new Error(`card not found: ${input.cardId}`);

  const settings = toStudySettings(settingsRow);
  const siblingRows = await db.card.where('note_id').equals(cardRow.note_id).toArray();
  const plan = planReview({
    card: toStudyCard(cardRow),
    siblings: siblingRows.map(toStudyCard),
    rating: input.rating,
    now,
    durationMs: input.durationMs,
    settings,
    nextDayStart: nextDayStart(now, settings.timezone, settings.dayStartHour)
  });

  const logId = uuidv7(now);
  const deviceId = state?.device_id || 'local-device';
  let deviceSeq = 0;
  let updatedCardRow: CardRow | null = null;
  const buriedRows: CardRow[] = [];
  let logRow: ReviewLogRow | null = null;

  await store.write(['card', 'note_tag', 'review_log'], async (write) => {
    deviceSeq = await write.allocateSeq();
    updatedCardRow = {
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
      suspended: plan.card.suspended ? 1 : 0,
      buried_until: plan.card.buriedUntil,
      model_version: plan.card.modelVersion,
      updated_at: now
    };
    await write.put('card', updatedCardRow);

    const siblingById = new Map(siblingRows.map((row) => [row.id, row]));
    for (const buried of plan.buriedCards) {
      const row = siblingById.get(buried.id);
      if (!row) continue;
      const buriedRow: CardRow = {
        ...row,
        buried_until: buried.buriedUntil,
        updated_at: now
      };
      await write.put('card', buriedRow);
      buriedRows.push(buriedRow);
    }

    // Planned ops (sibling bury, leech tag/suspend) carry only the changed
    // column; the wire payload is completed here so the server zod schemas
    // (card: id+suspended+updated_at, note_tag: created_at+updated_at) pass.
    for (const op of plan.ops) {
      if (op.entity === 'note_tag') {
        const tagRow = await db.note_tag.get([
          op.payload.note_id as string,
          op.payload.tag as string
        ]);
        await write.put('note_tag', {
          note_id: op.payload.note_id as string,
          tag: op.payload.tag as string,
          created_at: tagRow?.created_at ?? now,
          updated_at: now,
          deleted_at: null,
          device_id: deviceId,
          server_seq: tagRow?.server_seq ?? 0
        });
        await write.outbox(op.kind, op.entity, op.entityId, {
          note_id: op.payload.note_id as string,
          tag: op.payload.tag as string,
          created_at: tagRow?.created_at ?? now,
          updated_at: now
        });
      } else if (op.entity === 'card') {
        const isReviewedCard = op.entityId === cardRow.id;
        const row = isReviewedCard ? cardRow : siblingById.get(op.entityId);
        if (!row) continue;
        const suspended = isReviewedCard
          ? plan.card.suspended
          : op.payload.suspended === true || row.suspended === 1;
        const buriedUntil = isReviewedCard
          ? plan.card.buriedUntil
          : ((op.payload.buried_until as number | undefined) ?? row.buried_until);
        await write.outbox(op.kind, op.entity, op.entityId, {
          id: op.entityId,
          suspended,
          buried_until: buriedUntil,
          updated_at: now
        });
      }
    }

    logRow = reviewLogRow(logId, plan.log, deviceId, deviceSeq, now);
    await write.put('review_log', logRow);

    const reviewPayload: Record<string, unknown> = {
      id: logId,
      card_id: plan.log.cardId,
      rating: plan.log.rating,
      review_time: plan.log.reviewTime,
      duration_ms: plan.log.durationMs,
      state_before: plan.log.stateBefore,
      due_before: plan.log.dueBefore,
      last_review_before: plan.log.lastReviewBefore,
      stability_before: plan.log.stabilityBefore,
      stability_fast_before: plan.log.stabilityFastBefore,
      difficulty_before: plan.log.difficultyBefore,
      step_before: plan.log.stepBefore,
      reps_before: plan.log.repsBefore,
      lapses_before: plan.log.lapsesBefore,
      model_version: plan.log.modelVersion,
      weights_version: plan.log.weightsVersion,
      buried_card_ids: plan.log.buriedCardIds
    };
    await write.outbox('review', 'card', plan.log.cardId, reviewPayload, deviceSeq);
  });

  if (!updatedCardRow || !logRow) throw new Error('review write did not complete');
  return {
    cardId: plan.log.cardId,
    logId,
    deviceSeq,
    buriedCardIds: plan.log.buriedCardIds,
    leech: plan.leech.leech,
    card: updatedCardRow,
    buriedCards: buriedRows,
    log: logRow
  };
}

export function reviewLogRow(
  id: string,
  log: ReviewLogSeed,
  deviceId: string,
  deviceSeq: number,
  now: number
): ReviewLogRow {
  return {
    id,
    card_id: log.cardId,
    kind: log.kind,
    rating: log.rating,
    review_time: log.reviewTime,
    state_before: log.stateBefore,
    due_before: log.dueBefore,
    last_review_before: log.lastReviewBefore,
    stability_before: log.stabilityBefore,
    stability_fast_before: log.stabilityFastBefore,
    difficulty_before: log.difficultyBefore,
    step_before: log.stepBefore,
    reps_before: log.repsBefore,
    lapses_before: log.lapsesBefore,
    duration_ms: log.durationMs,
    device_id: deviceId,
    device_seq: deviceSeq,
    server_seq: 0,
    server_received_at: now,
    model_version: log.modelVersion,
    weights_version: log.weightsVersion,
    buried_card_ids: [...log.buriedCardIds]
  };
}
