import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { openDatabase, type OpenedDatabase } from './client.js';
import { seedInitialData } from './seed.js';

export interface TestDatabase extends OpenedDatabase {
  dir: string;
  cleanup: () => void;
}

export function createTestDatabase(now = 1_700_000_000_000): TestDatabase {
  const dir = mkdtempSync(join(tmpdir(), 'dims-db-'));
  const opened = openDatabase(join(dir, 'test.db'));
  migrate(opened.db, { migrationsFolder: resolve(process.cwd(), 'drizzle') });
  seedInitialData(opened, now);

  return {
    ...opened,
    dir,
    cleanup: () => {
      opened.sqlite.close();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}
