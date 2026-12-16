import Database from 'better-sqlite3';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import type { OpenedDatabase } from '../db/client.js';
import { openInitializedDatabase } from '../db/initialize.js';
import { deck, settings } from '../db/schema.js';
import { status as opsStatus } from '../service/ops/index.js';
import {
  backupFileName,
  pruneDailyBackups,
  PurgeJobError,
  runBackupJob,
  selectRetainedDailyBackupNames
} from './backup.js';
import { resetOpsRuntimeForTest } from './ops-state.js';

const FULL_MIGRATIONS = resolve(process.cwd(), 'drizzle');
const DAY = 24 * 60 * 60 * 1000;
const BASE_NOW = Date.parse('2026-02-01T00:00:00.000Z');

interface Fixture {
  dataDir: string;
  opened: OpenedDatabase;
}

const fixtures: Fixture[] = [];
const extraDirs: string[] = [];

afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    resetOpsRuntimeForTest(fixture.dataDir);
    fixture.opened.sqlite.close();
    rmSync(fixture.dataDir, { recursive: true, force: true });
  }
  for (const dir of extraDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function setup(): Promise<Fixture> {
  const dataDir = mkdtempSync(join(tmpdir(), 'dims-backup-job-'));
  const opened = await openInitializedDatabase({
    dataDir,
    migrationsFolder: FULL_MIGRATIONS,
    now: BASE_NOW
  });
  const fixture = { dataDir, opened };
  fixtures.push(fixture);
  return fixture;
}

function setSchedule(opened: OpenedDatabase, timezone: string, dayStartHour: number): void {
  opened.db.update(settings).set({ timezone, dayStartHour }).run();
}

function formatDate(utc: number): string {
  const date = new Date(utc);
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(
    date.getUTCDate()
  ).padStart(2, '0')}`;
}

describe('backup retention rule (G 3절)', () => {
  it('keeps the newest 14 daily files plus each of the last 12 completed months last daily', () => {
    const names: string[] = [];
    const first = Date.parse('2025-05-01T00:00:00.000Z');
    const last = Date.parse('2026-06-14T00:00:00.000Z');
    for (let cursor = first; cursor <= last; cursor += DAY) {
      names.push(`srs-${formatDate(cursor)}.db`);
    }
    names.push('pre-migrate-1790000000000.db', 'other.db');
    const now = Date.parse('2026-06-15T05:30:00.000Z');

    const keep = selectRetainedDailyBackupNames(names, now, 'UTC', 5);
    expect(keep.size).toBe(26);
    for (let day = 1; day <= 14; day += 1) {
      expect(keep.has(`srs-202606${String(day).padStart(2, '0')}.db`)).toBe(true);
    }
    const monthLastDays = [
      '20250630',
      '20250731',
      '20250831',
      '20250930',
      '20251031',
      '20251130',
      '20251231',
      '20260131',
      '20260228',
      '20260331',
      '20260430',
      '20260531'
    ];
    for (const date of monthLastDays) {
      expect(keep.has(`srs-${date}.db`)).toBe(true);
    }
    expect(keep.has('srs-20250629.db')).toBe(false);
    expect(keep.has('srs-20260530.db')).toBe(false);
    expect(keep.has('pre-migrate-1790000000000.db')).toBe(false);
    expect(keep.has('other.db')).toBe(false);
  });

  it('computes filenames from the configured local day boundary', () => {
    expect(backupFileName(Date.parse('2026-02-03T05:30:00.000Z'), 'UTC', 5)).toBe(
      'srs-20260203.db'
    );
    // 06:30 in America/New_York (EST, UTC-5) is 11:30Z; the local date is explicit.
    expect(backupFileName(Date.parse('2026-02-03T11:30:00.000Z'), 'America/New_York', 6)).toBe(
      'srs-20260203.db'
    );
  });
});

describe('daily backup job (G 3절, I 8절)', () => {
  it('creates a consistent same-day backup, prunes old daily files, updates status and runs purge', async () => {
    const { dataDir, opened } = await setup();
    setSchedule(opened, 'UTC', 5);
    const now = Date.parse('2026-02-03T05:30:00.000Z');
    const backupDir = join(dataDir, 'backups');
    mkdirSync(backupDir, { recursive: true });
    for (let day = 1; day <= 15; day += 1) {
      writeFileSync(join(backupDir, `srs-202401${String(day).padStart(2, '0')}.db`), `old-${day}`);
    }
    writeFileSync(join(backupDir, 'pre-migrate-123.db'), 'migration');
    mkdirSync(join(dataDir, 'media', 'ab'), { recursive: true });
    writeFileSync(join(dataDir, 'media', 'ab', 'media.bin'), '0123456789');

    const result = await runBackupJob({ db: opened, dataDir, now });
    expect(result.status).toBe('created');
    expect(result.backup_name).toBe('srs-20260203.db');
    expect(result.backup_path).toBe(join(backupDir, 'srs-20260203.db'));
    expect(result.size_bytes).toBe(statSync(result.backup_path).size);
    expect(result.purged).not.toBeNull();

    const backup = new Database(result.backup_path, { readonly: true });
    try {
      expect(backup.prepare('PRAGMA quick_check').get()).toEqual({ quick_check: 'ok' });
      expect(backup.prepare('SELECT count(*) AS n FROM settings').get()).toEqual({ n: 1 });
    } finally {
      backup.close();
    }

    expect(() => statSync(join(backupDir, 'srs-20240101.db'))).toThrow();
    expect(statSync(join(backupDir, 'pre-migrate-123.db')).size).toBe(9);

    const status = opsStatus({ dataDir });
    const stat = statSync(result.backup_path);
    expect(status.last_backup_at).toBe(stat.mtimeMs);
    expect(status.last_backup_size_bytes).toBe(stat.size);
    expect(status.last_backup_attempt_at).toBe(now);
    expect(status.last_backup_error_at).toBeNull();
    expect(status.last_purge_at).toBe(now);
    expect(status.last_purge_error_at).toBeNull();
    expect(status.usage_bytes.db).toBeGreaterThan(0);
    expect(status.usage_bytes.media).toBe(10);
    expect(status.usage_bytes.backups).toBeGreaterThanOrEqual(stat.size);
    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain(dataDir);
    expect(serialized).not.toContain('srs-20260203');
    expect(serialized).not.toContain('media.bin');

    // Same local day: skip without recreating the file or purging new tombstones.
    const oldTime = new Date('2026-01-01T00:00:00Z');
    utimesSync(result.backup_path, oldTime, oldTime);
    const sameDay = Date.parse('2026-02-03T09:00:00.000Z');
    const oldDeletion = sameDay - 31 * DAY;
    opened.db
      .insert(deck)
      .values({
        id: 'deck-old',
        createdAt: oldDeletion,
        updatedAt: oldDeletion,
        deletedAt: oldDeletion,
        deviceId: 'device-1',
        serverSeq: 999,
        groupName: null,
        name: 'Old',
        description: ''
      })
      .run();
    const skipped = await runBackupJob({ db: opened, dataDir, now: sameDay });
    expect(skipped.status).toBe('skipped');
    expect(skipped.purged).toBeNull();
    expect(statSync(result.backup_path).mtimeMs).toBe(oldTime.getTime());
    expect(opened.db.select().from(deck).where(eq(deck.id, 'deck-old')).get()).toBeDefined();
  });

  it('does not purge when the backup fails and records the failure timestamp', async () => {
    const { dataDir, opened } = await setup();
    setSchedule(opened, 'UTC', 5);
    const now = Date.parse('2026-02-03T05:30:00.000Z');
    const oldDeletion = now - 31 * DAY;
    opened.db
      .insert(deck)
      .values({
        id: 'deck-old',
        createdAt: oldDeletion,
        updatedAt: oldDeletion,
        deletedAt: oldDeletion,
        deviceId: 'device-1',
        serverSeq: 1,
        groupName: null,
        name: 'Old',
        description: ''
      })
      .run();
    writeFileSync(join(dataDir, 'backups'), 'blocks backup directory');

    await expect(runBackupJob({ db: opened, dataDir, now })).rejects.toThrow();
    expect(opened.db.select().from(deck).where(eq(deck.id, 'deck-old')).get()).toBeDefined();

    const status = opsStatus({ dataDir });
    expect(status.last_backup_at).toBeNull();
    expect(status.last_backup_size_bytes).toBeNull();
    expect(status.last_backup_attempt_at).toBe(now);
    expect(status.last_backup_error_at).toBe(now);
    expect(status.last_purge_at).toBeNull();
    expect(status.last_purge_error_at).toBeNull();
  });

  it('keeps backup success and records only the purge failure when purge fails after a fresh backup', async () => {
    const { dataDir, opened } = await setup();
    setSchedule(opened, 'UTC', 5);
    const now = Date.parse('2026-02-03T05:30:00.000Z');
    opened.sqlite.exec('DROP TABLE server_sync_state');

    await expect(runBackupJob({ db: opened, dataDir, now })).rejects.toBeInstanceOf(PurgeJobError);
    const backupPath = join(dataDir, 'backups', 'srs-20260203.db');
    expect(statSync(backupPath).size).toBeGreaterThan(0);

    const status = opsStatus({ dataDir });
    expect(status.last_backup_at).toBe(statSync(backupPath).mtimeMs);
    expect(status.last_backup_attempt_at).toBe(now);
    expect(status.last_backup_error_at).toBeNull();
    expect(status.last_purge_at).toBeNull();
    expect(status.last_purge_error_at).toBe(now);
  });

  it('clears a leftover temp backup and treats a missing backup directory as empty', async () => {
    const { dataDir, opened } = await setup();
    setSchedule(opened, 'UTC', 5);
    const now = Date.parse('2026-02-03T05:30:00.000Z');
    const backupDir = join(dataDir, 'backups');
    mkdirSync(backupDir, { recursive: true });
    const backupName = backupFileName(now, 'UTC', 5);
    const tempPath = join(backupDir, `.${backupName}.tmp-${process.pid}-${now}`);
    writeFileSync(tempPath, 'stale temp');

    const result = await runBackupJob({ db: opened, dataDir, now });
    expect(result.status).toBe('created');
    expect(existsSync(result.backup_path)).toBe(true);
    expect(existsSync(tempPath)).toBe(false);

    const missingDir = join(dataDir, 'not-created');
    expect(pruneDailyBackups(missingDir, now, 'UTC', 5)).toEqual([]);
  });

  it('prunes only daily files outside the retention set', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dims-prune-'));
    extraDirs.push(dir);
    const dailyNames: string[] = [];
    for (let day = 1; day <= 16; day += 1) {
      const name = `srs-202401${String(day).padStart(2, '0')}.db`;
      dailyNames.push(name);
      writeFileSync(join(dir, name), name);
    }
    writeFileSync(join(dir, 'pre-migrate-1700000000000.db'), 'migration');
    writeFileSync(join(dir, 'notes.txt'), 'other');
    const removed = pruneDailyBackups(dir, Date.parse('2026-01-03T05:30:00Z'), 'UTC', 5);
    expect(removed.sort()).toEqual(['srs-20240101.db', 'srs-20240102.db']);
    expect(dailyNames.filter((name) => !removed.includes(name))).toHaveLength(14);
    expect(statSync(join(dir, 'pre-migrate-1700000000000.db')).size).toBeGreaterThan(0);
    expect(statSync(join(dir, 'notes.txt')).size).toBeGreaterThan(0);
  });
});
