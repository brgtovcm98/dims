/** Login/device identity handling (F 6절, J 6절). */
import type { Table } from 'dexie';
import type { DimsDB } from './db/dexie.js';
import { SYNCED_TABLES } from './db/tables.js';
import type { MediaCacheRow, SyncStateRow } from './db/tables.js';
import type { SyncEngine } from './sync/engine.js';
import { getSyncState } from './sync/state.js';

const PENDING_DEVICE_KEY = 'dims-device-change';

export interface PendingDeviceChange {
  from: string;
  to: string;
}

export interface PendingDeviceWork extends PendingDeviceChange {
  pending: number;
  mediaPending: number;
}

function readPendingDeviceChange(): PendingDeviceChange | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(PENDING_DEVICE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingDeviceChange;
    return typeof parsed.from === 'string' && typeof parsed.to === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

function writePendingDeviceChange(change: PendingDeviceChange): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PENDING_DEVICE_KEY, JSON.stringify(change));
  } catch {
    // Storage can be unavailable in private mode; the in-memory pause still applies.
  }
}

export function clearPendingDeviceChange(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(PENDING_DEVICE_KEY);
  } catch {
    // ignore
  }
}

export function pendingDeviceChange(): PendingDeviceChange | null {
  return readPendingDeviceChange();
}

/**
 * Returns pending work that still requires D12 (F 6절). A stale marker without
 * outbox or unuploaded media is cleared so normal startup sync can continue.
 */
export async function pendingDeviceWork(db: DimsDB): Promise<PendingDeviceWork | null> {
  const change = readPendingDeviceChange();
  if (!change) return null;
  const pending = await db.outbox.count();
  const mediaPending = await db.media_cache.where('uploaded').equals(0).count();
  if (pending === 0 && mediaPending === 0) {
    clearPendingDeviceChange();
    return null;
  }
  return { ...change, pending, mediaPending };
}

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

  const savedChange = readPendingDeviceChange();
  if (!stored) {
    await db.sync_state.put({ ...state, device_id: deviceId });
    return { changed: false, storedDeviceId: null, deviceId, pending, mediaPending };
  }

  if (stored === deviceId) {
    if (savedChange?.to === deviceId && (pending > 0 || mediaPending > 0)) {
      engine?.pauseForDeviceChange();
      return {
        changed: true,
        storedDeviceId: savedChange.from,
        deviceId,
        pending,
        mediaPending
      };
    }
    await db.sync_state.put({ ...state, device_id: deviceId });
    return { changed: false, storedDeviceId: stored, deviceId, pending, mediaPending };
  }

  await db.sync_state.put({ ...state, device_id: deviceId });
  if (pending > 0 || mediaPending > 0) {
    writePendingDeviceChange({ from: stored, to: deviceId });
    engine?.pauseForDeviceChange();
  } else {
    clearPendingDeviceChange();
  }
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
  clearPendingDeviceChange();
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
  clearPendingDeviceChange();
}

const RESET_SNAPSHOT_TABLES = [
  ...SYNCED_TABLES,
  'outbox',
  'schema_inbox',
  'schema_conflict'
] as const;

export interface LocalCopySnapshot {
  tables: Record<string, unknown[]>;
  pendingMedia: MediaCacheRow[];
  syncState: SyncStateRow | undefined;
  pendingDeviceChange: PendingDeviceChange | null;
}

/**
 * Captures the local copy before "이 기기 초기화" clears it. If the first full
 * pull fails for any reason (offline, 5xx, 401/403/426), the caller restores
 * this snapshot so no empty copy is left behind (F 6절).
 */
export async function snapshotLocalCopy(db: DimsDB): Promise<LocalCopySnapshot> {
  const tables: Record<string, unknown[]> = {};
  let pendingMedia: MediaCacheRow[] = [];
  let syncState: SyncStateRow | undefined;
  const tableNames = [...RESET_SNAPSHOT_TABLES];
  await db.transaction(
    'r',
    [...tableNames.map((name) => db.table(name)), db.media_cache, db.sync_state],
    async () => {
      for (const name of tableNames) {
        tables[name] = await db.table(name).toArray();
      }
      pendingMedia = await db.media_cache.where('uploaded').equals(0).toArray();
      syncState = await db.sync_state.get('singleton');
    }
  );
  return {
    tables,
    pendingMedia,
    syncState,
    pendingDeviceChange: readPendingDeviceChange()
  };
}

export async function restoreLocalCopy(db: DimsDB, snapshot: LocalCopySnapshot): Promise<void> {
  const tableNames = [...RESET_SNAPSHOT_TABLES];
  await db.transaction(
    'rw',
    [...tableNames.map((name) => db.table(name)), db.media_cache, db.sync_state],
    async () => {
      for (const name of tableNames) {
        const table = db.table(name) as Table<unknown, unknown>;
        await table.clear();
        const rows = snapshot.tables[name] ?? [];
        if (rows.length > 0) await table.bulkPut(rows);
      }
      await db.media_cache.where('uploaded').equals(0).delete();
      if (snapshot.pendingMedia.length > 0) await db.media_cache.bulkPut(snapshot.pendingMedia);
      await db.sync_state.clear();
      if (snapshot.syncState) await db.sync_state.put(snapshot.syncState);
    }
  );
  if (snapshot.pendingDeviceChange) {
    writePendingDeviceChange(snapshot.pendingDeviceChange);
  } else {
    clearPendingDeviceChange();
  }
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
  clearPendingDeviceChange();
}
