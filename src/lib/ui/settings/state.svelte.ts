/**
 * P07 settings screen state (H P07, J 8절, F 6절).
 *
 * Local settings and device state read from the IndexedDB copy; only the
 * other-device list/revoke call online APIs. Every settings write goes through
 * `upsertSettingsLocally`.
 */
import {
  discardPendingForNewDevice,
  upsertSettingsLocally,
  type SettingsRow,
  type SyncRunResult,
  type SyncStatus
} from '#lib/client/index.js';
import { getRuntime } from '../runtime.js';
import { app } from '../state/app.svelte.js';
import {
  createHttpDevicesApi,
  type DevicesApi,
  type DevicesOutcome,
  type DeviceItem,
  type RevokeOutcome
} from './api.js';
import { localDeviceName } from './model.js';

export interface FailedMediaItem {
  sha256: string;
  error: string;
}

export class SettingsState {
  loading = $state(true);
  loadedAt = $state(0);
  error = $state('');
  row = $state<SettingsRow | null>(null);

  deviceId = $state('');
  deviceName = $state(
    typeof navigator !== 'undefined' ? localDeviceName(navigator.userAgent) : '기기'
  );
  pendingChanges = $state(0);
  pendingMedia = $state(0);
  failedMedia = $state<FailedMediaItem[]>([]);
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
    this.unsubscribe = getRuntime().bus.subscribe((message) => {
      if (
        message.tables.some((table) =>
          ['settings', 'outbox', 'media_cache', 'sync_state'].includes(table)
        )
      ) {
        void this.reload();
      }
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
      this.pendingChanges = pending;
      this.pendingMedia = mediaRows.filter((item) => item.uploaded === 0).length;
      this.failedMedia = mediaRows
        .filter((item) => item.upload_error !== null)
        .map((item) => ({ sha256: item.sha256, error: item.upload_error ?? '업로드 실패' }));
      this.deviceId = syncState?.device_id ?? '';
      const liveSkew = app.status.clockSkewMs;
      this.clockOffsetMs = liveSkew !== 0 ? liveSkew : (syncState?.clock_offset_ms ?? 0);
      this.lastSyncedAt = app.status.lastSyncedAt;
      this.countMismatch = app.status.countMismatch;
      this.syncErrors = [...app.status.errors];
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
    return result;
  }

  async resetDevice(): Promise<SyncRunResult> {
    const runtime = getRuntime();
    await discardPendingForNewDevice(runtime.db);
    runtime.engine.resume();
    const result = await runtime.engine.request('startup', { counts: true });
    await this.reload();
    return result;
  }

  async loadDevices(): Promise<DevicesOutcome | null> {
    if (!app.online) {
      this.devices = [];
      this.devicesLoaded = false;
      this.devicesLoading = false;
      this.devicesError = '';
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
