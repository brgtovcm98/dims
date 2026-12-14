import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from './client.js';
import { migrateWithBackup } from './migrate.js';

const FULL_MIGRATIONS = resolve(process.cwd(), 'drizzle');
const NOW = 1_700_000_000_000;

const tempDirs: string[] = [];
const openDatabases: OpenedDatabase[] = [];

afterEach(() => {
  while (openDatabases.length > 0) {
    openDatabases.pop()?.sqlite.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function open(dir: string): OpenedDatabase {
  const opened = openDatabase(join(dir, 'srs.db'));
  openDatabases.push(opened);
  return opened;
}

/** Builds a migrations folder containing only the first N generated entries. */
function partialMigrationsFolder(count: number): string {
  const target = tempDir('dims-migrations-');
  mkdirSync(join(target, 'meta'), { recursive: true });

  const journal = JSON.parse(
    readFileSync(join(FULL_MIGRATIONS, 'meta', '_journal.json'), 'utf8')
  ) as { entries: Array<{ tag: string; [key: string]: unknown }> };
  const kept = journal.entries.slice(0, count);
  writeFileSync(
    join(target, 'meta', '_journal.json'),
    JSON.stringify({ ...journal, entries: kept })
  );

  for (const entry of kept) {
    copyFileSync(join(FULL_MIGRATIONS, `${entry.tag}.sql`), join(target, `${entry.tag}.sql`));
  }

  return target;
}

describe('migration backup', () => {
  it('does not back up a new database', async () => {
    const dir = tempDir('dims-db-');
    const opened = open(dir);

    const result = await migrateWithBackup(opened, FULL_MIGRATIONS, null, NOW);
    expect(result).toEqual({ pending: 2, backupPath: null });
    expect(existsSync(join(dir, 'backups'))).toBe(false);
  });

  it('does not back up when there are no pending migrations', async () => {
    const dir = tempDir('dims-db-');
    const opened = open(dir);
    await migrateWithBackup(opened, FULL_MIGRATIONS, null, NOW);

    const result = await migrateWithBackup(opened, FULL_MIGRATIONS, join(dir, 'backups'), NOW);
    expect(result).toEqual({ pending: 0, backupPath: null });
    expect(existsSync(join(dir, 'backups'))).toBe(false);
  });

  it('backs up an existing database before applying a pending migration', async () => {
    const dir = tempDir('dims-db-');
    const partial = partialMigrationsFolder(1);

    const first = open(dir);
    await migrateWithBackup(first, partial, null, NOW);
    first.sqlite.close();
    openDatabases.pop();

    const reopened = open(dir);
    const backupDir = join(dir, 'backups');
    const result = await migrateWithBackup(reopened, FULL_MIGRATIONS, backupDir, NOW);

    expect(result.pending).toBe(1);
    expect(result.backupPath).toBe(join(backupDir, `pre-migrate-${NOW}.db`));
    expect(statSync(result.backupPath!).size).toBeGreaterThan(0);
    expect(
      reopened.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'note_fts'").get()
    ).toBeDefined();
  });

  it('aborts without migrating when the backup fails', async () => {
    const dir = tempDir('dims-db-');
    const partial = partialMigrationsFolder(1);

    const first = open(dir);
    await migrateWithBackup(first, partial, null, NOW);
    first.sqlite.close();
    openDatabases.pop();

    const reopened = open(dir);
    const blocker = join(dir, 'blocker');
    writeFileSync(blocker, 'not a directory');

    await expect(
      migrateWithBackup(reopened, FULL_MIGRATIONS, join(blocker, 'backups'), NOW)
    ).rejects.toThrow();

    expect(
      reopened.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'note_fts'").get()
    ).toBeUndefined();

    const row = reopened.sqlite
      .prepare('SELECT max(created_at) AS last FROM __drizzle_migrations')
      .get() as { last: number };
    const journal = JSON.parse(readFileSync(join(partial, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ when: number }>;
    };
    expect(row.last).toBe(journal.entries[0].when);
  });
});
