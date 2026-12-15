import { describe, expect, it } from 'vitest';
import {
  SIDEBAR_STORAGE_KEY,
  formatNoteBadge,
  formatSyncMeta,
  formatSyncTime,
  isCountedNote,
  loginHrefWithNext,
  noteCountAriaLabel,
  readSidebarCollapsed,
  syncDisplay,
  writeSidebarCollapsed,
  type ShellStorage
} from './shell.js';

function countVisibleNotes(
  notes: readonly { deleted_at: number | null; status: string }[]
): number {
  let count = 0;
  for (const note of notes) {
    if (isCountedNote(note)) count += 1;
  }
  return count;
}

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

  it('hides zero counts, keeps 1..99 and caps at 99+', () => {
    expect(formatNoteBadge(0)).toBeNull();
    expect(formatNoteBadge(-3)).toBeNull();
    expect(formatNoteBadge(1)).toBe('1');
    expect(formatNoteBadge(42)).toBe('42');
    expect(formatNoteBadge(99)).toBe('99');
    expect(formatNoteBadge(100)).toBe('99+');
    expect(formatNoteBadge(50_000)).toBe('99+');
    expect(noteCountAriaLabel(0)).toBe('노트 0건');
    expect(noteCountAriaLabel(3)).toBe('노트 3건');
    expect(noteCountAriaLabel(123)).toBe('노트 123건');
  });

  it('counts active notes excluding deleted and pending_delete', () => {
    const notes = [
      { deleted_at: null, status: 'active' },
      { deleted_at: null, status: 'draft' },
      { deleted_at: null, status: 'pending_delete' },
      { deleted_at: 123, status: 'active' },
      { deleted_at: 456, status: 'draft' }
    ];
    expect(isCountedNote(notes[0]!)).toBe(true);
    expect(isCountedNote(notes[2]!)).toBe(false);
    expect(countVisibleNotes(notes)).toBe(2);
  });

  it('formats the sidebar sync block title and metadata', () => {
    const timestamp = Date.UTC(2026, 11, 15, 14, 32);
    expect(formatSyncTime(timestamp, 'UTC')).toBe('오후 2:32');
    expect(formatSyncTime(null, 'UTC')).toBeNull();
    expect(formatSyncMeta(timestamp, 0, 'UTC')).toBe('오후 2:32 · 미전송 0건');
    expect(formatSyncMeta(null, 3, 'UTC')).toBe('동기화 전 · 미전송 3건');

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

  it('builds a login link with the current location as an encoded next path', () => {
    expect(loginHrefWithNext('/login', '/settings?tab=devices')).toBe(
      '/login?next=%2Fsettings%3Ftab%3Ddevices'
    );
    expect(loginHrefWithNext('/login', '/study/deck-1')).toBe('/login?next=%2Fstudy%2Fdeck-1');
    expect(loginHrefWithNext('/login', 'https://evil.example')).toBe('/login?next=%2F');
  });
});
