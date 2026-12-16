import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  acquireAppLock,
  appLockPath,
  readAppLock,
  releaseAppLock,
  type AppLockInfo
} from './lock.js';

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dims-lock-'));
  dirs.push(dir);
  return dir;
}

describe('app lock file (G 3절, I 8절)', () => {
  it('writes pid, started_at and hostname atomically and releases its own lock', () => {
    const dir = tempDir();
    const now = Date.parse('2026-04-10T04:00:00.000Z');
    acquireAppLock(dir, now);

    const raw = JSON.parse(readFileSync(appLockPath(dir), 'utf8')) as AppLockInfo;
    expect(raw).toEqual({ pid: process.pid, started_at: now, hostname: hostname() });
    expect(readAppLock(dir)).toEqual({ pid: process.pid, started_at: now, hostname: hostname() });

    releaseAppLock(dir);
    expect(existsSync(appLockPath(dir))).toBe(false);
    expect(readAppLock(dir)).toBeNull();
  });

  it('reads a legacy lock without hostname but does not invent one', () => {
    const dir = tempDir();
    writeFileSync(
      appLockPath(dir),
      JSON.stringify({ pid: 1234, started_at: Date.parse('2026-04-10T04:00:00.000Z') })
    );
    const lock = readAppLock(dir);
    expect(lock).toEqual({ pid: 1234, started_at: Date.parse('2026-04-10T04:00:00.000Z') });
    expect('hostname' in lock!).toBe(false);
  });
});
