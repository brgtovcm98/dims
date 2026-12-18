import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpenedDatabase } from '../db/client.js';
import { openInitializedDatabase } from '../db/initialize.js';
import { settings } from '../db/schema.js';
import { resetOpsRuntimeForTest } from './ops-state.js';
import { createJobScheduler } from './scheduler.js';

const FULL_MIGRATIONS = resolve(process.cwd(), 'drizzle');
const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;

interface Fixture {
  dataDir: string;
  opened: OpenedDatabase;
}

const fixtures: Fixture[] = [];

afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    resetOpsRuntimeForTest(fixture.dataDir);
    fixture.opened.sqlite.close();
    rmSync(fixture.dataDir, { recursive: true, force: true });
  }
});

async function setup(now: number, timezone = 'UTC', dayStartHour = 5): Promise<Fixture> {
  const dataDir = mkdtempSync(join(tmpdir(), 'dims-scheduler-'));
  const opened = await openInitializedDatabase({
    dataDir,
    migrationsFolder: FULL_MIGRATIONS,
    now
  });
  opened.db.update(settings).set({ timezone, dayStartHour }).run();
  const fixture = { dataDir, opened };
  fixtures.push(fixture);
  return fixture;
}

interface FakeTimer {
  id: number;
  delay: number;
  cleared: boolean;
  handler: () => unknown;
}

function fakeTimers() {
  let nextId = 0;
  const timers: FakeTimer[] = [];
  return {
    timers,
    active() {
      return timers.filter((timer) => !timer.cleared);
    },
    setTimeoutFn: ((handler: () => unknown, delay: number) => {
      const timer: FakeTimer = { id: (nextId += 1), delay, cleared: false, handler };
      timers.push(timer);
      return timer;
    }) as unknown as (handler: () => void, delay: number) => ReturnType<typeof setTimeout>,
    clearTimeoutFn: ((handle: unknown) => {
      (handle as FakeTimer).cleared = true;
    }) as (handle: ReturnType<typeof setTimeout>) => void
  };
}

async function waitFor(condition: () => boolean, timeoutMs = 5_000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((resolveWait) => setTimeout(resolveWait, 10));
  }
}

describe('in-process job scheduler (I 8절)', () => {
  it('runs once immediately when there is no backup record, schedules day_start_hour+30 local, runs backup and cleans expired sessions, then reschedules', async () => {
    let now = Date.parse('2026-04-10T04:00:00.000Z');
    const { dataDir, opened } = await setup(now);
    const fake = fakeTimers();

    // Seed one expired session to verify the daily session cleanup hook.
    opened.db.run(sql`INSERT INTO device (id, name) VALUES (${'device-1'}, ${'Phone'})`);
    opened.db.run(
      sql`INSERT INTO session (id, token_hash, device_id, created_at, expires_at, last_seen_at)
          VALUES (${'expired'}, ${'hash'}, ${'device-1'}, ${now - 10}, ${now - 1}, ${now - 10})`
    );

    const scheduler = createJobScheduler({
      db: opened,
      dataDir,
      clock: () => now,
      setTimeoutFn: fake.setTimeoutFn,
      clearTimeoutFn: fake.clearTimeoutFn
    });
    scheduler.start();

    // No backup record: run once immediately without waiting for a timer.
    await waitFor(() => existsSync(join(dataDir, 'backups', 'srs-20260409.db')));
    await waitFor(() => fake.active().length === 1);
    expect(fake.active()[0]!.delay).toBe(90 * MINUTE);
    expect(opened.sqlite.prepare('SELECT id FROM session').all()).toEqual([]);

    // Seed another expired session before the regular 05:30 timer fires.
    opened.db.run(
      sql`INSERT INTO session (id, token_hash, device_id, created_at, expires_at, last_seen_at)
          VALUES (${'expired-2'}, ${'hash-2'}, ${'device-1'}, ${now - 10}, ${now - 1}, ${now - 10})`
    );

    const firstTimer = fake.active()[0]!;
    now += firstTimer.delay;
    firstTimer.cleared = true;
    const cycle = firstTimer.handler() as Promise<void>;
    expect(scheduler.waitForRunning()).toBe(cycle);
    await cycle;
    expect(scheduler.waitForRunning()).toBeUndefined();

    expect(existsSync(join(dataDir, 'backups', 'srs-20260410.db'))).toBe(true);
    expect(fake.active()).toHaveLength(1);
    expect(fake.active()[0]!.delay).toBe(DAY);
    const sessions = opened.sqlite.prepare('SELECT id FROM session').all();
    expect(sessions).toEqual([]);

    scheduler.stop();
    expect(fake.active()).toHaveLength(0);
  });

  it('exposes the in-flight startup cycle for shutdown waits and clears it when finished', async () => {
    const now = Date.parse('2026-04-10T04:00:00.000Z');
    const { dataDir, opened } = await setup(now);
    const fake = fakeTimers();
    const scheduler = createJobScheduler({
      db: opened,
      dataDir,
      clock: () => now,
      setTimeoutFn: fake.setTimeoutFn,
      clearTimeoutFn: fake.clearTimeoutFn
    });

    scheduler.start();
    const running = scheduler.waitForRunning();
    expect(running).toBeInstanceOf(Promise);
    scheduler.stop();

    await running;
    expect(scheduler.waitForRunning()).toBeUndefined();
    expect(fake.active()).toHaveLength(0);
  });

  it('runs once immediately on startup when the last daily backup is older than 24 hours', async () => {
    const now = Date.parse('2026-04-10T04:00:00.000Z');
    const { dataDir, opened } = await setup(now);
    const backupDir = join(dataDir, 'backups');
    const oldBackup = join(backupDir, 'srs-20260408.db');
    mkdirSync(backupDir, { recursive: true });
    writeFileSync(oldBackup, 'old');
    const oldDate = new Date(now - 25 * 60 * 60 * 1000);
    utimesSync(oldBackup, oldDate, oldDate);

    const fake = fakeTimers();
    const scheduler = createJobScheduler({
      db: opened,
      dataDir,
      clock: () => now,
      setTimeoutFn: fake.setTimeoutFn,
      clearTimeoutFn: fake.clearTimeoutFn
    });
    scheduler.start();

    await waitFor(() => existsSync(join(backupDir, 'srs-20260409.db')));
    await waitFor(() => fake.active().length === 1);
    expect(fake.active()[0]!.delay).toBe(90 * MINUTE);
    expect(existsSync(oldBackup)).toBe(true);
    scheduler.stop();
  });

  it('logs a backup failure without the error message, records status and schedules a 1-hour retry', async () => {
    const now = Date.parse('2026-04-10T04:00:00.000Z');
    const { dataDir, opened } = await setup(now);
    writeFileSync(join(dataDir, 'backups'), 'blocks the backup directory');
    const fake = fakeTimers();
    const logError = vi.fn();
    const scheduler = createJobScheduler({
      db: opened,
      dataDir,
      clock: () => now,
      setTimeoutFn: fake.setTimeoutFn,
      clearTimeoutFn: fake.clearTimeoutFn,
      logError
    });

    scheduler.start();
    await waitFor(() => logError.mock.calls.length === 1);
    await waitFor(() => fake.active().length === 1);

    expect(logError).toHaveBeenCalledTimes(1);
    const logged = logError.mock.calls[0]![0] as {
      job: string;
      now: number;
      error: unknown;
    };
    expect(logged.job).toBe('backup');
    expect(logged.now).toBe(now);
    expect(logged.error).toBeInstanceOf(Error);
    expect(fake.active()[0]!.delay).toBe(60 * MINUTE);

    const status = (await import('../service/ops/index.js')).status({ dataDir });
    expect(status.last_backup_error_at).toBe(now);
    expect(status.last_backup_attempt_at).toBe(now);
    scheduler.stop();
  });

  it('retries after 1 hour, returns to the regular schedule after 3 consecutive failures, and stops retrying after stop()', async () => {
    let now = Date.parse('2026-04-10T04:00:00.000Z');
    const { dataDir, opened } = await setup(now);
    writeFileSync(join(dataDir, 'backups'), 'blocks the backup directory');
    const fake = fakeTimers();
    const logError = vi.fn();
    const scheduler = createJobScheduler({
      db: opened,
      dataDir,
      clock: () => now,
      setTimeoutFn: fake.setTimeoutFn,
      clearTimeoutFn: fake.clearTimeoutFn,
      logError
    });

    scheduler.start();
    await waitFor(() => logError.mock.calls.length === 1);
    await waitFor(() => fake.active().length === 1);
    // Failure 1 (immediate start attempt) -> retry in 1 hour.
    expect(fake.active()[0]!.delay).toBe(60 * MINUTE);

    // Failure 2 at 05:00 -> retry in 1 hour.
    let timer = fake.active()[0]!;
    now += timer.delay;
    timer.cleared = true;
    await (timer.handler() as Promise<void>);
    expect(logError).toHaveBeenCalledTimes(2);
    expect(fake.active()).toHaveLength(1);
    expect(fake.active()[0]!.delay).toBe(60 * MINUTE);

    // Failure 3 at 06:00 -> consecutive cap reached; back to next 05:30 local.
    timer = fake.active()[0]!;
    now += timer.delay;
    timer.cleared = true;
    await (timer.handler() as Promise<void>);
    expect(logError).toHaveBeenCalledTimes(3);
    expect(fake.active()).toHaveLength(1);
    expect(fake.active()[0]!.delay).toBe(Date.parse('2026-04-11T05:30:00.000Z') - now);

    const pending = fake.active()[0]!;
    scheduler.stop();
    expect(fake.active()).toHaveLength(0);
    pending.cleared = true;
    await (pending.handler() as Promise<void>);
    expect(fake.active()).toHaveLength(0);
    expect(logError).toHaveBeenCalledTimes(3);
  });

  it('does not retry after stop() when stopped before the 1-hour retry timer fires', async () => {
    const now = Date.parse('2026-04-10T04:00:00.000Z');
    const { dataDir, opened } = await setup(now);
    writeFileSync(join(dataDir, 'backups'), 'blocks the backup directory');
    const fake = fakeTimers();
    const logError = vi.fn();
    const scheduler = createJobScheduler({
      db: opened,
      dataDir,
      clock: () => now,
      setTimeoutFn: fake.setTimeoutFn,
      clearTimeoutFn: fake.clearTimeoutFn,
      logError
    });

    scheduler.start();
    await waitFor(() => logError.mock.calls.length === 1);
    await waitFor(() => fake.active().length === 1);
    const retryTimer = fake.active()[0]!;
    expect(retryTimer.delay).toBe(60 * MINUTE);

    scheduler.stop();
    expect(fake.active()).toHaveLength(0);
    retryTimer.cleared = true;
    await (retryTimer.handler() as Promise<void>);
    expect(fake.active()).toHaveLength(0);
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it('default error logger emits JSON with job/code/stack only (no message, card content or tokens)', async () => {
    const now = Date.parse('2026-04-10T04:00:00.000Z');
    const { dataDir, opened } = await setup(now);
    writeFileSync(join(dataDir, 'backups'), 'blocker');
    const fake = fakeTimers();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const scheduler = createJobScheduler({
        db: opened,
        dataDir,
        clock: () => now,
        setTimeoutFn: fake.setTimeoutFn,
        clearTimeoutFn: fake.clearTimeoutFn
      });
      scheduler.start();
      await waitFor(() => spy.mock.calls.length === 1);
      expect(spy).toHaveBeenCalledTimes(1);
      const raw = String(spy.mock.calls[0]![0]);
      const line = JSON.parse(raw) as Record<string, unknown>;
      expect(line).toMatchObject({
        t: now,
        level: 'error',
        job: 'backup',
        code: 'backup_failed'
      });
      expect('message' in line).toBe(false);
      expect(raw).not.toContain('blocker');
      expect(raw).not.toContain('EEXIST');
      scheduler.stop();
    } finally {
      spy.mockRestore();
    }
  });

  it('logs a purge-only failure as purge_failed without marking backup failure or retrying', async () => {
    const now = Date.parse('2026-04-10T04:00:00.000Z');
    const { dataDir, opened } = await setup(now);
    opened.sqlite.exec('DROP TABLE server_sync_state');
    const fake = fakeTimers();
    const logError = vi.fn();
    const scheduler = createJobScheduler({
      db: opened,
      dataDir,
      clock: () => now,
      setTimeoutFn: fake.setTimeoutFn,
      clearTimeoutFn: fake.clearTimeoutFn,
      logError
    });

    scheduler.start();
    await waitFor(() => logError.mock.calls.length === 1);
    await waitFor(() => fake.active().length === 1);
    const logged = logError.mock.calls[0]![0] as { job: string; now: number; error: unknown };
    expect(logged.job).toBe('purge');
    expect(logged.now).toBe(now);
    expect(logged.error).toBeInstanceOf(Error);
    // Backup succeeded; next run is the regular 05:30 schedule, not a 1-hour retry.
    expect(fake.active()[0]!.delay).toBe(90 * MINUTE);
    const status = (await import('../service/ops/index.js')).status({ dataDir });
    expect(status.last_backup_error_at).toBeNull();
    expect(status.last_purge_error_at).toBe(now);
    expect(existsSync(join(dataDir, 'backups', 'srs-20260409.db'))).toBe(true);
    scheduler.stop();
  });

  it('default error logger emits purge_failed for a purge-only failure without the error message', async () => {
    const now = Date.parse('2026-04-10T04:00:00.000Z');
    const { dataDir, opened } = await setup(now);
    opened.sqlite.exec('DROP TABLE server_sync_state');
    const fake = fakeTimers();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const scheduler = createJobScheduler({
        db: opened,
        dataDir,
        clock: () => now,
        setTimeoutFn: fake.setTimeoutFn,
        clearTimeoutFn: fake.clearTimeoutFn
      });
      scheduler.start();
      await waitFor(() => spy.mock.calls.length === 1);
      const raw = String(spy.mock.calls[0]![0]);
      const line = JSON.parse(raw) as Record<string, unknown>;
      expect(line).toMatchObject({
        t: now,
        level: 'error',
        job: 'purge',
        code: 'purge_failed'
      });
      expect('message' in line).toBe(false);
      expect(raw).not.toContain('server_sync_state');
      expect(raw).not.toContain('no such table');
      scheduler.stop();
    } finally {
      spy.mockRestore();
    }
  });
});
