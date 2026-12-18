import { closeDatabaseConnection, type OpenedDatabase } from '../db/client.js';
import { releaseAppLock } from './lock.js';
import type { JobScheduler } from './scheduler.js';

export const SHUTDOWN_WAIT_TIMEOUT_MS = 10_000;
export const SHUTDOWN_EXIT_CODE = 0;

export type ShutdownErrorCode = 'scheduler_stop_failed' | 'db_close_failed' | 'lock_release_failed';

export interface GracefulShutdownOptions {
  db: OpenedDatabase;
  dataDir: string;
  scheduler: Pick<JobScheduler, 'stop' | 'waitForRunning'>;
  /** Maximum time to wait for an in-flight background cycle (G 2절). */
  timeoutMs?: number;
  setTimeoutFn?: (handler: () => void, delay: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
  onError?: (input: { code: ShutdownErrorCode; error: unknown }) => void;
  exit?: (code: number) => void;
}

export type GracefulShutdownHandler = (reason?: string) => Promise<void>;

export interface ShutdownEventSource {
  on(event: 'sveltekit:shutdown', listener: (reason?: string) => void): unknown;
}

function stackFramesOnly(error: unknown): string | undefined {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return undefined;
  const lines = error.stack.split('\n');
  const firstFrame = lines.findIndex((line) => /^\s+at /.test(line));
  if (firstFrame < 0) return undefined;
  return lines.slice(firstFrame).join('\n');
}

function defaultLogError(input: { code: ShutdownErrorCode; error: unknown }): void {
  // G 5절, I 8절: no error messages, card content or tokens in logs.
  console.error(
    JSON.stringify({
      t: Date.now(),
      level: 'error',
      job: 'shutdown',
      code: input.code,
      stack: stackFramesOnly(input.error)
    })
  );
}

function waitForPromise(
  promise: Promise<void>,
  timeoutMs: number,
  setTimeoutFn: (handler: () => void, delay: number) => ReturnType<typeof setTimeout>,
  clearTimeoutFn: (handle: ReturnType<typeof setTimeout>) => void
): Promise<void> {
  return new Promise((resolveWait) => {
    let settled = false;
    const timer = setTimeoutFn(() => {
      if (settled) return;
      settled = true;
      resolveWait();
    }, timeoutMs);
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeoutFn(timer);
      resolveWait();
    };
    promise.then(finish, finish);
  });
}

/**
 * Creates the idempotent shutdown handler (G 2절 "정상 종료", I 8절):
 * stop scheduling new background work, wait for an in-flight cycle up to the
 * limit, close SQLite after a WAL checkpoint, remove only our own `app.lock`,
 * then exit with code 0. Repeated calls share the same cleanup run.
 */
export function createGracefulShutdownHandler(
  options: GracefulShutdownOptions
): GracefulShutdownHandler {
  const timeoutMs = options.timeoutMs ?? SHUTDOWN_WAIT_TIMEOUT_MS;
  const setTimeoutFn = options.setTimeoutFn ?? ((handler, delay) => setTimeout(handler, delay));
  const clearTimeoutFn = options.clearTimeoutFn ?? ((handle) => clearTimeout(handle));
  const reportError = options.onError ?? defaultLogError;
  const exit = options.exit ?? ((code: number) => process.exit(code));

  let inProgress: Promise<void> | undefined;

  async function run(): Promise<void> {
    try {
      options.scheduler.stop();
      const running = options.scheduler.waitForRunning();
      if (running) {
        await waitForPromise(running, timeoutMs, setTimeoutFn, clearTimeoutFn);
      }
    } catch (error) {
      reportError({ code: 'scheduler_stop_failed', error });
    }

    try {
      closeDatabaseConnection(options.db);
    } catch (error) {
      reportError({ code: 'db_close_failed', error });
    }

    try {
      releaseAppLock(options.dataDir);
    } catch (error) {
      reportError({ code: 'lock_release_failed', error });
    }

    exit(SHUTDOWN_EXIT_CODE);
  }

  return function handleGracefulShutdown(_reason?: string): Promise<void> {
    if (!inProgress) {
      inProgress = run();
    }
    return inProgress;
  };
}

/**
 * Hooks into adapter-node's `sveltekit:shutdown` event. adapter-node handles
 * SIGTERM/SIGINT (closing idle connections and waiting for active requests up
 * to SHUTDOWN_TIMEOUT) and emits this event once all connections are closed.
 */
export function registerGracefulShutdown(
  options: GracefulShutdownOptions,
  emitter: ShutdownEventSource = process
): GracefulShutdownHandler {
  const handler = createGracefulShutdownHandler(options);
  emitter.on('sveltekit:shutdown', (reason?: string) => {
    void handler(reason);
  });
  return handler;
}
