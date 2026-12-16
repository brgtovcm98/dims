import { describe, expect, it } from 'vitest';
import {
  COMMON_BANNER_LINKS,
  formatSyncAge,
  offlineStripLabel,
  preservedDataSummary
} from './states.js';
import { hrefSuffix } from './paths.js';

describe('common state copy helpers (C3·C4·C7·C9)', () => {
  it('formats the 426 preserved local data summary with actual counts', () => {
    expect(preservedDataSummary(3, 1)).toBe('보존되는 로컬 데이터: 미전송 변경 3건 · 미디어 1개');
    expect(preservedDataSummary(0, 0)).toBe('보존되는 로컬 데이터: 미전송 변경 0건 · 미디어 0개');
    expect(preservedDataSummary(-2, Number.NaN)).toBe(
      '보존되는 로컬 데이터: 미전송 변경 0건 · 미디어 0개'
    );
  });

  it('formats the C7 mobile offline strip and sync age', () => {
    expect(offlineStripLabel(2)).toBe('오프라인 · 미전송 2건');
    expect(offlineStripLabel(0)).toBe('오프라인 · 미전송 0건');
    const now = 1_700_000_000_000;
    expect(formatSyncAge(now - 12 * 60_000, now)).toBe('12분 전');
    expect(formatSyncAge(now - 30_000, now)).toBe('방금 전');
    expect(formatSyncAge(now + 60_000, now)).toBe('방금 전');
    expect(formatSyncAge(null, now)).toBe('');
  });

  it('points C3, C8 and C9 banner links at the documented settings tabs', () => {
    expect(COMMON_BANNER_LINKS.clockSkew).toEqual({ label: '동기화 상태', tab: 'devices' });
    expect(COMMON_BANNER_LINKS.limitWarning).toEqual({ label: '학습 설정', tab: 'general' });
    expect(COMMON_BANNER_LINKS.backup).toEqual({ label: '데이터·백업', tab: 'data' });
    expect(`/settings${hrefSuffix({ query: { tab: COMMON_BANNER_LINKS.clockSkew.tab } })}`).toBe(
      '/settings?tab=devices'
    );
    expect(`/settings${hrefSuffix({ query: { tab: COMMON_BANNER_LINKS.limitWarning.tab } })}`).toBe(
      '/settings?tab=general'
    );
    expect(`/settings${hrefSuffix({ query: { tab: COMMON_BANNER_LINKS.backup.tab } })}`).toBe(
      '/settings?tab=data'
    );
  });
});
