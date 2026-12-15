import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import {
  createTestDb,
  createTestStore,
  FakeSyncServer,
  seedBuiltinData
} from './__fixtures__/testing.js';
import type { DimsDB } from './db/dexie.js';
import type { ClientStore } from './write/context.js';
import { saveNoteLocally } from './write/actions/note.js';
import { reviewCardLocally } from './write/actions/review.js';
import { SyncEngine } from './sync/engine.js';
import {
  adoptPendingForNewDevice,
  applyLoginDevice,
  clearLocalCopy,
  discardPendingForNewDevice,
  pendingDeviceChange,
  pendingDeviceWork
} from './session.js';
import { attachMedia } from './media/attach.js';
import { createLocalBus } from './bus.js';

const NOW = 1_700_000_000_000;

let db: DimsDB;
let store: ClientStore;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
  store = createTestStore(db, () => NOW);
});

afterEach(async () => {
  await db.delete();
});

async function addReviewedNote() {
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
}

describe('device identity (F 6절)', () => {
  it('keeps syncing for the same device and pauses on a changed one', async () => {
    const engine = new SyncEngine({
      db,
      transport: new FakeSyncServer(),
      prefetch: false,
      collectQueueMediaShas: async () => []
    });

    const same = await applyLoginDevice(db, 'device-a', engine);
    expect(same.changed).toBe(false);

    await addReviewedNote();
    await attachMedia(store, {
      blob: new Blob(['x'], { type: 'image/png' }),
      mime: 'image/png',
      now: NOW
    });

    const changed = await applyLoginDevice(db, 'device-b', engine);
    expect(changed.changed).toBe(true);
    expect(changed.pending).toBeGreaterThan(0);
    expect(changed.mediaPending).toBe(1);
    expect(engine.getStatus().state).toBe('device_changed');
    expect((await engine.request('manual')).skipped).toBe(true);
  });

  it('keeps the D12 decision pending across a reload (same new device id)', async () => {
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

    try {
      const engine = new SyncEngine({
        db,
        transport: new FakeSyncServer(),
        prefetch: false,
        collectQueueMediaShas: async () => []
      });
      await applyLoginDevice(db, 'device-a', engine);
      await addReviewedNote();

      const first = await applyLoginDevice(db, 'device-b', engine);
      expect(first.changed).toBe(true);
      expect(pendingDeviceChange()).toEqual({ from: 'device-a', to: 'device-b' });
      expect(await pendingDeviceWork(db)).toMatchObject({
        from: 'device-a',
        to: 'device-b',
        pending: expect.any(Number),
        mediaPending: 0
      });

      // A reload asks the server again with the already-saved device id.
      const afterReload = await applyLoginDevice(db, 'device-b', engine);
      expect(afterReload.changed).toBe(true);
      expect(afterReload.pending).toBeGreaterThan(0);
      expect(engine.getStatus().state).toBe('device_changed');

      await adoptPendingForNewDevice(db);
      expect(pendingDeviceChange()).toBeNull();
      expect(await pendingDeviceWork(db)).toBeNull();
      const resolved = await applyLoginDevice(db, 'device-b', engine);
      expect(resolved.changed).toBe(false);
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it('clears a stale device-change marker when no pending work remains', async () => {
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

    try {
      localStorage.setItem('dims-device-change', JSON.stringify({ from: 'a', to: 'b' }));
      expect(await pendingDeviceWork(db)).toBeNull();
      expect(localStorage.getItem('dims-device-change')).toBeNull();
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it('does not ask D12 on the first login even with pending work', async () => {
    await addReviewedNote();
    const state = await db.sync_state.get('singleton');
    await db.sync_state.put({ ...state!, device_id: '' });

    const result = await applyLoginDevice(db, 'first-device');
    expect(result.changed).toBe(false);
    expect(result.storedDeviceId).toBeNull();
    expect(result.pending).toBeGreaterThan(0);
  });

  it('re-numbers pending ops from 1 for the new device', async () => {
    await addReviewedNote();
    const before = await db.outbox.orderBy('device_seq').toArray();
    const logBefore = await db.review_log.toArray();

    const count = await adoptPendingForNewDevice(db);

    const after = await db.outbox.orderBy('device_seq').toArray();
    expect(count).toBe(before.length);
    expect(after.map((op) => op.device_seq)).toEqual(before.map((_, index) => index + 1));
    const state = await db.sync_state.get('singleton');
    expect(state?.next_device_seq).toBe(before.length + 1);
    expect(state?.ack_seq).toBe(0);
    const reviewOpBefore = before.find((op) => op.kind === 'review')!;
    const reviewOpAfter = after.find((op) => op.kind === 'review')!;
    const mappedReviewSeq = reviewOpAfter.device_seq;
    expect((await db.review_log.toArray()).map((row) => row.device_seq)).toEqual(
      logBefore.map((row) =>
        row.device_seq === reviewOpBefore.device_seq ? mappedReviewSeq : row.device_seq
      )
    );
  });

  it('discards pending work, media, and the synced copy but keeps recovery tables', async () => {
    await addReviewedNote();
    await attachMedia(store, {
      blob: new Blob(['x'], { type: 'image/png' }),
      mime: 'image/png',
      now: NOW
    });
    await db.schema_conflict.put({
      device_seq: 1,
      note_id: 'note-1',
      version_id: 'basic@1',
      payload: {},
      reason: 'version conflict'
    });

    await discardPendingForNewDevice(db);

    expect(await db.outbox.count()).toBe(0);
    expect(await db.media_cache.count()).toBe(0);
    expect(await db.note.count()).toBe(0);
    expect(await db.schema_conflict.count()).toBe(1);
    const state = await db.sync_state.get('singleton');
    expect(state?.last_server_seq).toBe(0);
    expect(state?.server_epoch).toBe('');
  });

  it('wipes everything on explicit logout', async () => {
    await addReviewedNote();
    await clearLocalCopy(db);
    expect(await db.note.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.sync_state.count()).toBe(0);
  });
});

describe('local bus (F 8-20)', () => {
  it('notifies local subscribers and other tabs', async () => {
    const name = `local-db-test-${Date.now()}`;
    const busA = createLocalBus({ channelName: name });
    const busB = createLocalBus({ channelName: name });
    const messages: string[][] = [];
    busB.subscribe((message) => messages.push([...message.tables]));

    busA.emit(['card', 'outbox'], 'local');
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(messages).toContainEqual(['card', 'outbox']);
    busA.close();
    busB.close();
  });

  it('falls back to local-only delivery without BroadcastChannel', () => {
    const bus = createLocalBus({ channelFactory: () => null });
    const messages: string[][] = [];
    bus.subscribe((message) => messages.push([...message.tables]));
    bus.emit(['note']);
    expect(messages).toEqual([['note']]);
  });
});
