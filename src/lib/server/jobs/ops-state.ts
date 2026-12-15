import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface DiskUsage {
  db: number;
  media: number;
  backups: number;
}

export interface OpsRuntimeSnapshot {
  lastBackupAttemptAt: number | null;
  lastBackupErrorAt: number | null;
  lastPurgeAt: number | null;
  lastPurgeErrorAt: number | null;
  usage: DiskUsage | null;
}

type OpsRuntimeState = OpsRuntimeSnapshot;

const states = new Map<string, OpsRuntimeState>();

function keyOf(dataDir: string): string {
  return resolve(dataDir);
}

function stateFor(dataDir: string): OpsRuntimeState {
  const key = keyOf(dataDir);
  let state = states.get(key);
  if (!state) {
    state = {
      lastBackupAttemptAt: null,
      lastBackupErrorAt: null,
      lastPurgeAt: null,
      lastPurgeErrorAt: null,
      usage: null
    };
    states.set(key, state);
  }
  return state;
}

function sumFiles(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  let entries;
  try {
    if (!statSync(dir).isDirectory()) return 0;
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      total += sumFiles(path);
    } else if (entry.isFile()) {
      try {
        total += statSync(path).size;
      } catch {
        // A file removed while scanning should not fail the status request.
      }
    }
  }
  return total;
}

function fileSize(path: string): number {
  try {
    if (!existsSync(path)) return 0;
    const stat = statSync(path);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

/** G 5절, I 5절: byte totals only; callers never expose paths. */
export function computeDiskUsage(dataDir: string): DiskUsage {
  return {
    db:
      fileSize(join(dataDir, 'srs.db')) +
      fileSize(join(dataDir, 'srs.db-wal')) +
      fileSize(join(dataDir, 'srs.db-shm')),
    media: sumFiles(join(dataDir, 'media')),
    backups: sumFiles(join(dataDir, 'backups'))
  };
}

export function recordBackupAttempt(dataDir: string, now: number): void {
  stateFor(dataDir).lastBackupAttemptAt = now;
}

export function recordBackupSuccess(dataDir: string, now: number): void {
  const state = stateFor(dataDir);
  state.lastBackupErrorAt = null;
  state.lastBackupAttemptAt = now;
}

export function recordBackupFailure(dataDir: string, now: number): void {
  const state = stateFor(dataDir);
  state.lastBackupAttemptAt = now;
  state.lastBackupErrorAt = now;
}

export function recordPurgeSuccess(dataDir: string, now: number): void {
  const state = stateFor(dataDir);
  state.lastPurgeAt = now;
  state.lastPurgeErrorAt = null;
}

export function recordPurgeFailure(dataDir: string, now: number): void {
  const state = stateFor(dataDir);
  state.lastPurgeErrorAt = now;
}

export function getCachedUsage(dataDir: string): DiskUsage | null {
  const usage = stateFor(dataDir).usage;
  return usage ? { ...usage } : null;
}

export function setCachedUsage(dataDir: string, usage: DiskUsage): void {
  stateFor(dataDir).usage = { ...usage };
}

export function getOpsRuntimeSnapshot(dataDir: string): OpsRuntimeSnapshot {
  const state = stateFor(dataDir);
  return {
    lastBackupAttemptAt: state.lastBackupAttemptAt,
    lastBackupErrorAt: state.lastBackupErrorAt,
    lastPurgeAt: state.lastPurgeAt,
    lastPurgeErrorAt: state.lastPurgeErrorAt,
    usage: state.usage ? { ...state.usage } : null
  };
}

/** Test seam. */
export function resetOpsRuntimeForTest(dataDir?: string): void {
  if (dataDir === undefined) {
    states.clear();
  } else {
    states.delete(keyOf(dataDir));
  }
}
