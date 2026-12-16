/**
 * Cross-tab notification (`BroadcastChannel('local-db')`, F 2절·J 4절).
 *
 * Local subscribers are notified too, because BroadcastChannel does not deliver
 * a message to the posting context.
 */

export interface LocalDbMessage {
  tables: readonly string[];
  /** `local` for a local write, `sync` after a sync run, `system` otherwise. */
  origin: 'local' | 'sync' | 'system';
  at: number;
}

export interface LocalDbMessageMeta {
  /** True for the synchronous notification of this tab's own emit. */
  self: boolean;
}

export interface LocalBus {
  emit(tables: readonly string[], origin?: LocalDbMessage['origin']): void;
  subscribe(listener: (message: LocalDbMessage, meta: LocalDbMessageMeta) => void): () => void;
  close(): void;
}

export interface LocalBusOptions {
  channelName?: string;
  channelFactory?: (name: string) => BroadcastChannel | null;
  now?: () => number;
}

export function createLocalBus(options: LocalBusOptions = {}): LocalBus {
  const name = options.channelName ?? 'local-db';
  const now = options.now ?? Date.now;
  const listeners = new Set<(message: LocalDbMessage, meta: LocalDbMessageMeta) => void>();

  let channel: BroadcastChannel | null = null;
  if (options.channelFactory) {
    channel = options.channelFactory(name);
  } else if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(name);
  }

  const deliver = (message: LocalDbMessage, meta: LocalDbMessageMeta): void => {
    for (const listener of [...listeners]) {
      listener(message, meta);
    }
  };

  if (channel) {
    channel.onmessage = (event: MessageEvent<LocalDbMessage>) => {
      if (event.data && Array.isArray(event.data.tables)) {
        deliver(event.data, { self: false });
      }
    };
  }

  return {
    emit(tables, origin = 'local') {
      const message: LocalDbMessage = { tables: [...tables], origin, at: now() };
      deliver(message, { self: true });
      channel?.postMessage(message);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      listeners.clear();
      channel?.close();
      channel = null;
    }
  };
}
