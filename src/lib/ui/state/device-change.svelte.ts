/**
 * Global D12 device-change prompt (F 6절, H D12). One dialog handles the
 * login continuation, startup recovery and C1 re-open paths.
 */
import {
  adoptPendingForNewDevice,
  discardPendingForNewDevice,
  pendingDeviceWork
} from '#lib/client/index.js';
import { getRuntime } from '../runtime.js';

export interface DeviceChangePrompt {
  pending: number;
  mediaPending: number;
  onResolved?: () => void | Promise<void>;
}

class DeviceChangeState {
  open = $state(false);
  pending = $state(0);
  mediaPending = $state(0);
  busy = $state(false);
  private continuation: (() => void | Promise<void>) | null = null;

  show(prompt: DeviceChangePrompt): void {
    this.pending = prompt.pending;
    this.mediaPending = prompt.mediaPending;
    this.continuation = prompt.onResolved ?? null;
    this.open = true;
  }

  hide(): void {
    this.open = false;
    this.pending = 0;
    this.mediaPending = 0;
    this.busy = false;
    this.continuation = null;
  }

  confirm(): Promise<void> {
    return this.resolve('adopt');
  }

  cancel(): Promise<void> {
    return this.resolve('discard');
  }

  private async resolve(choice: 'adopt' | 'discard'): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const runtime = getRuntime();
    try {
      if (choice === 'adopt') await adoptPendingForNewDevice(runtime.db);
      else await discardPendingForNewDevice(runtime.db);
      runtime.engine.resume();
      const continuation = this.continuation;
      this.open = false;
      this.pending = 0;
      this.mediaPending = 0;
      this.continuation = null;
      if (continuation) await continuation();
      else runtime.resumeAfterDeviceChange();
    } finally {
      this.busy = false;
    }
  }
}

export const deviceChange = new DeviceChangeState();

/**
 * Re-opens D12 when the persisted device-change marker still has pending work.
 * Returns false and resumes startup sync when the marker is absent or stale.
 */
export async function openDeviceChangePrompt(
  onResolved?: () => void | Promise<void>
): Promise<boolean> {
  const runtime = getRuntime();
  const work = await pendingDeviceWork(runtime.db);
  if (!work) {
    if (runtime.engine.getStatus().state === 'device_changed') runtime.engine.resume();
    runtime.resumeAfterDeviceChange();
    return false;
  }
  runtime.engine.pauseForDeviceChange();
  deviceChange.show({
    pending: work.pending,
    mediaPending: work.mediaPending,
    ...(onResolved ? { onResolved } : {})
  });
  return true;
}
