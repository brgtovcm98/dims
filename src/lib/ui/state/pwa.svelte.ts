/**
 * Service worker update tracking (C2) and install guide state (D09).
 * Watches the SvelteKit-registered module worker; never calls skipWaiting on
 * its own (J 11절, G 4절).
 */
import { browser } from '$app/env';
import {
  detectInstallPlatform,
  isStandaloneMode,
  requestPersistentStorage,
  type BeforeInstallPromptEvent,
  type InstallPlatform
} from '../pwa.js';

class PwaUpdateState {
  waiting = $state(false);
  applying = $state(false);
  private started = false;
  private registration: ServiceWorkerRegistration | null = null;
  private watchedWorkers = new WeakSet<ServiceWorker>();

  start(): void {
    if (!browser || this.started || typeof navigator === 'undefined') return;
    if (!('serviceWorker' in navigator)) return;
    this.started = true;
    navigator.serviceWorker.addEventListener('controllerchange', this.onControllerChange);
    void navigator.serviceWorker
      .getRegistration('/')
      .then((registration) => {
        if (registration) this.attach(registration);
      })
      .catch(() => undefined);
    void navigator.serviceWorker.ready
      .then((registration) => this.attach(registration))
      .catch(() => undefined);
  }

  private attach(registration: ServiceWorkerRegistration): void {
    if (this.registration === registration) {
      this.sync(registration);
      return;
    }
    this.registration = registration;
    registration.addEventListener('updatefound', () => this.sync(registration));
    this.sync(registration);
  }

  private sync(registration: ServiceWorkerRegistration): void {
    if (registration.waiting) this.waiting = true;
    this.watchInstalling(registration, registration.installing);
  }

  private watchInstalling(
    registration: ServiceWorkerRegistration,
    worker: ServiceWorker | null
  ): void {
    if (!worker || this.watchedWorkers.has(worker)) return;
    this.watchedWorkers.add(worker);
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && registration.waiting) this.waiting = true;
    });
  }

  private onControllerChange = (): void => {
    if (this.applying) window.location.reload();
  };

  async applyUpdate(): Promise<void> {
    if (!browser || this.applying) return;
    let registration = this.registration;
    if (!registration && 'serviceWorker' in navigator) {
      registration = (await navigator.serviceWorker.getRegistration('/')) ?? null;
    }
    const waiting = registration?.waiting;
    if (!waiting) {
      this.waiting = false;
      return;
    }
    this.applying = true;
    waiting.postMessage({ type: 'SKIP_WAITING' });
  }

  /** Test seam. */
  setWaiting(value: boolean): void {
    this.waiting = value;
    if (!value) this.applying = false;
  }
}

class InstallGuideState {
  platform = $state<InstallPlatform>('other');
  standalone = $state(false);
  canPrompt = $state(false);
  persistResult = $state('');
  private promptEvent: BeforeInstallPromptEvent | null = null;
  private initialized = false;

  init(): void {
    if (!browser || this.initialized) return;
    this.initialized = true;
    this.platform = detectInstallPlatform(navigator.userAgent ?? '', navigator.maxTouchPoints ?? 0);
    this.updateStandalone();
    if (typeof window.matchMedia === 'function') {
      window
        .matchMedia('(display-mode: standalone)')
        .addEventListener?.('change', this.updateStandalone);
    }
    window.addEventListener('appinstalled', this.onAppInstalled);
    void this.autoRequestPersist();
  }

  private updateStandalone = (): void => {
    if (!browser) return;
    this.standalone = isStandaloneMode(
      typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches,
      (navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  };

  capturePrompt(event: BeforeInstallPromptEvent): void {
    event.preventDefault();
    this.promptEvent = event;
    this.canPrompt = true;
  }

  async promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    const promptEvent = this.promptEvent;
    if (!promptEvent) return 'unavailable';
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      this.promptEvent = null;
      this.canPrompt = false;
      if (choice.outcome === 'accepted') {
        this.standalone = true;
        void this.autoRequestPersist();
      }
      return choice.outcome;
    } catch {
      this.promptEvent = null;
      this.canPrompt = false;
      return 'unavailable';
    }
  }

  private onAppInstalled = (): void => {
    this.promptEvent = null;
    this.canPrompt = false;
    this.standalone = true;
    void this.autoRequestPersist();
  };

  private async autoRequestPersist(): Promise<void> {
    if (!this.standalone) return;
    const result = await requestPersistentStorage();
    this.persistResult = result === 'unsupported' ? '' : result;
  }

  /** Test seam. */
  reset(): void {
    this.platform = 'other';
    this.standalone = false;
    this.canPrompt = false;
    this.persistResult = '';
    this.promptEvent = null;
    this.initialized = false;
  }
}

export const pwaUpdate = new PwaUpdateState();
export const installGuide = new InstallGuideState();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    installGuide.capturePrompt(event as BeforeInstallPromptEvent);
  });
}
