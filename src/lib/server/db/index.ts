import { resolve } from 'node:path';
import { DATA_DIR } from '$app/env/private';
import type { OpenedDatabase } from './client.js';
import { openInitializedDatabase } from './initialize.js';

let opened: OpenedDatabase | undefined;

/**
 * Opens the database only when the server actually starts (SvelteKit `init`),
 * never at module import/build time. Existing databases with pending
 * migrations are backed up first; failure aborts startup (G 4절, I 4절).
 */
export async function initializeDatabase(now = Date.now()): Promise<OpenedDatabase> {
  if (opened) {
    return opened;
  }

  opened = await openInitializedDatabase({
    dataDir: DATA_DIR,
    migrationsFolder: resolve(process.cwd(), 'drizzle'),
    now
  });
  return opened;
}

export function getDb() {
  if (!opened) {
    throw new Error('database is not initialized');
  }
  return opened.db;
}

/** For tests only. */
export function closeDatabaseForTest(): void {
  opened?.sqlite.close();
  opened = undefined;
}
