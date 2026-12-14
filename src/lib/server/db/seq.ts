import { eq } from 'drizzle-orm';
import type { DbExecutor } from './client.js';
import { serverSyncState } from './schema.js';

export const SERVER_SYNC_STATE_ID = 'singleton';

export function nextServerSeq(db: DbExecutor): number {
  const row = db
    .select({ lastSeq: serverSyncState.lastSeq })
    .from(serverSyncState)
    .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
    .get();

  if (!row) {
    throw new Error('server_sync_state is not initialized');
  }

  const next = row.lastSeq + 1;
  db.update(serverSyncState)
    .set({ lastSeq: next })
    .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
    .run();
  return next;
}
