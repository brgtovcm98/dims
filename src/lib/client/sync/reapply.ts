/**
 * Re-applies pending outbox operations after a pull page overwrites rows
 * (F 4절 "아웃박스 재적용"). Runs inside the pull transaction.
 */
import type { Grade } from 'ts-fsrs';
import { reviewCard } from '../../core/scheduler/review.js';
import { resetCardState } from '../../core/study/reset.js';
import { restoreCardFromLog } from '../../core/study/undo.js';
import { nextDayStart } from '../../core/time/day.js';
import type { DimsDB } from '../db/dexie.js';
import { toReviewLogRecord, toStudyCard, toStudySettings } from '../db/mappers.js';
import type { OutboxRow } from '../db/tables.js';

export async function applyOutboxOpLocally(db: DimsDB, op: OutboxRow): Promise<string[]> {
  // A version-conflict op was already moved to the recovery table; never
  // replay its stale payload over fresher server rows (F 5절).
  if ((await db.schema_conflict.get(op.device_seq)) !== undefined) {
    return [];
  }

  const payload = op.payload;

  if (op.kind === 'delete') {
    const table = db.table(op.entity);
    const key = tableKey(op.entity, op.entity_id, payload);
    const row = (await table.get(key as never)) as Record<string, unknown> | undefined;
    if (row) {
      await table.put({ ...row, deleted_at: op.client_time, updated_at: op.client_time });
      return [op.entity];
    }
    return [];
  }

  if (op.kind === 'upsert') {
    if (op.entity === 'note_type') {
      const { version, ...type } = payload as Record<string, unknown> & {
        version?: Record<string, unknown>;
      };
      const existingType = await db.note_type.get(op.entity_id);
      const versionId = typeof version?.id === 'string' ? version.id : undefined;
      const payloadPointer =
        typeof type.current_version_id === 'string' ? type.current_version_id : undefined;
      const existingVersion =
        versionId === undefined ? undefined : await db.note_type_version.get(versionId);
      // Match server `handleNoteTypeUpsert`: an op for a version already
      // stored locally (metadata/replay) never moves the pointer. A version
      // created locally (`server_seq = 0`, `device_id = null`) or missing from
      // the local copy is the new immutable version introduced by this op and
      // follows the existing pointer LWW/tie-break rule.
      const introducesNewVersion =
        versionId !== undefined &&
        (existingVersion === undefined ||
          (existingVersion.server_seq === 0 && existingVersion.device_id === null));
      let nextPointer = existingType?.current_version_id ?? payloadPointer;
      if (introducesNewVersion && versionId !== undefined) {
        if (!existingType) {
          nextPointer = versionId;
        } else {
          const incomingUpdatedAt =
            typeof type.updated_at === 'number' ? type.updated_at : op.client_time;
          const existingUpdatedAt = existingType.updated_at;
          const currentPointer = existingType.current_version_id;
          const pointerWins =
            incomingUpdatedAt > existingUpdatedAt ||
            (incomingUpdatedAt === existingUpdatedAt && versionId > (currentPointer ?? ''));
          nextPointer = pointerWins ? versionId : currentPointer;
        }
      }
      const nextType = {
        ...(existingType ?? {}),
        ...type,
        ...(nextPointer === undefined ? {} : { current_version_id: nextPointer })
      };
      await db.note_type.put(nextType as never);
      if (version) {
        await db.note_type_version.put(version as never);
        return ['note_type', 'note_type_version'];
      }
      return ['note_type'];
    }

    const table = db.table(op.entity);
    const key = tableKey(op.entity, op.entity_id, payload);
    const existing = (await table.get(key as never)) as Record<string, unknown> | undefined;

    // Wire payloads follow the server zod shapes; local rows store 0/1 for
    // booleans, so the flag columns are converted back here.
    if (op.entity === 'settings') {
      await table.put({
        ...payload,
        mcp_notes_as_draft: payload.mcp_notes_as_draft === true ? 1 : 0,
        enable_fuzz: payload.enable_fuzz === true ? 1 : 0,
        bury_siblings: payload.bury_siblings === true ? 1 : 0
      } as never);
      return ['settings'];
    }

    if (op.entity === 'card') {
      if (existing) {
        await table.put({
          ...existing,
          ...payload,
          suspended: payload.suspended === true ? 1 : 0
        } as never);
        return ['card'];
      }
      return [];
    }

    if (op.entity === 'note_tag' && !existing) {
      await table.put({
        ...payload,
        deleted_at: null,
        device_id: null,
        server_seq: 0
      } as never);
      return ['note_tag'];
    }

    if (op.entity === 'note') {
      // `original_version_id` is a wire-only version-transition hint (F 5절).
      const { original_version_id: _originalVersionId, ...row } = payload;
      if (existing) {
        await table.put({ ...existing, ...row } as never);
      } else {
        await table.put(row as never);
      }
      return ['note'];
    }

    if (existing) {
      await table.put({ ...existing, ...payload } as never);
    } else {
      await table.put(payload as never);
    }
    return [op.entity];
  }

  const cardId = String(payload.card_id ?? op.entity_id);
  const cardRow = await db.card.get(cardId);
  if (!cardRow || cardRow.deleted_at !== null) return [];

  if (op.kind === 'review') {
    const settingsRow = await db.settings.get('singleton');
    if (!settingsRow) return [];
    const settings = toStudySettings(settingsRow);
    const reviewedAt = Number(payload.review_time ?? op.client_time);
    const result = reviewCard({
      card: toStudyCard(cardRow),
      rating: Number(payload.rating ?? 0) as Grade,
      now: reviewedAt,
      durationMs: Number(payload.duration_ms ?? 0),
      settings
    });
    const buriedIds = Array.isArray(payload.buried_card_ids)
      ? (payload.buried_card_ids as string[])
      : [];
    const nextBoundary = nextDayStart(reviewedAt, settings.timezone, settings.dayStartHour);

    await db.card.put({
      ...cardRow,
      state: result.card.state,
      due_at: result.card.dueAt,
      stability: result.card.stability,
      stability_fast: result.card.stabilityFast,
      difficulty: result.card.difficulty,
      step: result.card.step,
      reps: result.card.reps,
      lapses: result.card.lapses,
      last_review_at: result.card.lastReviewAt,
      suspended: result.card.suspended ? 1 : 0,
      updated_at: reviewedAt
    });
    for (const buriedId of buriedIds) {
      const buried = await db.card.get(buriedId);
      if (buried)
        await db.card.put({ ...buried, buried_until: nextBoundary, updated_at: reviewedAt });
    }
    return ['card'];
  }

  if (op.kind === 'reset') {
    const reset = resetCardState(toStudyCard(cardRow), op.client_time);
    await db.card.put({
      ...cardRow,
      state: reset.state,
      due_at: reset.dueAt,
      stability: reset.stability,
      stability_fast: reset.stabilityFast,
      difficulty: reset.difficulty,
      step: reset.step,
      reps: reset.reps,
      lapses: reset.lapses,
      last_review_at: reset.lastReviewAt,
      buried_until: reset.buriedUntil,
      updated_at: op.client_time
    });
    return ['card'];
  }

  if (op.kind === 'undo') {
    const reviewId = String(payload.review_id ?? '');
    const logRow = reviewId ? await db.review_log.get(reviewId) : undefined;
    if (!logRow) return [];
    const log = toReviewLogRecord(logRow);
    const restored = restoreCardFromLog(toStudyCard(cardRow), log, op.client_time);
    await db.card.put({
      ...cardRow,
      state: restored.state,
      due_at: restored.dueAt,
      stability: restored.stability,
      stability_fast: restored.stabilityFast,
      difficulty: restored.difficulty,
      step: restored.step,
      reps: restored.reps,
      lapses: restored.lapses,
      last_review_at: restored.lastReviewAt,
      updated_at: op.client_time
    });
    for (const buriedId of log.buriedCardIds) {
      const buried = await db.card.get(buriedId);
      if (buried) await db.card.put({ ...buried, buried_until: null, updated_at: op.client_time });
    }
    return ['card'];
  }

  return [];
}

function tableKey(
  entity: string,
  entityId: string,
  payload: Record<string, unknown>
): string | [string, string] {
  if (entity === 'note_tag') {
    return [String(payload.note_id ?? ''), String(payload.tag ?? '')];
  }
  return entityId;
}
