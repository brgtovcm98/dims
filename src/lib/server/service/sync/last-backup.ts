import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DAILY_BACKUP_PATTERN = /^srs-\d{8}\.db$/;

/**
 * Last backup time for the pull response (F 4절, G 3절, C8 warning banner).
 * Only daily backups named `srs-YYYYMMDD.db` count; migration backups
 * (`pre-migrate-*.db`) are not the daily schedule. The newest mtime is more
 * reliable than the filename when a restore or manual copy happened.
 */
export function readLastBackupAt(dataDir: string): number | null {
  const backupDir = join(dataDir, 'backups');
  if (!existsSync(backupDir)) return null;

  let latest: number | null = null;
  for (const name of readdirSync(backupDir)) {
    if (!DAILY_BACKUP_PATTERN.test(name)) continue;
    const stat = statSync(join(backupDir, name));
    if (!stat.isFile()) continue;
    const value = stat.mtimeMs;
    if (latest === null || value > latest) latest = value;
  }
  return latest;
}
