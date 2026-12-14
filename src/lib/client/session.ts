/** Login/device identity handling (F 6절, J 6절). */
import type { DimsDB } from './db/dexie.js';
import { SYNCED_TABLES } from './db/tables.js';
import type { SyncEngine } from './sync/engine.js';
import { getSyncState } from './sync/state.js';

export interface LoginDeviceResult {
  changed: boolean;
  storedDeviceId: string | null;
  deviceId: string;
  pending: number;
  mediaPending: number;
}

/**
 * Stores the server-issued device id. A differing id (revoked device or a
 * session that also expired) must stop automatic sync until D12 is resolved.
 */
export async function applyLoginDevice(
  db: DimsDB,
  deviceId: string,
  engine?: SyncEngine
): Promise<LoginDeviceResult> {
  const state = await getSyncState(db);
  const stored = state.device_id || null;
  const pending = await db.outbox.count();
  const mediaPending = await db.media_cache.where('uploaded').equals(0).count();

  if (!stored || stored === deviceId) {
    await db.sync_state.put({ ...state, device_id: deviceId });
    return { changed: false, storedDeviceId: stored, deviceId, pending, mediaPending };
  }

  await db.sync_state.put({ ...state, device_id: deviceId });
  engine?.pauseForDeviceChange();
  return { changed: true, storedDeviceId: stored, deviceId, pending, mediaPending };
}

/** D12 "새 기기로 보내기": re-numbers pending ops from 1 (F 6절). */
export async function adoptPendingForNewDevice(db: DimsDB): Promise<number> {
  let count = 0;
  await db.transaction('rw', db.outbox, db.review_log, db.review_undo, db.sync_state, async () => {
    const ops = await db.outbox.orderBy('device_seq').toArray();
    const mapping = new Map<number, number>();
    let next = 1;
    for (const op of ops) {
      mapping.set(op.device_seq, next);
      next += 1;
    }

    await db.outbox.clear();
    for (const op of ops) {
      await db.outbox.put({ ...op, device_seq: mapping.get(op.device_seq)! });
    }

    for (const log of await db.review_log.toArray()) {
      const mapped = mapping.get(log.device_seq);
      if (mapped !== undefined) await db.review_log.put({ ...log, device_seq: mapped });
    }
    for (const undo of await db.review_undo.toArray()) {
      const mapped = mapping.get(undo.device_seq);
      if (mapped !== undefined) await db.review_undo.put({ ...undo, device_seq: mapped });
    }

    const state = await getSyncState(db);
    await db.sync_state.put({ ...state, next_device_seq: next, ack_seq: 0 });
    count = ops.length;
  });
  return count;
}

/** D12 "버리기": drop pending work and rebuild the local copy from the server. */
export async function discardPendingForNewDevice(db: DimsDB): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.outbox,
      db.media_cache,
      db.settings,
      db.deck,
      db.note_type,
      db.note_type_version,
      db.note,
      db.card,
      db.note_tag,
      db.review_log,
      db.review_undo,
      db.media,
      db.sync_state
    ],
    async () => {
      await db.outbox.clear();
      const pendingMedia = await db.media_cache.where('uploaded').equals(0).toArray();
      for (const row of pendingMedia) await db.media_cache.delete(row.sha256);
      for (const table of SYNCED_TABLES) await db.table(table).clear();
      const state = await getSyncState(db);
      await db.sync_state.put({
        ...state,
        ack_seq: 0,
        last_server_seq: 0,
        server_epoch: '',
        last_backup_at: null
      });
    }
  );
}

/** Wipes the local copy on explicit logout (F 6절). */
export async function clearLocalCopy(db: DimsDB): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.outbox,
      db.media_cache,
      db.schema_inbox,
      db.schema_conflict,
      db.sync_state,
      db.settings,
      db.deck,
      db.note_type,
      db.note_type_version,
      db.note,
      db.card,
      db.note_tag,
      db.review_log,
      db.review_undo,
      db.media
    ],
    async () => {
      for (const table of [
        ...SYNCED_TABLES,
        'outbox',
        'media_cache',
        'schema_inbox',
        'schema_conflict'
      ]) {
        await db.table(table).clear();
      }
      await db.sync_state.clear();
    }
  );
}
