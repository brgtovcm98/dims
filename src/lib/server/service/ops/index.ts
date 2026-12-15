import {
  computeDiskUsage,
  getCachedUsage,
  getOpsRuntimeSnapshot,
  setCachedUsage,
  type DiskUsage
} from '../../jobs/ops-state.js';
import { readLastBackupInfo } from '../sync/last-backup.js';

export interface OpsStatus {
  last_backup_at: number | null;
  last_backup_size_bytes: number | null;
  last_backup_attempt_at: number | null;
  last_backup_error_at: number | null;
  last_purge_at: number | null;
  last_purge_error_at: number | null;
  usage_bytes: DiskUsage;
}

/**
 * Operational status for P07 / GET /api/v1/ops/status (E 2절, G 3·5절).
 * Returns byte totals and timestamps only — never paths, file names, card
 * content or tokens.
 */
export function status(input: { dataDir: string }): OpsStatus {
  const { dataDir } = input;
  const lastBackup = readLastBackupInfo(dataDir);
  const snapshot = getOpsRuntimeSnapshot(dataDir);

  let usage = getCachedUsage(dataDir);
  if (!usage) {
    usage = computeDiskUsage(dataDir);
    setCachedUsage(dataDir, usage);
  }

  return {
    last_backup_at: lastBackup?.at ?? null,
    last_backup_size_bytes: lastBackup?.size ?? null,
    last_backup_attempt_at: snapshot.lastBackupAttemptAt,
    last_backup_error_at: snapshot.lastBackupErrorAt,
    last_purge_at: snapshot.lastPurgeAt,
    last_purge_error_at: snapshot.lastPurgeErrorAt,
    usage_bytes: usage
  };
}
