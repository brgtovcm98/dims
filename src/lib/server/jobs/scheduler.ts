import { nextLocalTime } from '../../core/time/day.js';
import type { OpenedDatabase } from '../db/client.js';
import { settings } from '../db/schema.js';
import { readLastBackupAt } from '../service/sync/last-backup.js';
import { PurgeJobError, runBackupJob } from './backup.js';
import { cleanupExpiredSessions } from './purge.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_DELAY_MS = 60 * 60 * 1000;
const MAX_CONSECUTIVE_BACKUP_FAILURES = 3;

export type JobErrorJob = 'backup' | 'purge' | 'session_cleanup';

export type JobErrorLogger = (input: { job: JobErrorJob; now: number; error: unknown }) => void;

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
  /** Resolves when the in-flight cycle (if any) finishes; used for graceful shutdown. */
  waitForRunning(): Promise<void> | undefined;
}

function codeForJob(job: JobErrorJob): string {
  if (job === 'backup') return 'backup_failed';
  if (job === 'purge') return 'purge_failed';
  return 'session_cleanup_failed';
}

function stackFramesOnly(error: unknown): string | undefined {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return undefined;
  const lines = error.stack.split('\n');
  const firstFrame = lines.findIndex((line) => /^\s*at /.test(line));
  if (firstFrame < 0) return undefined;
  return lines.slice(firstFrame).join('\n');
}

function defaultLogError(input: { job: JobErrorJob; now: number; error: unknown }): void {
  // I 8절, G 5절: no error message, card content or tokens in logs. V8 stack
  // strings start with the message line, so only keep the frame lines.
  const line = {
    t: input.now,
    level: 'error',
    job: input.job,
    code: codeForJob(input.job),
    stack: stackFramesOnly(input.error)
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
  let consecutiveBackupFailures = 0;

  function nextRunAt(now: number): number {
    const row = options.db.db.select().from(settings).get();
    if (!row) throw new Error('settings row is missing');
    return nextLocalTime(now, row.timezone, row.dayStartHour, 30);
  }

  function trackCycle(promise: Promise<void>): Promise<void> {
    cyclePromise = promise;
    const clear = () => {
      if (cyclePromise === promise) cyclePromise = undefined;
    };
    // Register before returning so waitForRunning() sees running cycles until
    // they settle, without turning a rejection into an unhandled rejection.
    void promise.then(clear, clear);
    return promise;
  }

  function scheduleBackupCycle(delay: number): void {
    if (!active) return;
    timer = setTimeoutFn(() => {
      timer = undefined;
      return trackCycle(runCycle(clock()));
    }, delay);
  }

  function scheduleNext(now: number): void {
    if (!active) return;
    let next: number;
    try {
      next = nextRunAt(now);
    } catch (error) {
      logError({ job: 'backup', now, error });
      // Retry scheduling after an hour instead of killing the timer loop.
      timer = setTimeoutFn(() => {
        timer = undefined;
        scheduleNext(clock());
      }, RETRY_DELAY_MS);
      return;
    }
    scheduleBackupCycle(Math.max(0, next - now));
  }

  function scheduleRetry(): void {
    scheduleBackupCycle(RETRY_DELAY_MS);
  }

  async function runCycle(now: number): Promise<void> {
    if (!active) return;
    try {
      cleanupExpiredSessions(options.db, now);
    } catch (error) {
      logError({ job: 'session_cleanup', now, error });
    }
    let backupFailed = false;
    try {
      await runBackupJob({ db: options.db, dataDir: options.dataDir, now });
      consecutiveBackupFailures = 0;
    } catch (error) {
      if (error instanceof PurgeJobError) {
        logError({
          job: 'purge',
          now,
          error: error.cause instanceof Error ? error.cause : error
        });
        consecutiveBackupFailures = 0;
      } else {
        logError({ job: 'backup', now, error });
        consecutiveBackupFailures += 1;
        backupFailed = true;
      }
    }
    if (!active) return;
    if (backupFailed) {
      if (consecutiveBackupFailures < MAX_CONSECUTIVE_BACKUP_FAILURES) {
        scheduleRetry();
      } else {
        consecutiveBackupFailures = 0;
        scheduleNext(clock());
      }
    } else {
      scheduleNext(clock());
    }
  }

  return {
    start(): void {
      if (active) return;
      active = true;
      const now = clock();
      const lastBackupAt = readLastBackupAt(options.dataDir);
      if (lastBackupAt === null || now - lastBackupAt > DAY_MS) {
        void trackCycle(runCycle(now));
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
    },
    waitForRunning(): Promise<void> | undefined {
      return cyclePromise;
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
