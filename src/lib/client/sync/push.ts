/** Push loop: outbox → /sync/push → delete acknowledged ops (F 4절). */
import { computeCards } from '../../core/cardgen/index.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import type { DimsDB } from '../db/dexie.js';
import { getSyncState } from './state.js';
import type { SyncTransport } from './protocol.js';
import { PUSH_BATCH_SIZE, SYNC_PROTOCOL } from './protocol.js';
import { hydrateLegacyOutboxIds } from './legacy-op-ids.js';
import type { OutboxRow } from '../db/tables.js';

export interface PushOutcome {
  httpStatus: number;
  sent: number;
  applied: number;
  rejected: number;
  conflicts: number;
  renamedDecks: Array<{ id: string; name: string }>;
  errors: string[];
  ackSeq: number;
  serverTime: number | null;
  clockSkewMs: number | null;
}

export async function pushOutbox(
  db: DimsDB,
  transport: SyncTransport,
  now: () => number = Date.now
): Promise<PushOutcome> {
  const outcome: PushOutcome = {
    httpStatus: 200,
    sent: 0,
    applied: 0,
    rejected: 0,
    conflicts: 0,
    renamedDecks: [],
    errors: [],
    ackSeq: 0,
    serverTime: null,
    clockSkewMs: null
  };

  for (let batch = 0; batch < 100; batch += 1) {
    const rawOps = await db.outbox.orderBy('device_seq').limit(PUSH_BATCH_SIZE).toArray();
    if (rawOps.length === 0) break;

    const state = await getSyncState(db);
    if (!state.device_id) {
      throw new Error('sync state has no device_id; log in before pushing');
    }
    const ops = await hydrateLegacyOutboxIds(db, rawOps);
    const response = await transport.push({
      protocol: SYNC_PROTOCOL,
      device_id: state.device_id,
      ack_seq: state.ack_seq,
      ops: ops.map((op) => ({
        device_seq: op.device_seq,
        kind: op.kind,
        entity: op.entity,
        entity_id: op.entity_id,
        payload: op.payload,
        client_time: op.client_time
      }))
    });

    if (response.status !== 200 || !response.body) {
      return { ...outcome, httpStatus: response.status };
    }

    const body = response.body;
    const nowMs = now();
    const skew = body.server_time - nowMs;
    outcome.serverTime = body.server_time;
    outcome.clockSkewMs = skew;
    outcome.sent += ops.length;

    const results = new Map(body.results.map((result) => [result.device_seq, result]));
    let contiguousAck = state.ack_seq;
    let processed = 0;
    const appliedNoteIds: Array<{ noteId: string; cardIds: string[] }> = [];

    await db.transaction('rw', db.outbox, db.schema_conflict, db.sync_state, db.deck, async () => {
      for (const op of ops) {
        const result = results.get(op.device_seq);
        if (!result) break;

        if (result.status === 'applied' || result.status === 'duplicate') {
          outcome.applied += 1;
        } else if (result.status === 'conflict_resolved') {
          outcome.applied += 1;
          if (op.entity === 'deck' && result.renamed_to) {
            const deck = await db.deck.get(op.entity_id);
            if (deck) {
              await db.deck.put({ ...deck, name: result.renamed_to, updated_at: nowMs });
              outcome.renamedDecks.push({ id: deck.id, name: result.renamed_to });
            }
          }
        } else {
          outcome.rejected += 1;
          const reason = result.reason ?? 'rejected';
          outcome.errors.push(pushRejectionMessage(op.entity, reason));
          if (op.entity === 'note' && isVersionConflict(reason)) {
            outcome.conflicts += 1;
            // F 5절: keep the original payload in the recovery table, then
            // remove it from the outbox so it cannot be re-applied over newer
            // server rows or block sync acknowledgements forever.
            await db.schema_conflict.put({
              device_seq: op.device_seq,
              note_id: String(op.payload.id ?? op.entity_id),
              version_id: typeof op.payload.version_id === 'string' ? op.payload.version_id : null,
              payload: op.payload,
              reason
            });
          }
        }

        if (op.entity === 'note' && result.card_ids) {
          appliedNoteIds.push({ noteId: op.entity_id, cardIds: result.card_ids });
        }

        await db.outbox.delete(op.device_seq);
        contiguousAck = op.device_seq;
        processed += 1;
      }

      if (contiguousAck !== state.ack_seq) {
        const current = await db.sync_state.get('singleton');
        if (current) {
          await db.sync_state.put({
            ...current,
            ack_seq: contiguousAck,
            clock_offset_ms: skew
          });
        }
      }
    });

    outcome.ackSeq = contiguousAck;
    for (const item of appliedNoteIds) {
      await reconcileServerCardIds(db, item.noteId, item.cardIds, nowMs);
    }

    if (processed < ops.length || ops.length < PUSH_BATCH_SIZE) break;
  }

  return outcome;
}

export function isVersionConflict(reason: string): boolean {
  return /schema_changed|version|conflict/i.test(reason);
}

const PUSH_ENTITY_LABELS: Record<string, string> = {
  settings: '설정',
  deck: '덱',
  note_type: '노트 유형',
  note_type_version: '노트 유형 버전',
  note: '노트',
  card: '카드',
  note_tag: '태그',
  review: '복습',
  reset: '기억 초기화',
  undo: '되돌리기'
};

export function pushRejectionMessage(entity: string, reason: string): string {
  const label = PUSH_ENTITY_LABELS[entity] ?? '변경';
  let detail = '서버가 처리를 거부했습니다.';
  if (/schema_changed|version/i.test(reason)) {
    detail = '노트 유형 버전이 달라 보관했습니다.';
  } else if (/conflict/i.test(reason)) {
    detail = '다른 기기의 변경과 충돌했습니다.';
  } else if (reason === 'invalid_input') {
    detail = '입력 값이 올바르지 않습니다.';
  } else if (reason === 'forbidden') {
    detail = '권한이 없습니다.';
  } else if (reason === 'not_found') {
    detail = '대상이 없습니다.';
  } else if (reason === 'duplicate') {
    detail = '이미 처리되었습니다.';
  }
  return `${label} 변경을 처리하지 못했습니다: ${detail}`;
}

/**
 * Aligns local cards with `card_ids` from a note upsert (F 5절 3단계).
 * Card rows are created only when local cardgen metadata is available.
 */
export async function reconcileServerCardIds(
  db: DimsDB,
  noteId: string,
  cardIds: readonly string[],
  now: number
): Promise<void> {
  const note = await db.note.get(noteId);
  if (!note) return;
  const versionRow = await db.note_type_version.get(note.version_id);
  if (!versionRow) return;

  const definition = versionRow.definition as NoteTypeDefinition;
  const computed = await computeCards(
    { id: note.id, notetype: note.notetype, fields: note.fields },
    { id: versionRow.id, typeId: versionRow.type_id, definition }
  );
  const meta = new Map(computed.map((card) => [card.id, card]));
  const wanted = new Set(cardIds);
  const existing = await db.card.where('note_id').equals(noteId).toArray();
  const existingById = new Map(existing.map((row) => [row.id, row]));

  await db.transaction('rw', db.card, async () => {
    for (const id of cardIds) {
      const row = existingById.get(id);
      const info = meta.get(id);
      if (row) {
        const templateId = info ? info.templateId : row.template_id;
        const cardOrd = info ? info.cardOrd : row.card_ord;
        const revive = row.deleted_at !== null;
        if (
          revive ||
          row.deck_id !== note.deck_id ||
          row.template_id !== templateId ||
          row.card_ord !== cardOrd
        ) {
          // Same card id keeps its schedule; metadata follows the version's
          // template order and the note's deck cache (F 5절).
          await db.card.put({
            ...row,
            deleted_at: revive ? null : row.deleted_at,
            deck_id: note.deck_id,
            template_id: templateId,
            card_ord: cardOrd,
            updated_at: now
          });
        }
        continue;
      }
      if (!info) continue;
      await db.card.put({
        id,
        note_id: noteId,
        template_id: info.templateId,
        card_ord: info.cardOrd,
        deck_id: note.deck_id,
        state: 0,
        due_at: now,
        stability: null,
        stability_fast: null,
        difficulty: null,
        step: 0,
        reps: 0,
        lapses: 0,
        last_review_at: null,
        suspended: 0,
        buried_until: null,
        model_version: 'FSRS-7',
        created_at: now,
        updated_at: now,
        deleted_at: null,
        device_id: null,
        server_seq: 0
      });
    }

    for (const row of existing) {
      if (row.deleted_at === null && !wanted.has(row.id)) {
        await db.card.put({ ...row, deleted_at: now, updated_at: now });
      }
    }
  });
}

export function outboxWireOp(op: OutboxRow) {
  return {
    device_seq: op.device_seq,
    kind: op.kind,
    entity: op.entity,
    entity_id: op.entity_id,
    payload: op.payload,
    client_time: op.client_time
  };
}
