/** Shared copy/helpers for P08 and common states C3·C4·C7·C9 (H, J 8절). */
import { formatInterval } from './format.js';

export const COMMON_BANNER_LINKS = {
  clockSkew: { label: '동기화 상태', tab: 'devices' },
  limitWarning: { label: '학습 설정', tab: 'general' },
  backup: { label: '데이터·백업', tab: 'data' }
} as const;

export function settingsTabHref(base: string, tab: string): string {
  return `${base}?tab=${tab}`;
}

function count(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function preservedDataSummary(pendingChanges: number, pendingMedia: number): string {
  return `보존되는 로컬 데이터: 미전송 변경 ${count(pendingChanges)}건 · 미디어 ${count(pendingMedia)}개`;
}

export function formatSyncAge(lastSyncedAt: number | null, now: number): string {
  if (lastSyncedAt === null || !Number.isFinite(lastSyncedAt)) return '';
  if (!Number.isFinite(now)) return '';
  const elapsed = Math.max(0, now - lastSyncedAt);
  if (elapsed < 60_000) return '방금 전';
  return `${formatInterval(elapsed)} 전`;
}

export function offlineStripLabel(pendingChanges: number): string {
  return `오프라인 · 미전송 ${count(pendingChanges)}건`;
}
