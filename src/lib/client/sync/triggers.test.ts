import { describe, expect, it, vi } from 'vitest';
import type { SyncEngine, SyncStatus } from './engine.js';
import { createSyncTriggers } from './triggers.js';
import { createManualTimers } from '../__fixtures__/testing.js';

function fakeEngine() {
  const request = vi.fn(async () => ({}));
  const refreshPending = vi.fn(async () => undefined);
  let listener: ((status: SyncStatus) => void) | null = null;
  const engine = {
    request,
    refreshPending,
    subscribe(fn: (status: SyncStatus) => void) {
      listener = fn;
      return () => {
        listener = null;
      };
    },
    emitStatus(status: Partial<SyncStatus>) {
      listener?.({
        state: 'idle',
        pending: 0,
        mediaPending: 0,
        clockSkewMs: 0,
        clockSkewWarning: false,
        countMismatch: null,
        pullProgress: null,
        errors: [],
        lastSyncedAt: null,
        ...status
      });
    }
  };
  return { engine: engine as unknown as SyncEngine, request, refreshPending, raw: engine };
}

describe('sync triggers', () => {
  it('debounces five quick writes into one push (F 8-13)', () => {
    const { engine, request } = fakeEngine();
    const timers = createManualTimers();
    const triggers = createSyncTriggers(engine, { timers, isOnline: () => true });

    for (let index = 0; index < 5; index += 1) triggers.notifyWrite();
    expect(request).not.toHaveBeenCalled();

    timers.advance(999);
    expect(request).not.toHaveBeenCalled();
    timers.advance(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('write');
  });

  it('refreshes pending counts on local writes even while offline without scheduling sync', () => {
    const { engine, request, refreshPending } = fakeEngine();
    const timers = createManualTimers();
    const triggers = createSyncTriggers(engine, { timers, isOnline: () => false });

    triggers.notifyWrite();
    expect(refreshPending).toHaveBeenCalledTimes(1);
    expect(timers.pending()).toBe(0);
    expect(request).not.toHaveBeenCalled();
  });

  it('asks for counts on startup and manual sync only', () => {
    const { engine, request } = fakeEngine();
    const triggers = createSyncTriggers(engine, {
      timers: createManualTimers(),
      isOnline: () => true
    });

    triggers.notifyStartup();
    triggers.notifyManual();
    triggers.notifyStudy();
    expect(request).toHaveBeenNthCalledWith(1, 'startup', { counts: true });
    expect(request).toHaveBeenNthCalledWith(2, 'manual', { counts: true });
    expect(request).toHaveBeenNthCalledWith(3, 'study');
  });

  it('retries pending work after 30 seconds', () => {
    const { engine, request, raw } = fakeEngine();
    const timers = createManualTimers();
    const triggers = createSyncTriggers(engine, { timers, isOnline: () => true });
    triggers.start();
    request.mockClear();

    raw.emitStatus({ pending: 3, state: 'idle' });
    timers.advance(29_999);
    expect(request).not.toHaveBeenCalled();
    timers.advance(1);
    expect(request).toHaveBeenCalledWith('retry');
  });
});
