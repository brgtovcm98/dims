/** Sync triggers and timers (F 4절 "시점", J 6절). */
import type { SyncEngine, SyncStatus } from './engine.js';

export interface TimerApi {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SyncTriggersOptions {
  timers?: TimerApi;
  isOnline?: () => boolean;
  debounceMs?: number;
  retryMs?: number;
  windowLike?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  documentLike?: Pick<
    Document,
    'addEventListener' | 'removeEventListener' | 'visibilityState'
  > | null;
}

export interface SyncTriggers {
  notifyWrite(): void;
  notifyStartup(): void;
  notifyManual(): void;
  notifyOnline(): void;
  notifyVisibility(): void;
  notifyStudy(): void;
  start(): void;
  stop(): void;
}

const globalTimers: TimerApi = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
};

export function createSyncTriggers(
  engine: SyncEngine,
  options: SyncTriggersOptions = {}
): SyncTriggers {
  const timers = options.timers ?? globalTimers;
  const isOnline =
    options.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const debounceMs = options.debounceMs ?? 1000;
  const retryMs = options.retryMs ?? 30_000;
  const windowLike =
    options.windowLike === undefined
      ? typeof window === 'undefined'
        ? null
        : window
      : options.windowLike;
  const documentLike =
    options.documentLike === undefined
      ? typeof document === 'undefined'
        ? null
        : document
      : options.documentLike;

  let debounceHandle: unknown = null;
  let retryHandle: unknown = null;
  let unsubscribe: (() => void) | null = null;
  let started = false;

  const clearDebounce = (): void => {
    if (debounceHandle !== null) {
      timers.clearTimeout(debounceHandle);
      debounceHandle = null;
    }
  };

  const clearRetry = (): void => {
    if (retryHandle !== null) {
      timers.clearTimeout(retryHandle);
      retryHandle = null;
    }
  };

  const scheduleRetry = (status: SyncStatus): void => {
    if (!started || status.pending === 0 || !isOnline()) return;
    if (status.state !== 'idle') return;
    if (retryHandle !== null) return;
    retryHandle = timers.setTimeout(() => {
      retryHandle = null;
      void engine.request('retry');
    }, retryMs);
  };

  const notifyOnline = (): void => {
    if (isOnline()) void engine.request('online');
  };

  const notifyVisibility = (): void => {
    if (documentLike?.visibilityState === 'visible') void engine.request('visibility');
  };

  const onOnline = (): void => notifyOnline();
  const onVisibility = (): void => notifyVisibility();

  return {
    notifyWrite() {
      void engine.refreshPending().catch(() => undefined);
      if (!isOnline()) return;
      clearDebounce();
      debounceHandle = timers.setTimeout(() => {
        debounceHandle = null;
        void engine.request('write');
      }, debounceMs);
    },
    notifyStartup() {
      void engine.request('startup', { counts: true });
    },
    notifyManual() {
      void engine.request('manual', { counts: true });
    },
    notifyOnline,
    notifyVisibility,
    notifyStudy() {
      void engine.request('study');
    },
    start() {
      if (started) return;
      started = true;
      windowLike?.addEventListener('online', onOnline);
      documentLike?.addEventListener('visibilitychange', onVisibility);
      unsubscribe = engine.subscribe(scheduleRetry);
      void engine.request('startup', { counts: true });
    },
    stop() {
      started = false;
      clearDebounce();
      clearRetry();
      windowLike?.removeEventListener('online', onOnline);
      documentLike?.removeEventListener('visibilitychange', onVisibility);
      unsubscribe?.();
      unsubscribe = null;
    }
  };
}
