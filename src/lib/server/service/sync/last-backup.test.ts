import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readLastBackupAt } from './last-backup.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dims-last-backup-'));
  tempDirs.push(dir);
  return dir;
}

function touch(path: string, mtime: Date): void {
  writeFileSync(path, '');
  utimesSync(path, mtime, mtime);
}

describe('readLastBackupAt (G 3절)', () => {
  it('returns null when the backup directory is missing or has no daily backup', () => {
    const dir = tempDataDir();
    expect(readLastBackupAt(dir)).toBeNull();

    const backups = join(dir, 'backups');
    mkdirSync(backups);
    touch(join(backups, 'pre-migrate-1700000000000.db'), new Date('2026-01-03T00:00:00Z'));
    touch(join(backups, 'other.db'), new Date('2026-01-02T00:00:00Z'));
    touch(join(backups, 'srs-2026010.db'), new Date('2026-01-01T00:00:00Z'));
    expect(readLastBackupAt(dir)).toBeNull();
  });

  it('returns the newest mtime of daily srs-YYYYMMDD.db files and ignores pre-migrate backups', () => {
    const dir = tempDataDir();
    const backups = join(dir, 'backups');
    mkdirSync(backups);

    const older = new Date('2026-01-01T12:00:00Z');
    const newer = new Date('2026-01-02T12:00:00Z');
    const migrationBackup = new Date('2026-01-03T12:00:00Z');
    touch(join(backups, 'srs-20260101.db'), older);
    touch(join(backups, 'srs-20260102.db'), newer);
    touch(join(backups, 'pre-migrate-1700000000000.db'), migrationBackup);

    const value = readLastBackupAt(dir);
    expect(value).not.toBeNull();
    expect(Math.abs((value ?? 0) - newer.getTime())).toBeLessThan(10);
  });
});
