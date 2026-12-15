import { nextLocalTime } from '../../core/time/day.js';
import type { OpenedDatabase } from '../db/client.js';
import { settings } from '../db/schema.js';
import { readLastBackupAt } from '../service/sync/last-backup.js';
import { runBackupJob } from './backup.js';
import { cleanupExpiredSessions } from './purge.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export type JobErrorLogger = (input: {
  job: 'backup' | 'session_cleanup';
  now: number;
  error: unknown;
}) => void;

export interface JobSchedulerOptions {
  db: OpenedDatabase;
  dataDir: string;
  /** Timer-wrapper clock; only the wrapper reads wall-clock time. */
  clock?: () => number;
  setTimeoutFn?: (handler: () => void, delay: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
  logError?: JobErrorLogger;
}

export interface JobScheduler {
  start(): void;
  stop(): void;
}

function defaultLogError(input: {
  job: 'backup' | 'session_cleanup';
  now: number;
  error: unknown;
}): void {
  // I 8절, G 5절: no error message, card content or tokens in logs.
  const line = {
    t: input.now,
    level: 'error',
    job: input.job,
    code: input.job === 'backup' ? 'backup_failed' : 'session_cleanup_failed',
    stack: input.error instanceof Error ? input.error.stack : undefined
  };
  console.error(JSON.stringify(line));
}

export function createJobScheduler(options: JobSchedulerOptions): JobScheduler {
  const clock = options.clock ?? Date.now;
  const setTimeoutFn = options.setTimeoutFn ?? ((handler, delay) => setTimeout(handler, delay));
  const clearTimeoutFn = options.clearTimeoutFn ?? ((handle) => clearTimeout(handle));
  const logError = options.logError ?? defaultLogError;

  let active = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cyclePromise: Promise<void> | undefined;

  function nextRunAt(now: number): number {
    const row = options.db.db.select().from(settings).get();
    if (!row) throw new Error('settings row is missing');
    return nextLocalTime(now, row.timezone, row.dayStartHour, 30);
  }

  function scheduleNext(now: number): void {
    if (!active) return;
    let next: number;
    try {
      next = nextRunAt(now);
    } catch (error) {
      logError({ job: 'backup', now, error });
      // Retry scheduling after an hour instead of killing the timer loop.
      timer = setTimeoutFn(
        () => {
          timer = undefined;
          scheduleNext(clock());
        },
        60 * 60 * 1000
      );
      return;
    }
    const delay = Math.max(0, next - now);
    timer = setTimeoutFn(() => {
      timer = undefined;
      return runCycle(clock());
    }, delay);
  }

  async function runCycle(now: number): Promise<void> {
    if (!active) return;
    try {
      cleanupExpiredSessions(options.db, now);
    } catch (error) {
      logError({ job: 'session_cleanup', now, error });
    }
    try {
      await runBackupJob({ db: options.db, dataDir: options.dataDir, now });
    } catch (error) {
      logError({ job: 'backup', now, error });
    } finally {
      scheduleNext(clock());
    }
  }

  return {
    start(): void {
      if (active) return;
      active = true;
      const now = clock();
      const lastBackupAt = readLastBackupAt(options.dataDir);
      if (lastBackupAt !== null && now - lastBackupAt > DAY_MS) {
        cyclePromise = runCycle(now);
      } else {
        scheduleNext(now);
      }
    },
    stop(): void {
      active = false;
      if (timer !== undefined) {
        clearTimeoutFn(timer);
        timer = undefined;
      }
      void cyclePromise;
    }
  };
}

let singleton: JobScheduler | undefined;

/** Registers the in-process scheduler once at server init (I 8절). */
export function startJobSchedulerOnce(db: OpenedDatabase, dataDir: string): JobScheduler {
  if (singleton) return singleton;
  singleton = createJobScheduler({ db, dataDir });
  singleton.start();
  return singleton;
}

/** Test seam. */
export function stopJobSchedulerForTest(): void {
  singleton?.stop();
  singleton = undefined;
}
