/**
 * P07 settings screen state (H P07, J 8절, F 6절).
 *
 * Local settings and device state read from the IndexedDB copy; only the
 * other-device list/revoke call online APIs. Every settings write goes through
 * `upsertSettingsLocally`.
 */
import {
  mediaUploadErrorMessage,
  upsertSettingsLocally,
  type SettingsRow,
  type SyncRunResult,
  type SyncStatus
} from '#lib/client/index.js';
import { settingsNeedsNormalization } from '#lib/shared/settings.js';
import { getRuntime } from '../runtime.js';
import { app } from '../state/app.svelte.js';
import { isPersistSupported, persistResultMessage, requestPersistentStorage } from '../pwa.js';
import {
  createHttpDevicesApi,
  type DevicesApi,
  type DevicesOutcome,
  type DeviceItem,
  type RevokeOutcome
} from './api.js';
import { localDeviceName, type PersistedStorageState } from './model.js';

export interface FailedMediaItem {
  sha256: string;
  error: string;
  /** Raw stored failure kept for internal details; never rendered directly. */
  detail: string;
}

function displayUploadError(raw: string): string {
  if (/[가-힣]/.test(raw)) return raw;
  const status = /^HTTP\s+(\d+)$/i.exec(raw.trim());
  return status
    ? mediaUploadErrorMessage(Number(status[1]))
    : '미디어를 업로드하지 못했습니다. 잠시 후 다시 시도해 주세요.';
}

function displaySyncError(raw: string): string {
  return /[가-힣]/.test(raw) ? raw : '동기화하지 못했습니다. 잠시 후 다시 시도해 주세요.';
}

export type ResetDeviceResult =
  | { status: 'reset'; sync: SyncRunResult }
  | { status: 'offline' }
  | { status: 'pending_changed'; pendingChanges: number; pendingMedia: number }
  | { status: 'unavailable'; offline: boolean; message: string }
  | { status: 'sync_failed'; sync: SyncRunResult };

export class SettingsState {
  loading = $state(true);
  loadedAt = $state(0);
  error = $state('');
  row = $state<SettingsRow | null>(null);
  legacyValuesAdjusted = $state(false);

  deviceId = $state('');
  deviceName = $state(
    typeof navigator !== 'undefined' ? localDeviceName(navigator.userAgent) : '기기'
  );
  pendingChanges = $state(0);
  pendingMedia = $state(0);
  mediaCacheBytes = $state(0);
  failedMedia = $state<FailedMediaItem[]>([]);
  storageEstimateSupported = $state(true);
  storageUsageBytes = $state<number | null>(null);
  storageQuotaBytes = $state<number | null>(null);
  persistedStorage = $state<PersistedStorageState>('unknown');
  persistSupported = $state(false);
  persistRequesting = $state(false);
  persistNotice = $state('');
  clockOffsetMs = $state(0);
  lastSyncedAt = $state<number | null>(null);
  countMismatch = $state<SyncStatus['countMismatch']>(null);
  syncErrors = $state<string[]>([]);

  devices = $state<DeviceItem[]>([]);
  devicesLoading = $state(false);
  devicesLoaded = $state(false);
  devicesError = $state('');

  private unsubscribe: (() => void) | null = null;
  private reloading = false;
  private dirty = false;
  private devicesRequest = 0;
  private api: DevicesApi = createHttpDevicesApi();

  start(): void {
    if (this.unsubscribe) return;
    void this.reload(true);
    void this.refreshStorage();
    this.unsubscribe = getRuntime().bus.subscribe(() => {
      void this.reload();
    });
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  async reload(initial = false): Promise<void> {
    if (this.reloading) {
      this.dirty = true;
      return;
    }
    this.reloading = true;
    this.dirty = false;
    if (initial) this.loading = true;
    try {
      const { db } = getRuntime();
      const [row, pending, mediaRows, syncState] = await Promise.all([
        db.settings.get('singleton'),
        db.outbox.count(),
        db.media_cache.toArray(),
        db.sync_state.get('singleton')
      ]);
      this.row = row ?? null;
      this.legacyValuesAdjusted = row ? settingsNeedsNormalization(row) : false;
      this.pendingChanges = pending;
      this.pendingMedia = mediaRows.filter((item) => item.uploaded === 0).length;
      this.mediaCacheBytes = mediaRows.reduce((total, item) => total + item.size, 0);
      this.failedMedia = mediaRows
        .filter((item) => item.upload_error !== null)
        .map((item) => {
          const raw = item.upload_error ?? '';
          return {
            sha256: item.sha256,
            error: displayUploadError(raw),
            detail: raw
          };
        });
      this.deviceId = syncState?.device_id ?? '';
      const liveSkew = app.status.clockSkewMs;
      this.clockOffsetMs = liveSkew !== 0 ? liveSkew : (syncState?.clock_offset_ms ?? 0);
      this.lastSyncedAt = app.status.lastSyncedAt;
      this.countMismatch = app.status.countMismatch;
      this.syncErrors = app.status.errors
        .map(displaySyncError)
        .filter((message, index, list) => list.indexOf(message) === index);
      this.error = row ? '' : '로컬 사본이 없습니다. 로그인해 주세요.';
      this.loadedAt = Date.now();
    } catch (error) {
      this.error = error instanceof Error ? error.message : '설정을 불러오지 못했습니다.';
    } finally {
      this.reloading = false;
      this.loading = false;
      if (this.dirty) {
        this.dirty = false;
        void this.reload();
      }
    }
  }

  /** Freshly reads pending outbox/media counts (D05 confirmation checks). */
  async refreshPending(): Promise<{ changes: number; media: number }> {
    const { db } = getRuntime();
    const [changes, media] = await Promise.all([
      db.outbox.count(),
      db.media_cache.where('uploaded').equals(0).count()
    ]);
    this.pendingChanges = changes;
    this.pendingMedia = media;
    return { changes, media };
  }

  private async refreshStorage(): Promise<void> {
    const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!storage || typeof storage.estimate !== 'function') {
      this.storageEstimateSupported = false;
      this.storageUsageBytes = null;
      this.storageQuotaBytes = null;
    } else {
      try {
        const estimate = await storage.estimate();
        this.storageEstimateSupported = true;
        this.storageUsageBytes = estimate.usage ?? null;
        this.storageQuotaBytes = estimate.quota ?? null;
      } catch {
        this.storageEstimateSupported = false;
        this.storageUsageBytes = null;
        this.storageQuotaBytes = null;
      }
    }
    this.persistSupported = isPersistSupported(storage);
    if (!storage || typeof storage.persisted !== 'function') {
      this.persistedStorage = 'unsupported';
      return;
    }
    try {
      this.persistedStorage = (await storage.persisted()) ? 'persisted' : 'not_persisted';
    } catch {
      this.persistedStorage = 'unknown';
    }
  }

  async requestPersist(): Promise<void> {
    if (this.persistRequesting || !this.persistSupported) return;
    this.persistRequesting = true;
    try {
      const result = await requestPersistentStorage();
      if (result === 'unsupported') {
        this.persistSupported = false;
        this.persistNotice = '';
        return;
      }
      if (result === 'persisted') this.persistedStorage = 'persisted';
      else if (result === 'denied') this.persistedStorage = 'not_persisted';
      this.persistNotice = persistResultMessage(result);
    } finally {
      this.persistRequesting = false;
    }
  }

  async saveSettings(patch: Partial<SettingsRow>): Promise<SettingsRow | null> {
    if (Object.keys(patch).length === 0) return null;
    const row = await upsertSettingsLocally(getRuntime().store, patch);
    this.row = row;
    await this.reload();
    return row;
  }

  async setTheme(theme: 'system' | 'light' | 'dark'): Promise<void> {
    await app.setTheme(theme);
    await this.reload();
  }

  async syncNow(): Promise<SyncRunResult> {
    const result = await getRuntime().engine.request('manual', { counts: true });
    await this.reload();
    void this.refreshStorage();
    return result;
  }

  async resetDevice(expectedPending?: {
    changes: number;
    media: number;
  }): Promise<ResetDeviceResult> {
    if (!app.online) {
      await this.refreshPending();
      return { status: 'offline' };
    }
    const pending = await this.refreshPending();
    if (!app.online) return { status: 'offline' };
    if (
      expectedPending &&
      (pending.changes !== expectedPending.changes || pending.media !== expectedPending.media)
    ) {
      return {
        status: 'pending_changed',
        pendingChanges: pending.changes,
        pendingMedia: pending.media
      };
    }
    if (!app.online) return { status: 'offline' };

    // F 6절: never clear the local copy unless the server is reachable.
    const reachable = await this.api.list();
    if (!app.online) return { status: 'offline' };
    if (!reachable.ok) {
      return { status: 'unavailable', offline: reachable.offline, message: reachable.message };
    }

    const runtime = getRuntime();
    const result = await runtime.engine.resetLocalCopy();
    await this.reload();
    void this.refreshStorage();
    if (result.state !== 'idle') return { status: 'sync_failed', sync: result };
    return { status: 'reset', sync: result };
  }

  clearDevicesOffline(): void {
    if (this.devicesLoading) this.devicesRequest += 1;
    this.devices = [];
    this.devicesLoaded = false;
    this.devicesLoading = false;
    this.devicesError = '';
  }

  async loadDevices(): Promise<DevicesOutcome | null> {
    if (!app.online) {
      this.clearDevicesOffline();
      return null;
    }
    const request = ++this.devicesRequest;
    this.devicesLoading = true;
    this.devicesError = '';
    const outcome = await this.api.list();
    if (request !== this.devicesRequest) return outcome;
    this.devicesLoading = false;
    if (outcome.ok) {
      this.devices = outcome.devices;
      this.devicesLoaded = true;
      this.devicesError = '';
    } else {
      this.devicesError = outcome.message;
      this.devicesLoaded = false;
    }
    return outcome;
  }

  async revokeDevice(id: string): Promise<RevokeOutcome> {
    const outcome = await this.api.revoke(id);
    if (outcome.ok) await this.loadDevices();
    return outcome;
  }
}
