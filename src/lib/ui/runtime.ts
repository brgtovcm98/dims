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
  SyncEngine,
  type ClientStore,
  type DimsDB,
  type FetchedMedia,
  type SyncStatus
} from '#lib/client/index.js';
import { deleteNoteLocally } from '#lib/client/write/actions/delete.js';
import { registerNoteDeleteContract } from './notes/delete-contract.js';

export interface ClientRuntime {
  db: DimsDB;
  bus: LocalBus;
  engine: SyncEngine;
  triggers: ReturnType<typeof createSyncTriggers>;
  store: ClientStore;
  fetchMedia(sha256: string): Promise<FetchedMedia | null>;
  start(): void;
  stop(): void;
}

let runtime: ClientRuntime | null = null;
let started = false;

export function getRuntime(): ClientRuntime {
  if (runtime) return runtime;

  const db = getDimsDB();
  const bus = createLocalBus();
  const transport = createHttpTransport();
  const engine = new SyncEngine({ db, transport, bus });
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

  runtime = {
    db,
    bus,
    engine,
    triggers,
    store,
    fetchMedia: (sha256) =>
      transport.fetchMedia ? transport.fetchMedia(sha256) : Promise.resolve(null),
    start() {
      if (started) return;
      started = true;
      triggers.start();
    },
    stop() {
      if (!started) return;
      started = false;
      triggers.stop();
    }
  };
  return runtime;
}

export function isRuntimeStarted(): boolean {
  return started;
}

export function syncNow(): Promise<void> {
  return getRuntime()
    .engine.request('manual', { counts: true })
    .then(() => undefined);
}

export function statusSnapshot(): SyncStatus {
  return getRuntime().engine.getStatus();
}
