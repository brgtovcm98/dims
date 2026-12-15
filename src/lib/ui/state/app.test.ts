// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from './app.svelte.js';

beforeEach(() => {
  vi.useFakeTimers();
  app.toasts = [];
});

afterEach(() => {
  app.toasts = [];
  vi.useRealTimers();
});

describe('C5 toast single queue (J 9절)', () => {
  it('shows one toast at a time for 4 seconds and preserves a queued action toast', () => {
    const edit = vi.fn();
    app.toast('첫 번째');
    app.toast('보류되었습니다 · 편집', '편집', edit);

    expect(app.toasts.map((toast) => toast.message)).toEqual(['첫 번째']);
    vi.advanceTimersByTime(3_999);
    expect(app.toasts.map((toast) => toast.message)).toEqual(['첫 번째']);

    vi.advanceTimersByTime(1);
    expect(app.toasts).toHaveLength(1);
    expect(app.toasts[0]?.message).toBe('보류되었습니다 · 편집');
    expect(app.toasts[0]?.actionLabel).toBe('편집');
    expect(app.toasts[0]?.action).toBe(edit);
    app.toasts[0]?.action?.();
    expect(edit).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(3_999);
    expect(app.toasts.map((toast) => toast.message)).toEqual(['보류되었습니다 · 편집']);
    vi.advanceTimersByTime(1);
    expect(app.toasts).toEqual([]);
  });

  it('refreshes the timer instead of stacking the same message repeatedly', () => {
    app.toast('저장했습니다.');
    const firstId = app.toasts[0]?.id;
    vi.advanceTimersByTime(3_000);

    app.toast('저장했습니다.');
    expect(app.toasts).toHaveLength(1);
    expect(app.toasts[0]?.id).not.toBe(firstId);

    vi.advanceTimersByTime(3_999);
    expect(app.toasts.map((toast) => toast.message)).toEqual(['저장했습니다.']);
    vi.advanceTimersByTime(1);
    expect(app.toasts).toEqual([]);
  });

  it('deduplicates the same queued message while preserving order', () => {
    app.toast('앞');
    app.toast('뒤');
    app.toast('뒤');

    vi.advanceTimersByTime(4_000);
    expect(app.toasts.map((toast) => toast.message)).toEqual(['뒤']);
    vi.advanceTimersByTime(4_000);
    expect(app.toasts).toEqual([]);
  });

  it('advances immediately when the current toast is dismissed', () => {
    app.toast('A');
    const firstId = app.toasts[0]!.id;
    app.toast('B');
    vi.advanceTimersByTime(2_000);

    app.dismissToast(firstId);
    expect(app.toasts.map((toast) => toast.message)).toEqual(['B']);
    vi.advanceTimersByTime(3_999);
    expect(app.toasts.map((toast) => toast.message)).toEqual(['B']);
    vi.advanceTimersByTime(1);
    expect(app.toasts).toEqual([]);
  });
});
