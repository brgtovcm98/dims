import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/client.js';
import { acquireAppLock, appLockPath, readAppLock } from './lock.js';
import {
  createGracefulShutdownHandler,
  registerGracefulShutdown,
  SHUTDOWN_EXIT_CODE,
  type GracefulShutdownOptions
} from './shutdown.js';

const dirs: string[] = [];
const databases: OpenedDatabase[] = [];

afterEach(() => {
  for (const opened of databases.splice(0)) {
    if (opened.sqlite.open) opened.sqlite.close();
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function setup(now = Date.parse('2026-04-10T04:00:00.000Z')): {
  dataDir: string;
  db: OpenedDatabase;
} {
  const dataDir = mkdtempSync(join(tmpdir(), 'dims-shutdown-'));
  dirs.push(dataDir);
  const db = openDatabase(join(dataDir, 'srs.db'));
  databases.push(db);
  db.sqlite.exec('CREATE TABLE shutdown_probe (value INTEGER)');
  db.sqlite.exec('INSERT INTO shutdown_probe (value) VALUES (1)');
  acquireAppLock(dataDir, now);
  return { dataDir, db };
}

function fakeScheduler(running?: Promise<void>) {
  const stop = vi.fn();
  const waitForRunning = vi.fn(() => running);
  return { scheduler: { stop, waitForRunning }, stop, waitForRunning };
}

function fakeTimers() {
  const timers: Array<{ handler: () => void; delay: number; cleared: boolean }> = [];
  const setTimeoutFn = (handler: () => void, delay: number): ReturnType<typeof setTimeout> => {
    const timer = { handler, delay, cleared: false };
    timers.push(timer);
    return timer as unknown as ReturnType<typeof setTimeout>;
  };
  const clearTimeoutFn = (handle: ReturnType<typeof setTimeout>): void => {
    (handle as unknown as { cleared: boolean }).cleared = true;
  };
  return { timers, setTimeoutFn, clearTimeoutFn };
}

describe('graceful shutdown (G 2절 "정상 종료", I 8절)', () => {
  it('waits for an in-flight cycle, then closes DB, removes its own lock once and exits 0', async () => {
    const { dataDir, db } = setup();
    let finish!: () => void;
    const running = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const { scheduler, stop, waitForRunning } = fakeScheduler(running);
    const timers = fakeTimers();
    const exit = vi.fn();
    const onError = vi.fn();

    const handler = createGracefulShutdownHandler({
      db,
      dataDir,
      scheduler,
      timeoutMs: 1234,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
      exit,
      onError
    });

    const first = handler('SIGTERM');
    const second = handler('SIGINT');
    expect(second).toBe(first);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(waitForRunning).toHaveBeenCalledTimes(1);
    expect(timers.timers).toHaveLength(1);
    expect(timers.timers[0]!.delay).toBe(1234);

    // Cleanup must wait for the running cycle.
    expect(exit).not.toHaveBeenCalled();
    expect(db.sqlite.open).toBe(true);
    expect(existsSync(appLockPath(dataDir))).toBe(true);

    finish();
    await Promise.all([first, second]);

    expect(timers.timers[0]!.cleared).toBe(true);
    expect(onError).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(SHUTDOWN_EXIT_CODE);
    expect(db.sqlite.open).toBe(false);
    expect(existsSync(appLockPath(dataDir))).toBe(false);

    // A late duplicate signal after cleanup does not run it again.
    await handler('SIGTERM');
    expect(exit).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('gives up waiting after the timeout and still closes DB, removes its own lock and exits 0', async () => {
    const { dataDir, db } = setup();
    const never = new Promise<void>(() => undefined);
    const { scheduler, stop } = fakeScheduler(never);
    const timers = fakeTimers();
    const exit = vi.fn();
    const onError = vi.fn();

    const handler = createGracefulShutdownHandler({
      db,
      dataDir,
      scheduler,
      timeoutMs: 10_000,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
      exit,
      onError
    });

    const pending = handler('SIGTERM');
    expect(exit).not.toHaveBeenCalled();
    expect(timers.timers).toHaveLength(1);
    expect(timers.timers[0]!.delay).toBe(10_000);

    timers.timers[0]!.handler();
    await pending;

    expect(stop).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(SHUTDOWN_EXIT_CODE);
    expect(db.sqlite.open).toBe(false);
    expect(existsSync(appLockPath(dataDir))).toBe(false);
  });

  it('keeps a lock created by another pid while closing the DB', async () => {
    const { dataDir, db } = setup();
    const foreign = { pid: 999_999, started_at: 1234, hostname: hostname() };
    writeFileSync(appLockPath(dataDir), JSON.stringify(foreign));
    const { scheduler } = fakeScheduler();
    const exit = vi.fn();
    const onError = vi.fn();

    const handler = createGracefulShutdownHandler({
      db,
      dataDir,
      scheduler,
      exit,
      onError
    });
    await handler('SIGTERM');

    expect(onError).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(SHUTDOWN_EXIT_CODE);
    expect(db.sqlite.open).toBe(false);
    expect(existsSync(appLockPath(dataDir))).toBe(true);
    expect(readAppLock(dataDir)).toEqual(foreign);
  });

  it('runs cleanup once when adapter-node emits sveltekit:shutdown more than once', async () => {
    const { dataDir, db } = setup();
    const { scheduler, stop } = fakeScheduler();
    const exit = vi.fn();
    const listeners: Array<(reason?: string) => void> = [];
    const emitter = {
      on(event: 'sveltekit:shutdown', listener: (reason?: string) => void): unknown {
        expect(event).toBe('sveltekit:shutdown');
        listeners.push(listener);
        return undefined;
      }
    };

    const options: GracefulShutdownOptions = { db, dataDir, scheduler, exit };
    const handler = registerGracefulShutdown(options, emitter);
    expect(listeners).toHaveLength(1);

    listeners[0]!('SIGTERM');
    listeners[0]!('SIGINT');
    await handler();

    expect(stop).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(SHUTDOWN_EXIT_CODE);
    expect(db.sqlite.open).toBe(false);
    expect(existsSync(appLockPath(dataDir))).toBe(false);
  });
});
