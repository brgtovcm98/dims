/** Sync cursor helpers (B 6절 `sync_state`). */
import type { DimsDB } from '../db/dexie.js';
import { INITIAL_SYNC_STATE } from '../db/mappers.js';
import type { SyncStateRow } from '../db/tables.js';

export async function getSyncState(db: DimsDB): Promise<SyncStateRow> {
  const row = await db.sync_state.get('singleton');
  if (row) return row;
  const initial = { ...INITIAL_SYNC_STATE };
  await db.sync_state.put(initial);
  return initial;
}

export async function patchSyncState(
  db: DimsDB,
  patch: Partial<Omit<SyncStateRow, 'id'>>
): Promise<SyncStateRow> {
  const current = await getSyncState(db);
  const next = { ...current, ...patch, id: 'singleton' as const };
  await db.sync_state.put(next);
  return next;
}
