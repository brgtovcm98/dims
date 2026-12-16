import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync
} from 'node:fs';
import { join } from 'node:path';
import { dayKey } from '../../core/time/day.js';
import type { OpenedDatabase } from '../db/client.js';
import { settings } from '../db/schema.js';
import { DAILY_BACKUP_PATTERN } from '../service/sync/last-backup.js';
import {
  computeDiskUsage,
  recordBackupAttempt,
  recordBackupFailure,
  recordBackupSuccess,
  setCachedUsage
} from './ops-state.js';
import { runPurgeJob, type PurgeJobResult } from './purge.js';

export interface BackupJobResult {
  status: 'created' | 'skipped';
  backup_path: string;
  backup_name: string;
  size_bytes: number;
  purged: PurgeJobResult | null;
}

/** Backup succeeded but the tombstone purge that follows it failed. */
export class PurgeJobError extends Error {
  constructor(cause: unknown) {
    super('purge job failed', { cause });
    this.name = 'PurgeJobError';
  }
}

export function backupFileName(now: number, timezone: string, dayStartHour: number): string {
  return `srs-${dayKey(now, timezone, dayStartHour).replace(/-/g, '')}.db`;
}

function previousMonthKeys(
  now: number,
  timezone: string,
  dayStartHour: number,
  count: number
): string[] {
  const today = dayKey(now, timezone, dayStartHour);
  const [year, month] = today.split('-').map(Number) as [number, number];
  const keys: string[] = [];
  for (let offset = 1; offset <= count; offset += 1) {
    const cursor = new Date(Date.UTC(year, month - 1 - offset, 1));
    keys.push(`${cursor.getUTCFullYear()}${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

/**
 * Retention rule from G 3절: newest 14 daily files by filename date, plus the
 * last daily file of each of the 12 completed calendar months before the
 * current local month (union). `pre-migrate-*.db` and other names are ignored.
 */
export function selectRetainedDailyBackupNames(
  names: readonly string[],
  now: number,
  timezone: string,
  dayStartHour: number
): Set<string> {
  const dated = names
    .filter((name) => DAILY_BACKUP_PATTERN.test(name))
    .map((name) => ({ name, date: name.slice(4, 12) }))
    .sort((left, right) => right.date.localeCompare(left.date));

  const keep = new Set<string>();
  for (const entry of dated.slice(0, 14)) {
    keep.add(entry.name);
  }

  const lastInMonth = new Map<string, string>();
  for (const entry of dated) {
    const monthKey = entry.date.slice(0, 6);
    if (!lastInMonth.has(monthKey)) lastInMonth.set(monthKey, entry.name);
  }
  for (const monthKey of previousMonthKeys(now, timezone, dayStartHour, 12)) {
    const name = lastInMonth.get(monthKey);
    if (name) keep.add(name);
  }
  return keep;
}

export function pruneDailyBackups(
  backupDir: string,
  now: number,
  timezone: string,
  dayStartHour: number
): string[] {
  if (!existsSync(backupDir)) return [];
  const names = readdirSync(backupDir);
  const keep = selectRetainedDailyBackupNames(names, now, timezone, dayStartHour);
  const removed: string[] = [];
  for (const name of names) {
    if (!DAILY_BACKUP_PATTERN.test(name) || keep.has(name)) continue;
    const path = join(backupDir, name);
    unlinkSync(path);
    removed.push(name);
  }
  return removed;
}

/**
 * Daily backup + retention + disk usage cache + tombstone purge (G 3절, I 8절).
 * Same-day target files are treated as an already successful backup: neither
 * recreated nor followed by another purge. Job functions receive `now`.
 */
export async function runBackupJob(input: {
  db: OpenedDatabase;
  dataDir: string;
  now: number;
}): Promise<BackupJobResult> {
  const { db, dataDir, now } = input;
  recordBackupAttempt(dataDir, now);

  const row = db.db.select().from(settings).get();
  if (!row) throw new Error('settings row is missing');
  const backupDir = join(dataDir, 'backups');
  const backupName = backupFileName(now, row.timezone, row.dayStartHour);
  const backupPath = join(backupDir, backupName);

  if (existsSync(backupPath)) {
    recordBackupSuccess(dataDir, now);
    return {
      status: 'skipped',
      backup_path: backupPath,
      backup_name: backupName,
      size_bytes: statSync(backupPath).size,
      purged: null
    };
  }

  let sizeBytes: number;
  try {
    mkdirSync(backupDir, { recursive: true });
    const tempPath = join(backupDir, `.${backupName}.tmp-${process.pid}-${now}`);
    try {
      if (existsSync(tempPath)) rmSync(tempPath, { force: true });
      await db.sqlite.backup(tempPath);
      renameSync(tempPath, backupPath);
    } catch (error) {
      rmSync(tempPath, { force: true });
      throw error;
    }
    pruneDailyBackups(backupDir, now, row.timezone, row.dayStartHour);
    sizeBytes = statSync(backupPath).size;
    setCachedUsage(dataDir, computeDiskUsage(dataDir));
    recordBackupSuccess(dataDir, now);
  } catch (error) {
    recordBackupFailure(dataDir, now);
    throw error;
  }

  // G 3절: tombstones are purged only immediately after a fresh backup success.
  // Purge failure keeps the backup success and is reported as a separate
  // purge failure, never as backup_failed (G 3절, I 8절).
  let purged: PurgeJobResult;
  try {
    purged = runPurgeJob({ db, dataDir, now });
  } catch (error) {
    throw new PurgeJobError(error);
  }

  return {
    status: 'created',
    backup_path: backupPath,
    backup_name: backupName,
    size_bytes: sizeBytes,
    purged
  };
}
