import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import {
  createTestDb,
  createTestStore,
  FakeSyncServer,
  seedBuiltinData
} from '../client/__fixtures__/testing.js';
import type { DimsDB } from '../client/db/dexie.js';
import { createLocalBus } from '../client/bus.js';
import { saveNoteLocally } from '../client/write/actions/note.js';
import { reviewCardLocally } from '../client/write/actions/review.js';
import { attachMedia } from '../client/media/attach.js';
import { adoptPendingForNewDevice, applyLoginDevice } from '../client/session.js';
import { createClientRuntime } from './runtime.js';

const NOW = 1_700_000_000_000;

let db: DimsDB;

function installStorage(): Map<string, string> {
  const memory = new Map<string, string>();
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key)
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true
  });
  return memory;
}

async function addPendingWork(): Promise<void> {
  const store = createTestStore(db, () => NOW);
  await saveNoteLocally(store, {
    id: 'note-1',
    deckId: 'deck-1',
    notetype: 'basic',
    versionId: 'basic@1',
    fields: { front: 'Front', back: 'Back' },
    now: NOW
  });
  const card = (await db.card.where('note_id').equals('note-1').first())!;
  await reviewCardLocally(store, {
    cardId: card.id,
    rating: Rating.Good,
    durationMs: 100,
    now: NOW + 1
  });
  await attachMedia(store, {
    blob: new Blob(['x'], { type: 'image/png' }),
    mime: 'image/png',
    now: NOW
  });
}

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
  installStorage();
});

afterEach(async () => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
  await db.delete();
});

describe('client runtime startup device-change recovery (F 6절)', () => {
  it('reopens D12 after runtime recreation without syncing until the user chooses', async () => {
    const busA = createLocalBus({ channelFactory: () => null });
    const firstServer = new FakeSyncServer({ now: () => NOW });
    const firstRuntime = createClientRuntime({
      db,
      transport: firstServer,
      bus: busA,
      now: () => NOW,
      prefetch: false,
      collectQueueMediaShas: async () => []
    });
    await applyLoginDevice(db, 'device-a', firstRuntime.engine);
    await addPendingWork();
    const changed = await applyLoginDevice(db, 'device-b', firstRuntime.engine);
    expect(changed.changed).toBe(true);
    expect(changed.mediaPending).toBe(1);
    const pendingOps = await db.outbox.count();
    firstRuntime.stop();
    busA.close();

    // A reload creates a fresh runtime over the same persisted IndexedDB/localStorage.
    const busB = createLocalBus({ channelFactory: () => null });
    const server = new FakeSyncServer({ now: () => NOW });
    const runtime = createClientRuntime({
      db,
      transport: server,
      bus: busB,
      now: () => NOW,
      prefetch: false,
      collectQueueMediaShas: async () => []
    });
    try {
      const work = await runtime.start();
      expect(work).toMatchObject({
        from: 'device-a',
        to: 'device-b',
        pending: pendingOps,
        mediaPending: 1
      });
      expect(runtime.engine.getStatus().state).toBe('device_changed');
      expect((await runtime.engine.request('manual')).skipped).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(server.mediaUploads).toHaveLength(0);
      expect(server.pushes).toHaveLength(0);
      expect(server.pulls).toHaveLength(0);

      await adoptPendingForNewDevice(db);
      runtime.engine.resume();
      runtime.resumeAfterDeviceChange();
      const result = await runtime.engine.request('startup', { counts: true });
      expect(result.state).toBe('idle');
      expect(server.mediaUploads).toHaveLength(1);
      expect(server.pushes).toHaveLength(1);
      expect(server.pushes[0]?.device_id).toBe('device-b');
      expect(server.pushes[0]?.ack_seq).toBe(0);
      expect(server.pushes[0]?.ops.map((op) => op.device_seq)).toEqual(
        Array.from({ length: pendingOps }, (_, index) => index + 1)
      );
      expect(await db.outbox.count()).toBe(0);
    } finally {
      runtime.stop();
      busB.close();
    }
  });

  it('clears a stale marker and starts normal startup sync', async () => {
    localStorage.setItem('dims-device-change', JSON.stringify({ from: 'a', to: 'b' }));
    const bus = createLocalBus({ channelFactory: () => null });
    const server = new FakeSyncServer({ now: () => NOW });
    const runtime = createClientRuntime({
      db,
      transport: server,
      bus,
      now: () => NOW,
      prefetch: false,
      collectQueueMediaShas: async () => []
    });
    try {
      await expect(runtime.start()).resolves.toBeNull();
      expect(localStorage.getItem('dims-device-change')).toBeNull();
      const result = await runtime.engine.request('startup', { counts: true });
      expect(result.state).toBe('idle');
      expect(server.pulls.length).toBeGreaterThan(0);
    } finally {
      runtime.stop();
      bus.close();
    }
  });
});
