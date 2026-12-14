import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openDatabase, type OpenedDatabase } from './client.js';
import { migrateWithBackup } from './migrate.js';
import { seedInitialData } from './seed.js';

export interface InitializeDatabaseOptions {
  dataDir: string;
  migrationsFolder: string;
  now?: number;
}

/**
 * Startup path for the server database. Kept free of SvelteKit imports so the
 * backup/no-backup behavior can be tested with temporary directories.
 */
export async function openInitializedDatabase({
  dataDir,
  migrationsFolder,
  now = Date.now()
}: InitializeDatabaseOptions): Promise<OpenedDatabase> {
  mkdirSync(dataDir, { recursive: true });

  const databasePath = join(dataDir, 'srs.db');
  const isNewDatabase = !existsSync(databasePath);
  const opened = openDatabase(databasePath);

  try {
    await migrateWithBackup(
      opened,
      migrationsFolder,
      isNewDatabase ? null : join(dataDir, 'backups'),
      now
    );
    seedInitialData(opened, now);
    return opened;
  } catch (error) {
    opened.sqlite.close();
    throw error;
  }
}
