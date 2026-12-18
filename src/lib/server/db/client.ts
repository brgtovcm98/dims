import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';

export function openDatabase(filename: string) {
  if (filename !== ':memory:') {
    mkdirSync(dirname(filename), { recursive: true });
  }

  const sqlite = new Database(filename);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');

  const db = drizzle(sqlite, { schema });
  return { db, sqlite };
}

export type OpenedDatabase = ReturnType<typeof openDatabase>;
export type AppDatabase = OpenedDatabase['db'];
export type DbExecutor = Pick<AppDatabase, 'select' | 'insert' | 'update' | 'delete'>;

/**
 * Closes the SQLite connection for graceful shutdown (G 2절 "정상 종료", I 8절).
 * Checkpoints the WAL first so `srs.db-wal` is folded back into `srs.db`, then
 * closes the connection. Safe to call when the connection is already closed.
 */
export function closeDatabaseConnection(opened: OpenedDatabase): void {
  if (!opened.sqlite.open) return;
  try {
    opened.sqlite.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    if (opened.sqlite.open) {
      opened.sqlite.close();
    }
  }
}
