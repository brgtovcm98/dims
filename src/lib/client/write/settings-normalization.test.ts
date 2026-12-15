import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestDb,
  createTestStore,
  FakeSyncServer,
  seedBuiltinData
} from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import { defaultSettingsRow } from '../db/mappers.js';
import { upsertSettingsLocally } from './actions/entities.js';
import { SyncEngine } from '../sync/engine.js';
import { createSerialLock } from '../sync/lock.js';
import { settingsPayloadSchema } from '../../shared/schema/sync.js';

const NOW = 1_700_000_000_000;

let db: DimsDB;
let store: ReturnType<typeof createTestStore>;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
  store = createTestStore(db, () => NOW + 1);
});

afterEach(async () => {
  await db.delete();
});

describe('legacy settings normalization before writes (C 2절)', () => {
  it('normalizes a legacy row for a theme write, passes the wire schema and pushes successfully', async () => {
    await db.settings.put({
      ...defaultSettingsRow(NOW),
      new_per_day: -5,
      reviews_per_day: -1,
      maximum_interval: 0,
      leech_threshold: 0,
      learning_steps: '',
      relearning_steps: '   '
    });

    const saved = await upsertSettingsLocally(store, { theme: 'dark' });
    expect(saved).toMatchObject({
      theme: 'dark',
      new_per_day: 0,
      reviews_per_day: 0,
      maximum_interval: 1,
      leech_threshold: 1,
      learning_steps: '1m 10m',
      relearning_steps: '10m'
    });
    expect(await db.settings.get('singleton')).toMatchObject({
      theme: 'dark',
      new_per_day: 0,
      maximum_interval: 1,
      learning_steps: '1m 10m'
    });

    const ops = await db.outbox.toArray();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: 'upsert', entity: 'settings' });
    expect(settingsPayloadSchema.safeParse(ops[0]!.payload).success).toBe(true);
    expect(ops[0]!.payload).toMatchObject({
      theme: 'dark',
      new_per_day: 0,
      reviews_per_day: 0,
      maximum_interval: 1,
      leech_threshold: 1,
      learning_steps: '1m 10m',
      relearning_steps: '10m',
      enable_fuzz: true,
      bury_siblings: true
    });

    const server = new FakeSyncServer({ now: () => NOW + 2 });
    const sync = new SyncEngine({
      db,
      transport: server,
      lock: createSerialLock(),
      now: () => NOW + 2,
      prefetch: false,
      collectQueueMediaShas: async () => []
    });
    const result = await sync.request('manual');
    expect(result.state).toBe('idle');
    expect(await db.outbox.count()).toBe(0);
    expect(server.pushes).toHaveLength(1);
    expect(settingsPayloadSchema.safeParse(server.pushes[0]!.ops[0]!.payload).success).toBe(true);
  });

  it('clamps unsafe-integer legacy values before a theme write so the push payload is accepted', async () => {
    await db.settings.put({
      ...defaultSettingsRow(NOW),
      new_per_day: 9007199254740992,
      reviews_per_day: 1e20,
      maximum_interval: 1e20,
      leech_threshold: 9007199254740992
    });

    const saved = await upsertSettingsLocally(store, { theme: 'light' });
    expect(saved).toMatchObject({
      theme: 'light',
      new_per_day: Number.MAX_SAFE_INTEGER,
      reviews_per_day: Number.MAX_SAFE_INTEGER,
      maximum_interval: Number.MAX_SAFE_INTEGER,
      leech_threshold: Number.MAX_SAFE_INTEGER
    });
    const ops = await db.outbox.toArray();
    expect(settingsPayloadSchema.safeParse(ops[0]!.payload).success).toBe(true);
    expect(ops[0]!.payload).toMatchObject({
      theme: 'light',
      new_per_day: Number.MAX_SAFE_INTEGER,
      maximum_interval: Number.MAX_SAFE_INTEGER
    });
  });
});
