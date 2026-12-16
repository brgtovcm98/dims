import { describe, expect, it, vi } from 'vitest';
import {
  BACKUP_WARNING_MS,
  backupWarningKind,
  backupWarningMessage,
  detectInstallPlatform,
  isPersistSupported,
  isStandaloneMode,
  persistResultMessage,
  requestPersistentStorage,
  shouldShowBackupWarning,
  updateBannerContent
} from './pwa.js';

const NOW = 1_700_000_000_000;

describe('C8 backup warning boundary (36h, explicit now)', () => {
  it('warns when no backup was recorded', () => {
    expect(backupWarningKind(null, NOW)).toBe('missing');
    expect(backupWarningKind(undefined, NOW)).toBe('missing');
    expect(backupWarningMessage('missing')).toBe('아직 백업 기록이 없습니다.');
  });

  it('treats exactly 36 hours as not stale and one millisecond more as stale', () => {
    const exact = NOW - BACKUP_WARNING_MS;
    expect(backupWarningKind(exact, NOW)).toBeNull();
    expect(backupWarningKind(exact - 1, NOW)).toBe('stale');
    expect(backupWarningKind(NOW, NOW)).toBeNull();
    expect(backupWarningKind(NOW + 60_000, NOW)).toBeNull();
    expect(backupWarningMessage('stale')).toBe('마지막 백업이 36시간 넘게 지났습니다.');
  });

  it('hides the banner offline regardless of backup age', () => {
    expect(shouldShowBackupWarning(true, NOW - BACKUP_WARNING_MS - 1, NOW)).toBe(true);
    expect(shouldShowBackupWarning(true, null, NOW)).toBe(true);
    expect(shouldShowBackupWarning(false, NOW - BACKUP_WARNING_MS - 1, NOW)).toBe(false);
    expect(shouldShowBackupWarning(false, null, NOW)).toBe(false);
  });
});

describe('C2 update banner content', () => {
  it('adds the sync-first warning only when pending work exists', () => {
    expect(updateBannerContent(0, 0)).toEqual({
      message: '새 버전이 준비되었습니다. 새로고침하여 업데이트하세요.',
      syncLabel: '먼저 동기화',
      refreshLabel: '새로고침',
      hasPending: false
    });
    expect(updateBannerContent(2, 0)).toEqual({
      message:
        '새 버전이 준비되었습니다. 새로고침하여 업데이트하세요. (미전송 2건 · 먼저 동기화 권장)',
      syncLabel: '먼저 동기화',
      refreshLabel: '새로고침',
      hasPending: true
    });
    expect(updateBannerContent(0, 1)).toEqual({
      message:
        '새 버전이 준비되었습니다. 새로고침하여 업데이트하세요. (미전송 0건 · 미디어 1개 · 먼저 동기화 권장)',
      syncLabel: '먼저 동기화',
      refreshLabel: '새로고침',
      hasPending: true
    });
    expect(updateBannerContent(3, 2)).toEqual({
      message:
        '새 버전이 준비되었습니다. 새로고침하여 업데이트하세요. (미전송 3건 · 미디어 2개 · 먼저 동기화 권장)',
      syncLabel: '먼저 동기화',
      refreshLabel: '새로고침',
      hasPending: true
    });
  });
});

describe('D09 install guide helpers', () => {
  it('detects iOS (including iPadOS touch) separately from other browsers', () => {
    expect(detectInstallPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(
      'ios'
    );
    expect(detectInstallPlatform('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe('ios');
    expect(detectInstallPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('ios');
    expect(detectInstallPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(
      'other'
    );
    expect(detectInstallPlatform('Mozilla/5.0 (Linux; Android 14) Chrome/120')).toBe('other');
  });

  it('detects standalone display mode from either signal', () => {
    expect(isStandaloneMode(false, false)).toBe(false);
    expect(isStandaloneMode(true, false)).toBe(true);
    expect(isStandaloneMode(false, true)).toBe(true);
  });

  it('reports unsupported quietly when navigator.storage.persist is missing', async () => {
    expect(isPersistSupported({})).toBe(false);
    expect(await requestPersistentStorage({})).toBe('unsupported');
    expect(persistResultMessage('unsupported')).toBe('');
  });

  it('requests persist and reports granted or denied results', async () => {
    const persist = vi.fn(async () => true);
    expect(isPersistSupported({ persist })).toBe(true);
    expect(await requestPersistentStorage({ persist })).toBe('persisted');
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persistResultMessage('persisted')).toBe('지속 저장을 허용했습니다.');

    const denied = vi.fn(async () => false);
    expect(await requestPersistentStorage({ persist: denied })).toBe('denied');
    expect(persistResultMessage('denied')).toBe('지속 저장 요청이 거부되었습니다.');

    const already = vi.fn(async () => true);
    expect(await requestPersistentStorage({ persisted: async () => true, persist: already })).toBe(
      'persisted'
    );
    expect(already).not.toHaveBeenCalled();
  });

  it('maps persist exceptions to an error result', async () => {
    const result = await requestPersistentStorage({
      persist: async () => {
        throw new Error('denied by policy');
      }
    });
    expect(result).toBe('error');
    expect(persistResultMessage('error')).toBe('지속 저장을 요청하지 못했습니다.');
  });
});
