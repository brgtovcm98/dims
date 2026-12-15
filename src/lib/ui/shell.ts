/**
 * Common app shell helpers (H 2절, J 2절): sidebar collapse persistence,
 * derived note-count badge rules and C1 sync block wording.
 */
import type { NoteRow } from '../client/db/tables.js';

export const SIDEBAR_STORAGE_KEY = 'dims.sidebar';
export const SIDEBAR_COLLAPSED_WIDTH = 64;

export interface ShellStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): ShellStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readSidebarCollapsed(storage: ShellStorage | null = defaultStorage()): boolean {
  try {
    const value = storage?.getItem(SIDEBAR_STORAGE_KEY);
    return value === 'collapsed' || value === '1' || value === 'true';
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(
  collapsed: boolean,
  storage: ShellStorage | null = defaultStorage()
): void {
  try {
    storage?.setItem(SIDEBAR_STORAGE_KEY, collapsed ? 'collapsed' : 'expanded');
  } catch {
    // Private mode can reject storage; the current tab still updates.
  }
}

/** Display text for the note-count badge: hidden at 0, capped at 99+. */
export function formatNoteBadge(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const value = Math.floor(count);
  if (value <= 0) return null;
  return value > 99 ? '99+' : String(value);
}

export function noteCountAriaLabel(count: number): string {
  const value = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return `노트 ${value}건`;
}

/** Notes counted in the shell badge: alive and not pending_delete (active + draft). */
export function isCountedNote(note: Pick<NoteRow, 'deleted_at' | 'status'>): boolean {
  return note.deleted_at === null && note.status !== 'pending_delete';
}

export function countVisibleNotes(
  notes: readonly Pick<NoteRow, 'deleted_at' | 'status'>[]
): number {
  let count = 0;
  for (const note of notes) {
    if (isCountedNote(note)) count += 1;
  }
  return count;
}

export interface SyncDisplayInput {
  state: string;
  online: boolean;
  pending: number;
  mediaPending: number;
  lastSyncedAt: number | null;
  timeZone?: string;
}

export type SyncTone = 'review' | 'warning' | 'learning' | 'danger';

export interface SyncDisplay {
  title: string;
  meta: string;
  tone: SyncTone;
}

export function formatSyncTime(timestamp: number | null, timeZone?: string): string | null {
  if (timestamp === null || !Number.isFinite(timestamp)) return null;
  const options: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
  if (timeZone) options.timeZone = timeZone;
  return new Intl.DateTimeFormat('ko-KR', options).format(new Date(timestamp));
}

export function formatSyncMeta(
  timestamp: number | null,
  pending: number,
  timeZone?: string
): string {
  const time = formatSyncTime(timestamp, timeZone) ?? '동기화 전';
  const pendingCount = Number.isFinite(pending) ? Math.max(0, Math.floor(pending)) : 0;
  return `${time} · 미전송 ${pendingCount}건`;
}

/** P01 redirect keeping the current app location as a safe internal `next`. */
export function loginHrefWithNext(loginPath: string, current: string): string {
  const next = current.startsWith('/') ? current : '/';
  return `${loginPath}?next=${encodeURIComponent(next)}`;
}

export function syncDisplay(input: SyncDisplayInput): SyncDisplay {
  const { state, online, pending, mediaPending, lastSyncedAt, timeZone } = input;
  let title: string;
  if (state === 'syncing') title = '동기화 중…';
  else if (state === 'auth_required') title = '다시 로그인 필요';
  else if (state === 'device_revoked') title = '이 기기는 폐기됨 · 다시 로그인';
  else if (state === 'device_changed') title = '기기 확인 필요';
  else if (state === 'upgrade_required') title = '앱 업데이트 필요';
  else if (state === 'error') title = '동기화 오류';
  else if (!online || state === 'offline') title = '오프라인';
  else if (pending > 0) {
    title =
      mediaPending > 0 ? `미전송 ${pending}건 · 미디어 ${mediaPending}개` : `미전송 ${pending}건`;
  } else title = '동기화 완료';

  let tone: SyncTone = 'review';
  if (
    state === 'auth_required' ||
    state === 'device_revoked' ||
    state === 'error' ||
    state === 'upgrade_required'
  ) {
    tone = 'danger';
  } else if (state === 'device_changed') {
    tone = 'warning';
  } else if (state === 'syncing') {
    tone = 'learning';
  } else if (!online || state === 'offline') {
    tone = 'warning';
  }

  return { title, meta: formatSyncMeta(lastSyncedAt, pending, timeZone), tone };
}
