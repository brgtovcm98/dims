/**
 * App-wide UI state: theme, online flag, sync status and toasts (H C1·C3·C5,
 * G 1절). Screen-specific state classes live beside their screens.
 */
import { browser } from '$app/env';
import type { SyncStatus } from '#lib/client/index.js';
import { upsertSettingsLocally } from '#lib/client/index.js';
import { settingsNeedsNormalization } from '#lib/shared/settings.js';
import { getRuntime } from '../runtime.js';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export interface ToastMessage {
  id: number;
  message: string;
  actionLabel?: string;
  action?: () => void;
}

const THEME_KEY = 'dims-theme';
const TOAST_MS = 4000;

function initialStatus(): SyncStatus {
  return {
    state: 'idle',
    pending: 0,
    mediaPending: 0,
    clockSkewMs: 0,
    clockSkewWarning: false,
    countMismatch: null,
    pullProgress: null,
    errors: [],
    lastSyncedAt: null
  };
}

class AppState {
  theme = $state<ThemePreference>('system');
  resolvedTheme = $state<ResolvedTheme>('light');
  status = $state<SyncStatus>(initialStatus());
  online = $state(true);
  activeToast = $state<ToastMessage | null>(null);
  ready = $state(false);
  upgradeNoticeOpen = $state(false);

  private initialized = false;
  private mediaQuery: MediaQueryList | null = null;
  private toastId = 0;
  private toastQueue: ToastMessage[] = [];
  private toastTimer: number | null = null;

  /** The visible toast queue (C5: one current toast at a time). */
  get toasts(): ToastMessage[] {
    return this.activeToast ? [this.activeToast] : [];
  }

  set toasts(value: ToastMessage[]) {
    this.clearToastTimer();
    this.toastQueue = [];
    this.activeToast = value.at(-1) ?? null;
    if (this.activeToast) this.scheduleToastDismiss(this.activeToast.id);
  }

  init(): void {
    if (!browser || this.initialized) return;
    this.initialized = true;

    this.theme = readStoredTheme();
    this.applyTheme();

    this.mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    this.mediaQuery.addEventListener('change', this.onSystemTheme);
    window.addEventListener('online', this.onOnline);
    window.addEventListener('offline', this.onOffline);
    this.online = navigator.onLine;

    const runtime = getRuntime();
    this.status = runtime.engine.getStatus();
    runtime.engine.subscribe((status) => {
      this.status = status;
    });

    void runtime.db.settings.get('singleton').then((row) => {
      if (row && isTheme(row.theme)) {
        this.theme = row.theme;
        this.applyTheme();
        this.ready = true;
      }
    });
  }

  async setTheme(theme: ThemePreference): Promise<void> {
    this.theme = theme;
    this.applyTheme();
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Private mode may reject storage; the current tab still updates.
    }
    if (!browser) return;
    const runtime = getRuntime();
    const row = await runtime.db.settings.get('singleton');
    if (row) {
      const adjusted = settingsNeedsNormalization(row);
      await upsertSettingsLocally(runtime.store, { theme });
      if (adjusted) {
        this.toast('일부 값이 허용 범위를 벗어나 조정됨');
      }
    }
  }

  cycleTheme(): void {
    void this.setTheme(
      this.theme === 'system' ? 'light' : this.theme === 'light' ? 'dark' : 'system'
    );
  }

  async syncNow(): Promise<void> {
    if (!browser) return;
    await getRuntime().engine.request('manual', { counts: true });
  }

  showUpgradeNotice(): void {
    this.upgradeNoticeOpen = true;
  }

  toast(message: string, actionLabel?: string, action?: () => void): void {
    const next: ToastMessage = { id: ++this.toastId, message, actionLabel, action };
    if (this.activeToast?.message === message) {
      this.activeToast = next;
      this.scheduleToastDismiss(next.id);
      return;
    }
    const queuedIndex = this.toastQueue.findIndex((toast) => toast.message === message);
    if (queuedIndex >= 0) {
      this.toastQueue[queuedIndex] = next;
      return;
    }
    if (!this.activeToast) {
      this.showToast(next);
      return;
    }
    this.toastQueue.push(next);
  }

  dismissToast(id: number): void {
    if (this.activeToast?.id === id) {
      this.clearToastTimer();
      this.showNextToast();
      return;
    }
    const queuedIndex = this.toastQueue.findIndex((toast) => toast.id === id);
    if (queuedIndex >= 0) this.toastQueue.splice(queuedIndex, 1);
  }

  private showToast(toast: ToastMessage): void {
    this.activeToast = toast;
    this.scheduleToastDismiss(toast.id);
  }

  private showNextToast(): void {
    this.activeToast = null;
    const next = this.toastQueue.shift();
    if (next) this.showToast(next);
  }

  private scheduleToastDismiss(id: number): void {
    this.clearToastTimer();
    this.toastTimer = window.setTimeout(() => {
      this.toastTimer = null;
      if (this.activeToast?.id === id) this.showNextToast();
    }, TOAST_MS);
  }

  private clearToastTimer(): void {
    if (this.toastTimer === null) return;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = null;
  }

  private applyTheme(): void {
    if (!browser) return;
    const resolved =
      this.theme === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : this.theme;
    this.resolvedTheme = resolved;
    document.documentElement.dataset.theme = resolved;
  }

  private onSystemTheme = (): void => {
    if (this.theme === 'system') this.applyTheme();
  };

  private onOnline = (): void => {
    this.online = true;
  };

  private onOffline = (): void => {
    this.online = false;
  };
}

function isTheme(value: string): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

function readStoredTheme(): ThemePreference {
  try {
    const value = localStorage.getItem(THEME_KEY);
    if (value && isTheme(value)) return value;
  } catch {
    // ignore
  }
  return 'system';
}

export const app = new AppState();
