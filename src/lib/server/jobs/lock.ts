import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';

export const APP_LOCK_FILE = 'app.lock';

export interface AppLockInfo {
  pid: number;
  started_at: number;
  hostname?: string;
}

export function appLockPath(dataDir: string): string {
  return join(dataDir, APP_LOCK_FILE);
}

export function readAppLock(dataDir: string): AppLockInfo | null {
  const path = appLockPath(dataDir);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<AppLockInfo>;
    if (
      typeof parsed.pid === 'number' &&
      Number.isSafeInteger(parsed.pid) &&
      parsed.pid > 0 &&
      typeof parsed.started_at === 'number'
    ) {
      const info: AppLockInfo = { pid: parsed.pid, started_at: parsed.started_at };
      if (typeof parsed.hostname === 'string' && parsed.hostname.length > 0) {
        info.hostname = parsed.hostname;
      }
      return info;
    }
  } catch {
    // Malformed lock files are reported by returning null; callers decide.
  }
  return null;
}

export function acquireAppLock(dataDir: string, now: number): void {
  mkdirSync(dataDir, { recursive: true });
  const path = appLockPath(dataDir);
  const temp = `${path}.tmp-${process.pid}-${now}`;
  writeFileSync(temp, JSON.stringify({ pid: process.pid, started_at: now, hostname: hostname() }));
  renameSync(temp, path);
}

export function releaseAppLock(dataDir: string): void {
  const path = appLockPath(dataDir);
  const current = readAppLock(dataDir);
  if (!current || current.pid !== process.pid) return;
  rmSync(path, { force: true });
}
