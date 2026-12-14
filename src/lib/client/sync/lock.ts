/**
 * Cross-tab sync exclusion (F 2절). `navigator.locks` when available; an
 * in-process serial lock is the fallback and the test seam.
 */

export interface SyncLock {
  request<T>(name: string, fn: () => Promise<T>): Promise<T>;
}

export function createSerialLock(): SyncLock {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    request<T>(_name: string, fn: () => Promise<T>): Promise<T> {
      const run = tail.then(fn, fn);
      tail = run.catch(() => undefined);
      return run;
    }
  };
}

export function navigatorLock(): SyncLock {
  if (typeof navigator !== 'undefined' && 'locks' in navigator && navigator.locks) {
    return {
      request<T>(name: string, fn: () => Promise<T>): Promise<T> {
        return navigator.locks.request(name, fn) as Promise<T>;
      }
    };
  }
  return createSerialLock();
}
