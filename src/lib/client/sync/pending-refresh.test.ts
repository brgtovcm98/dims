import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, FakeSyncServer, seedBuiltinData } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import { createClientStore } from '../write/context.js';
import { createLocalWrite } from '../write/local-write.js';
import { upsertDeckLocally } from '../write/actions/entities.js';
import { saveNoteLocally } from '../write/actions/note.js';
import { SyncEngine } from './engine.js';
import { createSyncTriggers } from './triggers.js';

const NOW = 1_700_000_000_000;

let db: DimsDB;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
});

afterEach(async () => {
  await db.delete();
});

async function waitFor(predicate: () => boolean, attempts = 80): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('condition not reached');
}

describe('pending count after local writes (C1)', () => {
  it('updates pending immediately for offline deck and note writes without starting sync', async () => {
    const server = new FakeSyncServer({ now: () => NOW });
    const engine = new SyncEngine({
      db,
      transport: server,
      now: () => NOW,
      prefetch: false,
      collectQueueMediaShas: async () => []
    });
    const triggers = createSyncTriggers(engine, { isOnline: () => false });
    const write = createLocalWrite(db, {
      scheduleSync: () => triggers.notifyWrite(),
      now: () => NOW
    });
    const store = createClientStore(db, write, () => NOW);
    const observedPending: number[] = [];
    engine.subscribe((status) => observedPending.push(status.pending));

    expect(engine.getStatus().pending).toBe(0);
    await upsertDeckLocally(store, {
      id: 'deck-offline',
      groupName: null,
      name: 'Offline deck',
      now: NOW
    });
    await waitFor(() => engine.getStatus().pending === 1);
    expect(engine.getStatus().pending).toBe(1);

    await saveNoteLocally(store, {
      id: 'note-offline',
      deckId: 'deck-offline',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Offline front', back: 'Offline back' },
      now: NOW
    });
    await waitFor(() => engine.getStatus().pending === 2);
    expect(engine.getStatus().pending).toBe(2);
    expect(observedPending).toContain(1);
    expect(observedPending).toContain(2);
    expect(await db.outbox.count()).toBe(2);
    expect(server.pushes).toHaveLength(0);
    expect(server.pulls).toHaveLength(0);
  });
});
