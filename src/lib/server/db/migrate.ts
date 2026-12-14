import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { readMigrationFiles, type MigrationMeta } from 'drizzle-orm/migrator';
import type { OpenedDatabase } from './client.js';

const MIGRATIONS_TABLE = '__drizzle_migrations';

export function pendingMigrations(
  opened: OpenedDatabase,
  migrationsFolder: string
): MigrationMeta[] {
  const migrations = readMigrationFiles({ migrationsFolder });
  const applied = opened.sqlite
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${MIGRATIONS_TABLE}'`)
    .get();

  if (!applied) {
    return migrations;
  }

  const row = opened.sqlite
    .prepare(`SELECT max(created_at) AS last FROM ${MIGRATIONS_TABLE}`)
    .get() as { last: number | null } | undefined;
  const lastApplied = row?.last ?? 0;

  return migrations.filter((migration) => migration.folderMillis > lastApplied);
}

export interface MigrationResult {
  pending: number;
  backupPath: string | null;
}

/**
 * Applies pending migrations (G 3~4절, I 4절).
 *
 * - New database or no pending migrations: no backup.
 * - Existing database with pending migrations: await SQLite `backup()` first.
 * - Backup failure: throws before any migration runs, so the caller can close
 *   the connection and abort startup.
 */
export async function migrateWithBackup(
  opened: OpenedDatabase,
  migrationsFolder: string,
  backupDir: string | null,
  now = Date.now()
): Promise<MigrationResult> {
  const pending = pendingMigrations(opened, migrationsFolder);
  if (pending.length === 0) {
    return { pending: 0, backupPath: null };
  }

  let backupPath: string | null = null;
  if (backupDir) {
    mkdirSync(backupDir, { recursive: true });
    const candidate = join(backupDir, `pre-migrate-${now}.db`);
    await opened.sqlite.backup(candidate);
    backupPath = candidate;
  }

  migrate(opened.db, { migrationsFolder });
  return { pending: pending.length, backupPath };
}
