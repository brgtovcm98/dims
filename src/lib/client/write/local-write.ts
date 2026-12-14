/**
 * The single local write path (F 3절, J 5절).
 *
 * Every data change and its outbox row happen in one Dexie read-write
 * transaction. `device_seq` allocation lives in the same transaction as the
 * outbox insert, so two tabs cannot hand out the same number.
 */
import type { Table } from 'dexie';
import type { DimsDB } from '../db/dexie.js';
import { INITIAL_SYNC_STATE } from '../db/mappers.js';
import type { OutboxKind, OutboxRow, SyncEntity, SyncStateRow, WriteTable } from '../db/tables.js';
import type { LocalBus } from '../bus.js';

export interface LocalWriteContext {
  now: number;
  allocateSeq(): Promise<number>;
  put(table: WriteTable, row: object): Promise<void>;
  remove(table: WriteTable, key: unknown): Promise<void>;
  softDelete(table: WriteTable, key: unknown): Promise<void>;
  outbox(
    kind: OutboxKind,
    entity: SyncEntity,
    entityId: string,
    payload: Record<string, unknown>,
    seq?: number
  ): Promise<number>;
}

export type LocalWrite = <T>(
  tables: readonly WriteTable[],
  fn: (context: LocalWriteContext) => Promise<T> | T
) => Promise<T>;

export interface LocalWriteOptions {
  bus?: LocalBus;
  /** Called after the transaction commits; the sync engine debounces this. */
  scheduleSync?: () => void;
  now?: () => number;
}

export function createLocalWrite(db: DimsDB, options: LocalWriteOptions = {}): LocalWrite {
  return async (tables, fn) => {
    const now = (options.now ?? Date.now)();
    const result = await db.transaction(
      'rw',
      [...tables.map((table) => db.table(table)), db.outbox, db.sync_state],
      async () => {
        let state: SyncStateRow = (await db.sync_state.get('singleton')) ?? {
          ...INITIAL_SYNC_STATE
        };
        if (!state.device_id && state.next_device_seq === 1) {
          await db.sync_state.put(state);
        }

        const context: LocalWriteContext = {
          now,
          async allocateSeq() {
            const seq = state.next_device_seq;
            state = { ...state, next_device_seq: seq + 1 };
            await db.sync_state.put(state);
            return seq;
          },
          async put(table, row) {
            await (db.table(table) as Table<object, unknown>).put(row);
          },
          async remove(table, key) {
            await (db.table(table) as Table<object, unknown>).delete(key as never);
          },
          async softDelete(table, key) {
            const target = db.table(table) as Table<Record<string, unknown>, unknown>;
            const row = await target.get(key as never);
            if (!row) return;
            await target.put({ ...row, deleted_at: now, updated_at: now });
          },
          async outbox(kind, entity, entityId, payload, seq) {
            const deviceSeq = seq ?? (await context.allocateSeq());
            const row: OutboxRow = {
              device_seq: deviceSeq,
              kind,
              entity,
              entity_id: entityId,
              payload,
              client_time: now
            };
            await db.outbox.put(row);
            return deviceSeq;
          }
        };

        return fn(context);
      }
    );

    options.bus?.emit(tables, 'local');
    options.scheduleSync?.();
    return result;
  };
}
