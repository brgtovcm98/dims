/**
 * Browser runtime wiring for the M2 client library (J 2·6절).
 *
 * Screens call this singleton instead of constructing Dexie/Dexie writes
 * themselves. It is created lazily so SSR and tests never open IndexedDB.
 */
import type { LocalBus } from '#lib/client/bus.js';
import {
  createLocalBus,
  createClientStore,
  createHttpTransport,
  createLocalWrite,
  createSyncTriggers,
  getDimsDB,
  pendingDeviceChange,
  pendingDeviceWork,
  SyncEngine,
  type ClientStore,
  type DimsDB,
  type FetchedMedia,
  type PendingDeviceWork,
  type SyncStatus,
  type SyncTransport
} from '#lib/client/index.js';
import { deleteNoteLocally } from '#lib/client/write/actions/delete.js';
import { registerNoteDeleteContract } from './notes/delete-contract.js';

export interface ClientRuntimeOptions {
  db?: DimsDB;
  transport?: SyncTransport;
  bus?: LocalBus;
  now?: () => number;
  prefetch?: boolean;
  collectQueueMediaShas?: (now: number) => Promise<string[]>;
}

export interface ClientRuntime {
  db: DimsDB;
  bus: LocalBus;
  engine: SyncEngine;
  triggers: ReturnType<typeof createSyncTriggers>;
  store: ClientStore;
  fetchMedia(sha256: string): Promise<FetchedMedia | null>;
  /**
   * Starts startup sync unless D12 is still pending (F 6절). Returns the
   * pending device work when the caller must reopen D12 before syncing.
   */
  start(): Promise<PendingDeviceWork | null>;
  /** Starts triggers after D12 was resolved outside the login flow. */
  resumeAfterDeviceChange(): void;
  stop(): void;
  isStarted(): boolean;
}

export function createClientRuntime(options: ClientRuntimeOptions = {}): ClientRuntime {
  const db = options.db ?? getDimsDB();
  const bus = options.bus ?? createLocalBus();
  const transport = options.transport ?? createHttpTransport();
  const engine = new SyncEngine({
    db,
    transport,
    bus,
    ...(options.now ? { now: options.now } : {}),
    ...(options.prefetch !== undefined ? { prefetch: options.prefetch } : {}),
    ...(options.collectQueueMediaShas
      ? { collectQueueMediaShas: options.collectQueueMediaShas }
      : {})
  });
  const triggers = createSyncTriggers(engine);
  const write = createLocalWrite(db, {
    bus,
    scheduleSync: () => triggers.notifyWrite()
  });
  const store = createClientStore(db, write);

  // P04/P05 delete buttons: connect the real `deleteNoteLocally` (t3d) so
  // note deletion is a local tombstone + one outbox op, like every write.
  registerNoteDeleteContract({
    deleteNoteLocally: async (target, noteId) => {
      await deleteNoteLocally(target, { noteId });
    }
  });

  let started = false;
  let triggersRunning = false;
  // Requests triggered by child screens before start() resolves must not slip
  // past a persisted D12 marker.
  if (pendingDeviceChange()) engine.pauseForDeviceChange();

  return {
    db,
    bus,
    engine,
    triggers,
    store,
    fetchMedia: (sha256) =>
      transport.fetchMedia ? transport.fetchMedia(sha256) : Promise.resolve(null),
    async start() {
      if (started) return null;
      started = true;
      if (pendingDeviceChange()) engine.pauseForDeviceChange();
      const work = await pendingDeviceWork(db);
      if (work) {
        engine.pauseForDeviceChange();
        return work;
      }
      if (engine.getStatus().state === 'device_changed') engine.resume();
      if (!triggersRunning) {
        triggersRunning = true;
        triggers.start();
      }
      return null;
    },
    resumeAfterDeviceChange() {
      if (!started || triggersRunning) return;
      triggersRunning = true;
      triggers.start();
    },
    stop() {
      if (!started) return;
      started = false;
      triggersRunning = false;
      triggers.stop();
    },
    isStarted() {
      return started;
    }
  };
}

let runtime: ClientRuntime | null = null;

export function getRuntime(): ClientRuntime {
  runtime ??= createClientRuntime();
  return runtime;
}

export function isRuntimeStarted(): boolean {
  return runtime?.isStarted() ?? false;
}

export function syncNow(): Promise<void> {
  return getRuntime()
    .engine.request('manual', { counts: true })
    .then(() => undefined);
}

export function statusSnapshot(): SyncStatus {
  return getRuntime().engine.getStatus();
}
