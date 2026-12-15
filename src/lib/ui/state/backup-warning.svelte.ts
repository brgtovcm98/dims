/**
 * C8 backup warning state (H C8, G 3절): reads `sync_state.last_backup_at`
 * from the local copy, follows sync updates and recomputes the 36-hour
 * boundary every minute.
 */
import { getRuntime } from '../runtime.js';
import { backupWarningKind, type BackupWarningKind } from '../pwa.js';

class BackupWarningState {
  lastBackupAt = $state<number | null>(null);
  loaded = $state(false);
  now = $state(Date.now());

  private started = false;
  private loading = false;
  private dirty = false;
  private unsubscribeBus: (() => void) | null = null;
  private unsubscribeEngine: (() => void) | null = null;
  private timer: number | null = null;

  get kind(): BackupWarningKind | null {
    if (!this.loaded) return null;
    return backupWarningKind(this.lastBackupAt, this.now);
  }

  start(): void {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    const runtime = getRuntime();
    void this.reload();
    this.unsubscribeBus = runtime.bus.subscribe((message) => {
      if (message.tables.includes('sync_state')) void this.reload();
    });
    this.unsubscribeEngine = runtime.engine.subscribe(() => {
      void this.reload();
    });
    this.timer = window.setInterval(() => {
      this.now = Date.now();
      void this.reload();
    }, 60_000);
  }

  stop(): void {
    this.started = false;
    this.unsubscribeBus?.();
    this.unsubscribeBus = null;
    this.unsubscribeEngine?.();
    this.unsubscribeEngine = null;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  async reload(): Promise<void> {
    if (this.loading) {
      this.dirty = true;
      return;
    }
    this.loading = true;
    this.dirty = false;
    try {
      const row = await getRuntime().db.sync_state.get('singleton');
      this.lastBackupAt = row?.last_backup_at ?? null;
      this.now = Date.now();
      this.loaded = true;
    } catch {
      // Keep the last known value when IndexedDB is briefly unavailable.
    } finally {
      this.loading = false;
      if (this.dirty) {
        this.dirty = false;
        void this.reload();
      }
    }
  }

  /** Test seam. */
  set(lastBackupAt: number | null, now: number, loaded = true): void {
    this.lastBackupAt = lastBackupAt;
    this.now = now;
    this.loaded = loaded;
  }
}

export const backupWarning = new BackupWarningState();
