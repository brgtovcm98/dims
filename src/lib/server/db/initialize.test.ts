import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from './client.js';
import { openInitializedDatabase } from './initialize.js';
import { settings } from './schema.js';

const FULL_MIGRATIONS = resolve(process.cwd(), 'drizzle');
const NOW = 1_700_000_000_000;

const tempDirs: string[] = [];

afterEach(() => {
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

function partialMigrationsFolder(): string {
  const target = tempDir('dims-migrations-');
  mkdirSync(join(target, 'meta'), { recursive: true });

  const journal = JSON.parse(
    readFileSync(join(FULL_MIGRATIONS, 'meta', '_journal.json'), 'utf8')
  ) as { entries: Array<{ tag: string; [key: string]: unknown }> };
  const kept = journal.entries.slice(0, 1);
  writeFileSync(
    join(target, 'meta', '_journal.json'),
    JSON.stringify({ ...journal, entries: kept })
  );
  copyFileSync(join(FULL_MIGRATIONS, `${kept[0].tag}.sql`), join(target, `${kept[0].tag}.sql`));
  return target;
}

describe('database startup', () => {
  it('does not create a backup for a new database and seeds initial rows', async () => {
    const dataDir = tempDir('dims-data-');
    const opened = await openInitializedDatabase({
      dataDir,
      migrationsFolder: FULL_MIGRATIONS,
      now: NOW
    });

    expect(existsSync(join(dataDir, 'backups'))).toBe(false);
    expect(opened.db.select().from(settings).get()?.id).toBe('singleton');
    opened.sqlite.close();
  });

  it('backs up an existing database before applying pending migrations', async () => {
    const dataDir = tempDir('dims-data-');
    const partial = partialMigrationsFolder();

    const first = await openInitializedDatabase({
      dataDir,
      migrationsFolder: partial,
      now: NOW
    });
    first.sqlite.close();

    const reopened = await openInitializedDatabase({
      dataDir,
      migrationsFolder: FULL_MIGRATIONS,
      now: NOW
    });
    expect(existsSync(join(dataDir, 'backups', `pre-migrate-${NOW}.db`))).toBe(true);
    expect(
      reopened.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'note_fts'").get()
    ).toBeDefined();
    reopened.sqlite.close();
  });

  it('aborts startup and closes the connection when the backup fails', async () => {
    const dataDir = tempDir('dims-data-');
    const partial = partialMigrationsFolder();

    const first = await openInitializedDatabase({
      dataDir,
      migrationsFolder: partial,
      now: NOW
    });
    first.sqlite.close();

    writeFileSync(join(dataDir, 'backups'), 'blocks the backup directory');

    await expect(
      openInitializedDatabase({ dataDir, migrationsFolder: FULL_MIGRATIONS, now: NOW })
    ).rejects.toThrow();

    const reopened = openDatabase(join(dataDir, 'srs.db'));
    expect(
      reopened.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'note_fts'").get()
    ).toBeUndefined();
    reopened.sqlite.close();
  });
});
