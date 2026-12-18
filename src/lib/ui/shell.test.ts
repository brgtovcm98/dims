import { describe, expect, it } from 'vitest';
import {
  SIDEBAR_STORAGE_KEY,
  formatReviewBadge,
  formatSyncMeta,
  formatSyncTime,
  loginNextSuffix,
  readSidebarCollapsed,
  reviewCountAriaLabel,
  syncDisplay,
  writeSidebarCollapsed,
  type ShellStorage
} from './shell.js';
import { countReviewPendingNotesFromRows, isReviewPendingNote } from './notes/review-count.js';

function memoryStorage(initial: Record<string, string> = {}): ShellStorage & {
  values: Map<string, string>;
} {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, value);
    }
  };
}

describe('C1 shell helpers (H 2절, J 2절)', () => {
  it('persists and restores sidebar collapsed state under dims.sidebar', () => {
    const storage = memoryStorage();
    expect(readSidebarCollapsed(storage)).toBe(false);
    writeSidebarCollapsed(true, storage);
    expect(storage.values.get(SIDEBAR_STORAGE_KEY)).toBe('collapsed');
    expect(readSidebarCollapsed(storage)).toBe(true);
    writeSidebarCollapsed(false, storage);
    expect(storage.values.get(SIDEBAR_STORAGE_KEY)).toBe('expanded');
    expect(readSidebarCollapsed(storage)).toBe(false);

    expect(readSidebarCollapsed(memoryStorage({ 'dims.sidebar': '1' }))).toBe(true);
    expect(readSidebarCollapsed(memoryStorage({ 'dims.sidebar': 'true' }))).toBe(true);
    expect(readSidebarCollapsed(memoryStorage({ 'dims.sidebar': 'nonsense' }))).toBe(false);
    expect(readSidebarCollapsed(null)).toBe(false);
  });

  it('handles unavailable storage without throwing', () => {
    const broken: ShellStorage = {
      getItem() {
        throw new Error('denied');
      },
      setItem() {
        throw new Error('denied');
      }
    };
    expect(readSidebarCollapsed(broken)).toBe(false);
    expect(() => writeSidebarCollapsed(true, broken)).not.toThrow();
  });

  it('hides zero review counts, keeps 1..99 and caps at 99+', () => {
    expect(formatReviewBadge(0)).toBeNull();
    expect(formatReviewBadge(-3)).toBeNull();
    expect(formatReviewBadge(Number.NaN)).toBeNull();
    expect(formatReviewBadge(1)).toBe('1');
    expect(formatReviewBadge(42)).toBe('42');
    expect(formatReviewBadge(99)).toBe('99');
    expect(formatReviewBadge(100)).toBe('99+');
    expect(formatReviewBadge(50_000)).toBe('99+');
    expect(reviewCountAriaLabel(0)).toBe('검토 대기 0건');
    expect(reviewCountAriaLabel(3)).toBe('검토 대기 3건');
    expect(reviewCountAriaLabel(123)).toBe('검토 대기 123건');
  });

  it('counts AI review pending notes: draft and pending_delete, excluding active and deleted', () => {
    const notes = [
      { deleted_at: null, status: 'active' },
      { deleted_at: null, status: 'draft' },
      { deleted_at: null, status: 'pending_delete' },
      { deleted_at: 123, status: 'active' },
      { deleted_at: 456, status: 'draft' },
      { deleted_at: 789, status: 'pending_delete' }
    ];
    expect(isReviewPendingNote(notes[0]!)).toBe(false);
    expect(isReviewPendingNote(notes[1]!)).toBe(true);
    expect(isReviewPendingNote(notes[2]!)).toBe(true);
    expect(isReviewPendingNote(notes[3]!)).toBe(false);
    expect(isReviewPendingNote(notes[4]!)).toBe(false);
    expect(isReviewPendingNote(notes[5]!)).toBe(false);
    expect(countReviewPendingNotesFromRows(notes)).toBe(2);
    const mixed = [
      { deleted_at: null, status: 'active' },
      { deleted_at: null, status: 'active' },
      { deleted_at: null, status: 'draft' },
      { deleted_at: null, status: 'draft' },
      { deleted_at: null, status: 'pending_delete' },
      { deleted_at: 123, status: 'pending_delete' }
    ];
    expect(countReviewPendingNotesFromRows(mixed)).toBe(3);
  });

  it('formats the sidebar sync block title and metadata', () => {
    const timestamp = Date.UTC(2026, 11, 15, 14, 32);
    expect(formatSyncTime(timestamp, 'UTC')).toBe('오후 2:32');
    expect(formatSyncTime(null, 'UTC')).toBeNull();
    expect(formatSyncMeta(timestamp, 0, 'UTC')).toBe('오후 2:32 · 미전송 0건');
    expect(formatSyncMeta(null, 3, 'UTC')).toBe('동기화 전 · 미전송 3건');
    expect(formatSyncMeta(timestamp, 3, 'UTC', 'auth_required')).toBe('눌러서 로그인 · 미전송 3건');
    expect(formatSyncMeta(null, 3, 'UTC', 'offline')).toBe('동기화 전 · 미전송 3건');

    expect(
      syncDisplay({
        state: 'idle',
        online: true,
        pending: 0,
        mediaPending: 0,
        lastSyncedAt: timestamp,
        timeZone: 'UTC'
      })
    ).toEqual({ title: '동기화 완료', meta: '오후 2:32 · 미전송 0건', tone: 'review' });
    expect(
      syncDisplay({
        state: 'syncing',
        online: true,
        pending: 0,
        mediaPending: 0,
        lastSyncedAt: timestamp,
        timeZone: 'UTC'
      })
    ).toMatchObject({ title: '동기화 중…', tone: 'learning' });
    expect(
      syncDisplay({
        state: 'idle',
        online: false,
        pending: 3,
        mediaPending: 0,
        lastSyncedAt: timestamp,
        timeZone: 'UTC'
      })
    ).toMatchObject({
      title: '오프라인',
      meta: '오후 2:32 · 미전송 3건',
      tone: 'warning'
    });
    expect(
      syncDisplay({
        state: 'auth_required',
        online: true,
        pending: 0,
        mediaPending: 0,
        lastSyncedAt: null
      })
    ).toMatchObject({ title: '다시 로그인 필요', tone: 'danger' });
    expect(
      syncDisplay({
        state: 'device_revoked',
        online: true,
        pending: 0,
        mediaPending: 0,
        lastSyncedAt: null
      })
    ).toMatchObject({ title: '이 기기는 폐기됨 · 다시 로그인', tone: 'danger' });
    expect(
      syncDisplay({
        state: 'device_changed',
        online: true,
        pending: 1,
        mediaPending: 0,
        lastSyncedAt: null
      })
    ).toMatchObject({ title: '기기 확인 필요', tone: 'warning' });
    expect(
      syncDisplay({
        state: 'upgrade_required',
        online: true,
        pending: 0,
        mediaPending: 0,
        lastSyncedAt: null
      })
    ).toMatchObject({ title: '앱 업데이트 필요', tone: 'danger' });
    expect(
      syncDisplay({
        state: 'idle',
        online: true,
        pending: 3,
        mediaPending: 2,
        lastSyncedAt: timestamp,
        timeZone: 'UTC'
      })
    ).toMatchObject({ title: '미전송 3건 · 미디어 2개', tone: 'review' });
  });

  it('shows the login prompt metadata only for 401 session expiry', () => {
    const timestamp = Date.UTC(2026, 11, 15, 14, 32);
    expect(
      syncDisplay({
        state: 'auth_required',
        online: true,
        pending: 2,
        mediaPending: 0,
        lastSyncedAt: timestamp,
        timeZone: 'UTC'
      })
    ).toEqual({ title: '다시 로그인 필요', meta: '눌러서 로그인 · 미전송 2건', tone: 'danger' });
    expect(
      syncDisplay({
        state: 'auth_required',
        online: true,
        pending: 2,
        mediaPending: 0,
        lastSyncedAt: null,
        timeZone: 'UTC'
      }).meta
    ).toBe('눌러서 로그인 · 미전송 2건');

    for (const state of ['idle', 'offline', 'error', 'device_revoked'] as const) {
      expect(
        syncDisplay({
          state,
          online: state !== 'offline',
          pending: 2,
          mediaPending: 0,
          lastSyncedAt: timestamp,
          timeZone: 'UTC'
        }).meta
      ).toBe('오후 2:32 · 미전송 2건');
    }
  });

  it('builds a login link with the current location as an encoded next path', () => {
    expect(`/login${loginNextSuffix('/settings?tab=devices')}`).toBe(
      '/login?next=%2Fsettings%3Ftab%3Ddevices'
    );
    expect(`/login${loginNextSuffix('/study/deck-1')}`).toBe('/login?next=%2Fstudy%2Fdeck-1');
    expect(`/login${loginNextSuffix('https://evil.example')}`).toBe('/login?next=%2F');
  });
});
