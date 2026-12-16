/**
 * PWA and update/backup banner helpers (H C2·C8·D09, F 7절, G 3·4절, J 8·11절).
 *
 * Pure functions take `now` explicitly so the 36-hour boundary and banner
 * conditions are deterministic in unit tests.
 */
export const BACKUP_WARNING_MS = 36 * 60 * 60 * 1000;

export type BackupWarningKind = 'missing' | 'stale';

export const BACKUP_BANNER = {
  title: '백업을 확인하세요',
  linkLabel: '데이터·백업',
  staleMessage: '마지막 백업이 36시간 넘게 지났습니다.',
  missingMessage: '아직 백업 기록이 없습니다.'
} as const;

export const UPDATE_BANNER = {
  message: '새 버전이 준비되었습니다. 새로고침하여 업데이트하세요.',
  syncLabel: '먼저 동기화',
  refreshLabel: '새로고침'
} as const;

/** `null` means no backup was recorded; exactly 36h is not stale. */
export function backupWarningKind(
  lastBackupAt: number | null | undefined,
  now: number
): BackupWarningKind | null {
  if (!Number.isFinite(now)) return null;
  if (lastBackupAt === null || lastBackupAt === undefined || !Number.isFinite(lastBackupAt)) {
    return 'missing';
  }
  return now - lastBackupAt > BACKUP_WARNING_MS ? 'stale' : null;
}

export function backupWarningMessage(kind: BackupWarningKind): string {
  return kind === 'stale' ? BACKUP_BANNER.staleMessage : BACKUP_BANNER.missingMessage;
}

/** C8 is hidden offline (H C8, G 3절). */
export function shouldShowBackupWarning(
  online: boolean,
  lastBackupAt: number | null | undefined,
  now: number
): boolean {
  return online && backupWarningKind(lastBackupAt, now) !== null;
}

export interface UpdateBannerContent {
  message: string;
  syncLabel: string;
  refreshLabel: string;
  hasPending: boolean;
}

export function updateBannerContent(
  pendingChanges: number,
  pendingMedia: number
): UpdateBannerContent {
  const changes =
    Number.isFinite(pendingChanges) && pendingChanges > 0 ? Math.trunc(pendingChanges) : 0;
  const media = Number.isFinite(pendingMedia) && pendingMedia > 0 ? Math.trunc(pendingMedia) : 0;
  const hasPending = changes > 0 || media > 0;
  const message = hasPending
    ? `${UPDATE_BANNER.message} (${[
        `미전송 ${changes}건`,
        ...(media > 0 ? [`미디어 ${media}개`] : []),
        '먼저 동기화 권장'
      ].join(' · ')})`
    : UPDATE_BANNER.message;
  return {
    message,
    syncLabel: UPDATE_BANNER.syncLabel,
    refreshLabel: UPDATE_BANNER.refreshLabel,
    hasPending
  };
}

export type InstallPlatform = 'ios' | 'other';

export function detectInstallPlatform(userAgent: string, maxTouchPoints = 0): InstallPlatform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
  // iPadOS 13+ reports a Macintosh user agent with touch support.
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'ios';
  return 'other';
}

export function isStandaloneMode(
  displayModeStandalone: boolean,
  navigatorStandalone: boolean
): boolean {
  return displayModeStandalone || navigatorStandalone;
}

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type PersistRequestResult = 'persisted' | 'denied' | 'unsupported' | 'error';

export interface PersistManager {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
}

/**
 * Requests persistent storage when supported. Returns `unsupported` without
 * calling anything when `navigator.storage.persist` is unavailable so callers
 * can omit the UI quietly (F 7절, D09).
 */
export async function requestPersistentStorage(
  manager?: PersistManager | null
): Promise<PersistRequestResult> {
  const storage =
    manager === undefined
      ? typeof navigator === 'undefined'
        ? undefined
        : (navigator.storage as PersistManager | undefined)
      : manager;
  if (!storage || typeof storage.persist !== 'function') return 'unsupported';
  try {
    if (typeof storage.persisted === 'function' && (await storage.persisted())) {
      return 'persisted';
    }
    return (await storage.persist()) ? 'persisted' : 'denied';
  } catch {
    return 'error';
  }
}

export function isPersistSupported(manager?: PersistManager | null): boolean {
  const storage =
    manager === undefined
      ? typeof navigator === 'undefined'
        ? undefined
        : (navigator.storage as PersistManager | undefined)
      : manager;
  return Boolean(storage && typeof storage.persist === 'function');
}

export function persistResultMessage(result: PersistRequestResult): string {
  switch (result) {
    case 'persisted':
      return '지속 저장을 허용했습니다.';
    case 'denied':
      return '지속 저장 요청이 거부되었습니다.';
    case 'error':
      return '지속 저장을 요청하지 못했습니다.';
    default:
      return '';
  }
}
