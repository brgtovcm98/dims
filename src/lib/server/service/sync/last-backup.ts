import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Last backup time for the pull response (F 4절, C8 warning banner).
 * Backup files are named `srs-YYYYMMDD.db` (G 3절); the newest mtime is more
 * reliable than the filename when a restore or manual copy happened.
 */
export function readLastBackupAt(dataDir: string): number | null {
  const backupDir = join(dataDir, 'backups');
  if (!existsSync(backupDir)) return null;

  let latest: number | null = null;
  for (const name of readdirSync(backupDir)) {
    if (!name.endsWith('.db')) continue;
    const stat = statSync(join(backupDir, name));
    const value = stat.mtimeMs;
    if (latest === null || value > latest) latest = value;
  }
  return latest;
}
