/**
 * Push protocol (F 4절, I 5절).
 *
 * Order: protocol → session device match → revoked device → ack cleanup → ops
 * in `device_seq` order, each in its own transaction. `last_applied_seq` moves
 * in the same transaction as the op, so a lost response can be retried without
 * applying anything twice.
 */
import { and, eq, lte } from 'drizzle-orm';
import { DomainError } from '../errors.js';
import { device, schemaRejection } from '../../db/schema.js';
import {
  cardPayloadSchema,
  deckPayloadSchema,
  deleteNoteTagPayloadSchema,
  deleteNotePayloadSchema,
  notePayloadSchema,
  noteTagPayloadSchema,
  noteTypePayloadSchema,
  pushRequestSchema,
  resetPayloadSchema,
  reviewPayloadSchema,
  settingsPayloadSchema,
  undoPayloadSchema,
  type PushResponse,
  type SyncOp
} from '../../../shared/schema/sync.js';
import { CLOCK_SKEW_MS, SYNC_PROTOCOL } from '../../../shared/limits.js';
import type { SyncExecutor } from './cascade.js';
import {
  handleCardUpsert,
  handleDeckUpsert,
  handleDeleteDeck,
  handleDeleteNote,
  handleDeleteNoteTag,
  handleNoteTagUpsert,
  handleNoteTypeUpsert,
  handleNoteUpsert,
  handleSettings
} from './entity-ops.js';
import { handleReset, handleReview, handleUndo } from './review-ops.js';
import { prepareNote } from './prepare.js';
import type { OpResult, PreparedNote, SyncContext } from './types.js';
import type { z } from 'zod';

function withPayload<T>(
  schema: z.ZodType<T>,
  raw: Record<string, unknown>,
  handler: (payload: T) => OpResult
): OpResult {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { status: 'rejected', reason: 'invalid_input' };
  }
  return handler(parsed.data);
}

function dispatch(
  tx: SyncExecutor,
  ctx: SyncContext,
  op: SyncOp,
  prepared: Map<number, PreparedNote>
): OpResult {
  const note = prepared.get(op.device_seq);

  switch (op.kind) {
    case 'review':
      return withPayload(reviewPayloadSchema, op.payload, (payload) =>
        handleReview(tx, ctx, op.device_seq, payload)
      );
    case 'reset':
      return withPayload(resetPayloadSchema, op.payload, (payload) =>
        handleReset(tx, ctx, op.device_seq, payload)
      );
    case 'undo':
      return withPayload(undoPayloadSchema, op.payload, (payload) =>
        handleUndo(tx, ctx, op.device_seq, payload)
      );
    case 'upsert':
      switch (op.entity) {
        case 'settings':
          return withPayload(settingsPayloadSchema, op.payload, (payload) =>
            handleSettings(tx, ctx, payload)
          );
        case 'deck':
          return withPayload(deckPayloadSchema, op.payload, (payload) =>
            handleDeckUpsert(tx, ctx, payload)
          );
        case 'note_type':
          return withPayload(noteTypePayloadSchema, op.payload, (payload) =>
            handleNoteTypeUpsert(tx, ctx, payload)
          );
        case 'note':
          return withPayload(notePayloadSchema, op.payload, (payload) =>
            handleNoteUpsert(tx, ctx, payload, note)
          );
        case 'note_tag':
          return withPayload(noteTagPayloadSchema, op.payload, (payload) =>
            handleNoteTagUpsert(tx, ctx, payload)
          );
        case 'card':
          return withPayload(cardPayloadSchema, op.payload, (payload) =>
            handleCardUpsert(tx, ctx, payload)
          );
        default:
          return { status: 'rejected', reason: 'unsupported_entity' };
      }
    case 'delete':
      switch (op.entity) {
        case 'note':
          return withPayload(deleteNotePayloadSchema, op.payload, (payload) =>
            handleDeleteNote(tx, ctx, op.entity_id, payload)
          );
        case 'deck':
          return withPayload(deleteNotePayloadSchema, op.payload, (payload) =>
            handleDeleteDeck(tx, ctx, op.entity_id, payload)
          );
        case 'note_tag':
          return withPayload(deleteNoteTagPayloadSchema, op.payload, (payload) =>
            handleDeleteNoteTag(tx, ctx, payload)
          );
        default:
          return { status: 'rejected', reason: 'unsupported_entity' };
      }
    default:
      return { status: 'rejected', reason: 'unsupported_kind' };
  }
}

export async function pushSync(ctx: SyncContext, rawBody: unknown): Promise<PushResponse> {
  const body = pushRequestSchema.parse(rawBody);

  if (body.protocol !== SYNC_PROTOCOL) {
    throw new DomainError('upgrade_required', 'Sync protocol mismatch', {
      expected: SYNC_PROTOCOL,
      received: body.protocol
    });
  }
  if (body.device_id !== ctx.deviceId) {
    throw new DomainError('forbidden', 'Body device_id does not match the session device');
  }

  const deviceRow = ctx.db.select().from(device).where(eq(device.id, ctx.deviceId)).get();
  if (!deviceRow || deviceRow.revokedAt !== null) {
    throw new DomainError('forbidden', 'Device is revoked or unknown');
  }

  // F 4절 step 3: results up to the acknowledged sequence are no longer needed.
  ctx.db.transaction((tx) => {
    tx.delete(schemaRejection)
      .where(
        and(
          eq(schemaRejection.deviceId, ctx.deviceId),
          lte(schemaRejection.deviceSeq, body.ack_seq)
        )
      )
      .run();
  });

  const ops = [...body.ops].sort((left, right) => left.device_seq - right.device_seq);
  const results: PushResponse['results'] = [];

  for (const op of ops) {
    // Prepare right before this op's transaction so a note_type version
    // created earlier in the same batch is visible to cardgen (F 5절).
    const prepared = new Map<number, PreparedNote>();
    const preparedNote = await prepareNote(ctx.db, op);
    if (preparedNote) prepared.set(op.device_seq, preparedNote);
    const result = ctx.db.transaction((tx) => {
      const current = tx.select().from(device).where(eq(device.id, ctx.deviceId)).get();
      if (!current || current.revokedAt !== null) {
        throw new DomainError('forbidden', 'Device is revoked or unknown');
      }

      // F 4절: never re-apply an operation at or below last_applied_seq.
      if (op.device_seq <= current.lastAppliedSeq) {
        const stored = tx
          .select()
          .from(schemaRejection)
          .where(
            and(
              eq(schemaRejection.deviceId, ctx.deviceId),
              eq(schemaRejection.deviceSeq, op.device_seq)
            )
          )
          .get();
        if (stored) {
          return { status: 'rejected', reason: stored.reason } satisfies OpResult;
        }
        return { status: 'duplicate' } satisfies OpResult;
      }

      const outcome = dispatch(tx, ctx, op, prepared);

      if (outcome.rejection) {
        tx.insert(schemaRejection)
          .values({
            deviceId: ctx.deviceId,
            deviceSeq: op.device_seq,
            noteId: outcome.rejection.noteId ?? null,
            reason: outcome.rejection.reason,
            serverVersionId: outcome.rejection.serverVersionId ?? null,
            createdAt: ctx.now
          })
          .run();
      }

      tx.update(device)
        .set({ lastAppliedSeq: op.device_seq })
        .where(eq(device.id, ctx.deviceId))
        .run();

      return outcome;
    });

    results.push({
      device_seq: op.device_seq,
      status: result.status,
      ...(result.reason === undefined ? {} : { reason: result.reason }),
      ...(result.card_ids === undefined ? {} : { card_ids: result.card_ids }),
      ...(result.renamed_to === undefined ? {} : { renamed_to: result.renamed_to }),
      ...(Math.abs(op.client_time - ctx.now) > CLOCK_SKEW_MS ? { clock_skew: true } : {})
    });
  }

  const lastClientTime = ops.length > 0 ? ops[ops.length - 1].client_time : undefined;
  const appliedThrough = ctx.db.transaction((tx) => {
    const current = tx.select().from(device).where(eq(device.id, ctx.deviceId)).get();
    if (!current) return 0;
    tx.update(device)
      .set({
        lastSyncAt: ctx.now,
        ...(lastClientTime === undefined ? {} : { clockOffsetMs: lastClientTime - ctx.now })
      })
      .where(eq(device.id, ctx.deviceId))
      .run();
    return current.lastAppliedSeq;
  });

  return {
    applied_through: appliedThrough,
    server_time: ctx.now,
    results
  };
}
