import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const DAILY_BACKUP_PATTERN = /^srs-\d{8}\.db$/;

export interface DailyBackupInfo {
  path: string;
  at: number;
  size: number;
}

/**
 * Newest daily backup (`srs-YYYYMMDD.db`) by mtime. Migration backups
 * (`pre-migrate-*.db`) are not part of the daily schedule (G 3절, I 5절).
 */
export function readLastBackupInfo(dataDir: string): DailyBackupInfo | null {
  const backupDir = join(dataDir, 'backups');
  if (!existsSync(backupDir)) return null;
  try {
    if (!statSync(backupDir).isDirectory()) return null;
  } catch {
    return null;
  }

  let latest: DailyBackupInfo | null = null;
  let names: string[];
  try {
    names = readdirSync(backupDir);
  } catch {
    return null;
  }
  for (const name of names) {
    if (!DAILY_BACKUP_PATTERN.test(name)) continue;
    const path = join(backupDir, name);
    try {
      const stat = statSync(path);
      if (!stat.isFile()) continue;
      const value = stat.mtimeMs;
      if (latest === null || value > latest.at) {
        latest = { path, at: value, size: stat.size };
      }
    } catch {
      // Ignore a file that disappeared while scanning.
    }
  }
  return latest;
}

/**
 * Last backup time for the pull response (F 4절, G 3절, C8 warning banner).
 * Only daily backups named `srs-YYYYMMDD.db` count; migration backups
 * (`pre-migrate-*.db`) are not the daily schedule. The newest mtime is more
 * reliable than the filename when a restore or manual copy happened.
 */
export function readLastBackupAt(dataDir: string): number | null {
  return readLastBackupInfo(dataDir)?.at ?? null;
}
