import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import {
  createManualTimers,
  createTestDb,
  createTestStore,
  FakeSyncServer,
  seedBuiltinData
} from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import type { ClientStore } from '../write/context.js';
import { createClientStore } from '../write/context.js';
import { createLocalWrite } from '../write/local-write.js';
import { createLocalBus, type LocalDbMessage } from '../bus.js';
import { saveNoteLocally } from '../write/actions/note.js';
import { reviewCardLocally } from '../write/actions/review.js';
import { attachMedia } from '../media/attach.js';
import { SyncEngine, type PullProgress } from './engine.js';
import { SYNC_PROTOCOL } from './protocol.js';
import { createSerialLock } from './lock.js';
import { createSyncTriggers } from './triggers.js';
import { getSyncState } from './state.js';
import { discardPendingForNewDevice } from '../session.js';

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

function engine(server: FakeSyncServer, lock = createSerialLock()) {
  return new SyncEngine({
    db,
    transport: server,
    lock,
    now: () => NOW,
    prefetch: false,
    collectQueueMediaShas: async () => []
  });
}

async function addNote(id = 'note-1') {
  const note = await saveNoteLocally(store, {
    id,
    deckId: 'deck-1',
    notetype: 'basic',
    versionId: 'basic@1',
    fields: { front: `Front ${id}`, back: 'Back' },
    now: NOW
  });
  const card = (await db.card.where('note_id').equals(id).first())!;
  return { note, card };
}

describe('SyncEngine', () => {
  it('runs media upload → push → pull and clears delivered ops', async () => {
    const server = new FakeSyncServer({ now: () => NOW });
    await attachMedia(store, {
      blob: new Blob(['hello'], { type: 'image/png' }),
      mime: 'image/png',
      now: NOW
    });
    const { card } = await addNote();
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 5
    });

    const sync = engine(server);
    const result = await sync.request('manual');

    expect(result.state).toBe('idle');
    expect(server.order.slice(0, 3)).toEqual(['media', 'push', 'pull']);
    expect(server.mediaUploads).toHaveLength(1);
    expect(await db.outbox.count()).toBe(0);
    expect((await db.media_cache.toArray())[0].uploaded).toBe(1);
  });

  it('keeps the outbox on 401, 403 and 426', async () => {
    const { card } = await addNote();
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 5
    });
    const before = await db.outbox.count();

    for (const [status, state] of [
      [401, 'auth_required'],
      [403, 'device_revoked'],
      [426, 'upgrade_required']
    ] as const) {
      const server = new FakeSyncServer({ pushStatus: status });
      const result = await engine(server).request('manual');
      expect(result.state).toBe(state);
      expect(await db.outbox.count()).toBe(before);
      expect(server.pushes[0]?.protocol).toBe(SYNC_PROTOCOL);
    }
  });

  it('recovers from 410: push pending, clear synced tables, pull from zero', async () => {
    const { note, card } = await addNote();
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 5
    });
    const version = (await db.note_type_version.get('basic@1'))!;
    const serverNote = { ...note, server_seq: 90 };
    const serverVersion = { ...version, server_seq: 89 };

    const server = new FakeSyncServer({
      now: () => NOW,
      pullStatuses: [410]
    });
    server.pages = [
      {
        epoch: 'epoch-2',
        last_backup_at: NOW,
        server_time: NOW,
        next_since: 90,
        has_more: false,
        rows: { note_type_version: [serverVersion], note: [serverNote] }
      }
    ];

    const sync = engine(server);
    const result = await sync.request('manual');

    expect(result.state).toBe('idle');
    expect((await db.note.get('note-1'))?.server_seq).toBe(90);
    expect((await getSyncState(db)).last_server_seq).toBe(90);
    expect(await db.outbox.count()).toBe(0);
  });

  it('completes a multi-page full pull from zero after a purge (F 8.25)', async () => {
    const deckRow = (await db.deck.get('deck-1'))!;
    const server = new FakeSyncServer({ now: () => NOW });
    const page1 = {
      epoch: 'epoch-1',
      last_backup_at: null,
      server_time: NOW,
      next_since: 2_000,
      has_more: true,
      purged_through_seq: 5_000,
      rows: {}
    };
    const page2 = {
      epoch: 'epoch-1',
      last_backup_at: null,
      server_time: NOW,
      next_since: 5_000,
      has_more: false,
      purged_through_seq: 5_000,
      rows: {
        deck: [{ ...deckRow, name: 'Server Deck', updated_at: NOW, server_seq: 4_500 }]
      }
    };
    server.pull = async (params) => {
      server.order.push('pull');
      server.pulls.push(params);
      if (params.since !== 0 && params.since < 5_000 && params.full_purge_seq !== 5_000) {
        return { status: 410, body: null };
      }
      if (params.since === 0) return { status: 200, body: page1 };
      if (params.since === 2_000) return { status: 200, body: page2 };
      return { status: 200, body: { ...page2, next_since: params.since, rows: {} } };
    };

    const sync = engine(server);
    const result = await sync.request('manual');

    expect(result.state).toBe('idle');
    expect(server.pulls).toHaveLength(2);
    expect(server.pulls[0]?.full_purge_seq).toBeUndefined();
    expect(server.pulls[1]).toMatchObject({ since: 2_000, full_purge_seq: 5_000 });
    expect((await db.deck.get('deck-1'))?.name).toBe('Server Deck');
    expect((await getSyncState(db)).last_server_seq).toBe(5_000);

    // The following incremental sync does not send the full-pull marker and
    // starts at the purge watermark returned as next_since.
    const incremental = await sync.request('manual');
    expect(incremental.state).toBe('idle');
    expect(server.pulls).toHaveLength(3);
    expect(server.pulls[2]?.since).toBe(5_000);
    expect(server.pulls[2]?.full_purge_seq).toBeUndefined();
  });

  it('stops after one 410 recovery instead of looping (F 6절)', async () => {
    await addNote('note-1');
    const server = new FakeSyncServer({
      now: () => NOW,
      pullStatuses: [410, 410, 200]
    });
    const result = await engine(server).request('manual');

    expect(result.state).toBe('error');
    expect(server.pulls).toHaveLength(2);
  });

  it('continues reset local copy full pull past purged watermark (F 8.25)', async () => {
    await addNote('note-local');
    const server = new FakeSyncServer({ now: () => NOW });
    const page1 = {
      epoch: 'epoch-1',
      last_backup_at: null,
      server_time: NOW,
      next_since: 2_000,
      has_more: true,
      purged_through_seq: 5_000,
      rows: {}
    };
    const page2 = {
      epoch: 'epoch-1',
      last_backup_at: null,
      server_time: NOW,
      next_since: 5_000,
      has_more: false,
      purged_through_seq: 5_000,
      rows: {}
    };
    server.pull = async (params) => {
      server.order.push('pull');
      server.pulls.push(params);
      if (params.since !== 0 && params.since < 5_000 && params.full_purge_seq !== 5_000) {
        return { status: 410, body: null };
      }
      if (params.since === 0) return { status: 200, body: page1 };
      if (params.since === 2_000) return { status: 200, body: page2 };
      return { status: 200, body: { ...page2, next_since: params.since } };
    };

    const result = await engine(server).resetLocalCopy();

    expect(result.state).toBe('idle');
    expect(server.pulls).toHaveLength(2);
    expect(server.pulls[1]).toMatchObject({ since: 2_000, full_purge_seq: 5_000 });
    expect(await db.note.get('note-local')).toBeUndefined();
    expect((await getSyncState(db)).last_server_seq).toBe(5_000);
  });

  it('retries reset local copy once on mid-pull 410 and stops on a second 410', async () => {
    await addNote('note-local');
    const server = new FakeSyncServer({ now: () => NOW });
    const page1 = (purged: number) => ({
      epoch: 'epoch-1',
      last_backup_at: null,
      server_time: NOW,
      next_since: 2_000,
      has_more: true,
      purged_through_seq: purged,
      rows: {}
    });
    const page2 = {
      epoch: 'epoch-1',
      last_backup_at: null,
      server_time: NOW,
      next_since: 6_000,
      has_more: false,
      purged_through_seq: 6_000,
      rows: {}
    };
    let currentWatermark = 5_000;
    let advanceOnNextPage = true;
    server.pull = async (params) => {
      server.order.push('pull');
      server.pulls.push(params);
      if (params.since === 0) {
        const body = page1(currentWatermark);
        if (advanceOnNextPage && server.pulls.length === 1) currentWatermark = 6_000;
        return { status: 200, body };
      }
      if (params.full_purge_seq !== currentWatermark) {
        return { status: 410, body: null };
      }
      return { status: 200, body: page2 };
    };

    const result = await engine(server).resetLocalCopy();
    expect(result.state).toBe('idle');
    expect(server.pulls).toHaveLength(4);
    expect(server.pulls[1]?.full_purge_seq).toBe(5_000);
    expect(server.pulls[3]?.full_purge_seq).toBe(6_000);
    expect(await db.note.get('note-local')).toBeUndefined();
    expect((await getSyncState(db)).last_server_seq).toBe(6_000);

    // A second 410 during the retry stops without a third attempt.
    advanceOnNextPage = false;
    const failing = new FakeSyncServer({ now: () => NOW });
    failing.pull = async (params) => {
      failing.order.push('pull');
      failing.pulls.push(params);
      if (params.since === 0) {
        return { status: 200, body: page1(currentWatermark) };
      }
      return { status: 410, body: null };
    };
    const failed = await engine(failing).resetLocalCopy();
    expect(failed.state).toBe('error');
    expect(failing.pulls).toHaveLength(4);
  });

  it('detects a counts mismatch only when the outbox is empty', async () => {
    await addNote('note-1');
    await db.note.delete('note-1');

    const server = new FakeSyncServer({
      counts: { deck: 1, note: 1, card: 1, note_tag: 0 }
    });
    const sync = engine(server);
    await sync.request('startup', { counts: true });

    expect(sync.getStatus().countMismatch).not.toBeNull();
  });

  it('keeps counts on every pull page and compares the last one (F 4절)', async () => {
    await addNote('note-1');
    await db.note.delete('note-1');

    const server = new FakeSyncServer({ now: () => NOW });
    server.pages = [
      {
        epoch: 'epoch-1',
        last_backup_at: null,
        server_time: NOW,
        next_since: 1,
        has_more: true,
        rows: {}
      },
      {
        epoch: 'epoch-1',
        last_backup_at: null,
        server_time: NOW,
        next_since: 2,
        has_more: false,
        rows: {},
        counts: { deck: 1, note: 1, card: 1, note_tag: 0 }
      }
    ];
    const sync = engine(server);
    const result = await sync.request('startup', { counts: true });

    expect(result.state).toBe('idle');
    expect(server.pulls.length).toBe(2);
    expect(server.pulls.every((pull) => pull.counts)).toBe(true);
    expect(sync.getStatus().countMismatch).not.toBeNull();
  });

  it('reports note and media rows received during the pull and clears them when done (P01)', async () => {
    const { note } = await addNote('note-1');
    const server = new FakeSyncServer({ now: () => NOW });
    server.pages = [
      {
        epoch: 'epoch-1',
        last_backup_at: null,
        server_time: NOW,
        next_since: 1,
        has_more: true,
        rows: { note: [{ ...note, server_seq: 1 }] }
      },
      {
        epoch: 'epoch-1',
        last_backup_at: null,
        server_time: NOW,
        next_since: 2,
        has_more: false,
        rows: {
          media: [
            {
              sha256: 'media-1',
              original_filename: 'one.png',
              mime: 'image/png',
              size: 10,
              created_at: NOW,
              updated_at: NOW,
              deleted_at: null,
              device_id: null,
              server_seq: 2
            }
          ]
        }
      }
    ];
    const sync = engine(server);
    const observed: PullProgress[] = [];
    sync.subscribe((status) => {
      if (status.pullProgress) observed.push({ ...status.pullProgress });
    });

    const result = await sync.request('startup', { counts: true });

    expect(result.state).toBe('idle');
    expect(observed).toEqual([
      { notes: 0, media: 0 },
      { notes: 1, media: 0 },
      { notes: 1, media: 1 }
    ]);
    expect(sync.getStatus().pullProgress).toBeNull();
  });

  it('records clock skew and warns after five minutes', async () => {
    const { card } = await addNote();
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 5
    });
    const server = new FakeSyncServer({ now: () => NOW + 10 * 60 * 1000 });
    const sync = engine(server);
    await sync.request('manual');

    expect(sync.getStatus().clockSkewMs).toBe(10 * 60 * 1000);
    expect(sync.getStatus().clockSkewWarning).toBe(true);
    expect((await getSyncState(db)).clock_offset_ms).toBe(10 * 60 * 1000);
  });

  it('clears the counts warning after the device copy is rebuilt', async () => {
    await addNote('note-1');
    await db.note.delete('note-1');
    const server = new FakeSyncServer({
      counts: { deck: 1, note: 1, card: 1, note_tag: 0 }
    });
    const sync = engine(server);
    await sync.request('startup', { counts: true });
    expect(sync.getStatus().countMismatch).not.toBeNull();

    await discardPendingForNewDevice(db);
    server.setPullStatus(200);
    const zero = new FakeSyncServer({ counts: { deck: 0, note: 0, card: 0, note_tag: 0 } });
    const rebuilt = engine(zero);
    await rebuilt.request('startup', { counts: true });
    expect(rebuilt.getStatus().countMismatch).toBeNull();
  });

  it('sends 50 offline reviews in one sync run', async () => {
    const cards: string[] = [];
    for (let index = 0; index < 50; index += 1) {
      const { card } = await addNote(`note-${index}`);
      cards.push(card.id);
    }
    for (const [index, cardId] of cards.entries()) {
      await reviewCardLocally(store, {
        cardId,
        rating: Rating.Good,
        durationMs: 100,
        now: NOW + index + 1
      });
    }

    const server = new FakeSyncServer({ now: () => NOW });
    const sync = engine(server);
    await sync.request('manual');

    const reviewOps = server.pushes
      .flatMap((push) => push.ops)
      .filter((op) => op.kind === 'review');
    expect(reviewOps).toHaveLength(50);
    expect(await db.outbox.count()).toBe(0);
  });

  it('retries the same device_seq after a lost push response', async () => {
    const { card } = await addNote();
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 5
    });

    const server = new FakeSyncServer({ now: () => NOW, dropNextPushResponse: true });
    const sync = engine(server);
    const first = await sync.request('manual');
    expect(first.state).toBe('offline');
    expect(await db.outbox.count()).toBeGreaterThan(0);

    const firstSeqs = server.pushes[0].ops.map((op) => op.device_seq);
    const second = await sync.request('manual');
    expect(second.state).toBe('idle');
    expect(server.pushes[1].ops.map((op) => op.device_seq)).toEqual(firstSeqs);
    expect(await db.outbox.count()).toBe(0);
  });

  it('serializes two engines sharing the sync lock', async () => {
    const { card } = await addNote();
    await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 100,
      now: NOW + 5
    });

    const server = new FakeSyncServer({ now: () => NOW });
    const lock = createSerialLock();
    const first = engine(server, lock);
    const second = engine(server, lock);
    await Promise.all([first.request('manual'), second.request('manual')]);

    const reviewOps = server.pushes
      .flatMap((push) => push.ops)
      .filter((op) => op.kind === 'review');
    expect(reviewOps).toHaveLength(1);
  });

  it('emits deduplicated pull-changed tables to the bus and skips no-op pages', async () => {
    const bus = createLocalBus({ channelFactory: () => null });
    const messages: LocalDbMessage[] = [];
    const unsubscribe = bus.subscribe((message) => messages.push(message));
    try {
      await addNote();
      const cardRow = (await db.card.where('note_id').equals('note-1').first())!;
      const state = await db.sync_state.get('singleton');
      if (!state) throw new Error('sync_state missing');
      await db.sync_state.put({ ...state, server_epoch: 'epoch-1' });

      const server = new FakeSyncServer({ now: () => NOW });
      server.pages = [
        {
          epoch: 'epoch-1',
          last_backup_at: null,
          server_time: NOW,
          next_since: 50,
          has_more: false,
          rows: {
            card: [{ ...cardRow, server_seq: 50, updated_at: NOW - 1_000 }]
          }
        }
      ];
      const sync = new SyncEngine({
        db,
        transport: server,
        lock: createSerialLock(),
        bus,
        now: () => NOW,
        prefetch: false,
        collectQueueMediaShas: async () => []
      });
      expect((await sync.request('manual')).state).toBe('idle');
      const syncMessages = messages.filter((message) => message.origin === 'sync');
      expect(syncMessages).toHaveLength(1);
      expect(syncMessages[0]!.tables).toContain('card');
      expect(new Set(syncMessages[0]!.tables).size).toBe(syncMessages[0]!.tables.length);
      expect(syncMessages[0]!.tables).not.toContain('deck');

      // Same cursor/epoch/backup and no rows → applyPullPage writes nothing.
      const noop = new FakeSyncServer({ now: () => NOW });
      noop.pages = [
        {
          epoch: 'epoch-1',
          last_backup_at: null,
          server_time: NOW,
          next_since: 50,
          has_more: false,
          rows: {}
        }
      ];
      const noopSync = new SyncEngine({
        db,
        transport: noop,
        lock: createSerialLock(),
        bus,
        now: () => NOW,
        prefetch: false,
        collectQueueMediaShas: async () => []
      });
      expect((await noopSync.request('manual')).state).toBe('idle');
      expect(messages.filter((message) => message.origin === 'sync')).toHaveLength(1);
    } finally {
      unsubscribe();
      bus.close();
    }
  });

  it('does not schedule another push after a user-write sync emits sync tables', async () => {
    const bus = createLocalBus({ channelFactory: () => null });
    const timers = createManualTimers();
    const server = new FakeSyncServer({ now: () => NOW });
    const messages: LocalDbMessage[] = [];
    const unsubscribe = bus.subscribe((message) => messages.push(message));
    try {
      const sync = new SyncEngine({
        db,
        transport: server,
        lock: createSerialLock(),
        bus,
        now: () => NOW,
        prefetch: false,
        collectQueueMediaShas: async () => []
      });
      const triggers = createSyncTriggers(sync, { timers, isOnline: () => true });
      const write = createLocalWrite(db, {
        bus,
        now: () => NOW,
        scheduleSync: () => triggers.notifyWrite()
      });
      const localStore = createClientStore(db, write, () => NOW);

      await saveNoteLocally(localStore, {
        id: 'note-auto',
        deckId: 'deck-1',
        notetype: 'basic',
        versionId: 'basic@1',
        fields: { front: 'Front', back: 'Back' },
        now: NOW
      });
      expect(timers.pending()).toBe(1);
      timers.advance(1_000);

      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (
          server.pushes.length > 0 &&
          server.pulls.length > 0 &&
          (await db.outbox.count()) === 0
        ) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(server.pushes).toHaveLength(1);
      expect(await db.outbox.count()).toBe(0);
      expect(
        messages.some(
          (message) =>
            message.origin === 'local' &&
            message.tables.includes('note') &&
            message.tables.includes('card')
        )
      ).toBe(true);
      expect(
        messages.some((message) => message.origin === 'sync' && message.tables.includes('outbox'))
      ).toBe(true);

      // Bus sync messages must not trigger another debounced write/push.
      timers.advance(60_000);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(server.pushes).toHaveLength(1);
      expect(timers.pending()).toBe(0);
    } finally {
      unsubscribe();
      bus.close();
    }
  });

  it('keeps local data, concurrent writes and outbox when reset pull fails; triggers are skipped (F1)', async () => {
    await addNote('note-initial');
    const server = new FakeSyncServer({ now: () => NOW });
    let pullCalls = 0;
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const pullStarted = new Promise<void>((resolve) => (started = resolve));
    server.pull = async () => {
      pullCalls += 1;
      started();
      await gate;
      return { status: 503, body: null };
    };
    const sync = engine(server);
    const resetPromise = sync.resetLocalCopy();
    await pullStarted;

    const trigger = await sync.request('write');
    expect(trigger.skipped).toBe(true);

    await saveNoteLocally(store, {
      id: 'note-concurrent',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Concurrent', back: 'Back' },
      now: NOW + 1
    });
    const outboxBefore = await db.outbox.orderBy('device_seq').toArray();
    const nextSeqBefore = (await db.sync_state.get('singleton'))!.next_device_seq;

    release();
    const result = await resetPromise;
    expect(result.state).not.toBe('idle');
    expect(result.errors.join(' ')).toContain('503');
    expect(await db.note.get('note-initial')).toBeDefined();
    expect(await db.note.get('note-concurrent')).toBeDefined();
    expect(await db.outbox.orderBy('device_seq').toArray()).toEqual(outboxBefore);
    expect((await db.sync_state.get('singleton'))?.next_device_seq).toBe(nextSeqBefore);
    expect(pullCalls).toBe(1);
    expect(sync.getStatus().pending).toBe(outboxBefore.length);
  });

  it('waits for an in-flight sync before running reset under the sync lock (F1)', async () => {
    const server = new FakeSyncServer({ now: () => NOW });
    let pulls = 0;
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const firstStarted = new Promise<void>((resolve) => (started = resolve));
    server.pull = async () => {
      pulls += 1;
      if (pulls === 1) {
        started();
        await gate;
      }
      return {
        status: 200,
        body: {
          epoch: 'epoch-1',
          last_backup_at: null,
          server_time: NOW,
          next_since: 0,
          has_more: false,
          rows: {}
        }
      };
    };
    const sync = engine(server);
    const firstSync = sync.request('manual');
    await firstStarted;

    const resetPromise = sync.resetLocalCopy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pulls).toBe(1);
    release();

    const [firstResult, resetResult] = await Promise.all([firstSync, resetPromise]);
    expect(firstResult.state).toBe('idle');
    expect(resetResult.state).toBe('idle');
    expect(pulls).toBe(2);
  });

  it('restores the snapshot and emits bus/pending/paused status when reset apply fails (F2)', async () => {
    await addNote('note-initial');
    await attachMedia(store, {
      blob: new Blob(['pending-media'], { type: 'image/png' }),
      mime: 'image/png',
      now: NOW
    });
    const bus = createLocalBus({ channelFactory: () => null });
    const messages: LocalDbMessage[] = [];
    const unsubscribe = bus.subscribe((message) => messages.push(message));
    try {
      const server = new FakeSyncServer({ now: () => NOW });
      let release!: () => void;
      let started!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const pullStarted = new Promise<void>((resolve) => (started = resolve));
      server.pull = async () => {
        started();
        await gate;
        return {
          status: 200,
          body: {
            epoch: 'epoch-1',
            last_backup_at: null,
            server_time: NOW,
            next_since: 0,
            has_more: false,
            rows: {},
            counts: { deck: 1, note: 1, card: 1, note_tag: 0 }
          }
        };
      };
      const sync = new SyncEngine({
        db,
        transport: server,
        lock: createSerialLock(),
        bus,
        now: () => NOW,
        prefetch: false,
        collectQueueMediaShas: async () => [],
        applyPage: async () => {
          throw new Error('disk failure');
        }
      });
      sync.pauseForDeviceChange();
      const resetPromise = sync.resetLocalCopy();
      await pullStarted;

      await saveNoteLocally(store, {
        id: 'note-concurrent',
        deckId: 'deck-1',
        notetype: 'basic',
        versionId: 'basic@1',
        fields: { front: 'Concurrent', back: 'Back' },
        now: NOW + 1
      });
      const outboxBefore = await db.outbox.orderBy('device_seq').toArray();
      const nextSeqBefore = (await db.sync_state.get('singleton'))!.next_device_seq;
      messages.length = 0;
      release();

      const result = await resetPromise;
      expect(result.state).toBe('device_changed');
      expect(result.errors.join(' ')).toContain('disk failure');
      const status = sync.getStatus();
      expect(status.state).toBe('device_changed');
      expect(status.pending).toBe(outboxBefore.length);
      expect(status.mediaPending).toBe(1);
      expect((await db.sync_state.get('singleton'))?.next_device_seq).toBe(nextSeqBefore);
      expect(await db.outbox.orderBy('device_seq').toArray()).toEqual(outboxBefore);
      expect(await db.note.get('note-initial')).toBeDefined();
      expect(await db.note.get('note-concurrent')).toBeDefined();
      expect(await db.media_cache.where('uploaded').equals(0).count()).toBe(1);
      expect(
        messages.some(
          (message) =>
            message.origin === 'sync' &&
            message.tables.includes('outbox') &&
            message.tables.includes('settings') &&
            message.tables.includes('deck') &&
            message.tables.includes('card')
        )
      ).toBe(true);
    } finally {
      unsubscribe();
      bus.close();
    }
  });

  it('defers queue media prefetch after sync and retries failed files next sync', async () => {
    const shas = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)];
    const tasks: Array<() => Promise<void>> = [];
    const fetched: string[] = [];
    let failSecond = true;
    const server = new FakeSyncServer({ now: () => NOW });
    server.fetchMedia = async (sha) => {
      fetched.push(sha);
      if (sha === shas[1] && failSecond) {
        failSecond = false;
        return null;
      }
      return { blob: new Blob(['media']), mime: 'image/png' };
    };
    const bus = createLocalBus({ channelFactory: () => null });
    const messages: LocalDbMessage[] = [];
    const unsubscribe = bus.subscribe((message) => messages.push(message));
    try {
      const sync = new SyncEngine({
        db,
        transport: server,
        lock: createSerialLock(),
        bus,
        now: () => NOW,
        collectQueueMediaShas: async () => shas,
        schedulePrefetch: (task) => {
          tasks.push(task);
          return () => undefined;
        },
        yieldToMain: async () => undefined
      });

      const first = await sync.request('manual');
      expect(first.state).toBe('idle');
      expect(tasks).toHaveLength(1);
      expect(fetched).toEqual([]);
      expect(messages.some((message) => message.tables.includes('media_cache'))).toBe(false);

      await tasks[0]!();
      expect(fetched).toEqual(shas);
      expect(await db.media_cache.get(shas[0])).toBeDefined();
      expect(await db.media_cache.get(shas[1])).toBeUndefined();
      expect(await db.media_cache.get(shas[2])).toBeDefined();
      expect(
        messages.some(
          (message) => message.origin === 'sync' && message.tables.includes('media_cache')
        )
      ).toBe(true);

      messages.length = 0;
      const second = await sync.request('manual');
      expect(second.state).toBe('idle');
      expect(tasks).toHaveLength(2);
      expect(fetched).toEqual(shas);
      await tasks[1]!();
      expect(fetched).toEqual([...shas, shas[1]]);
      expect(await db.media_cache.count()).toBe(3);
    } finally {
      unsubscribe();
      bus.close();
    }
  });

  it('cancels an in-flight prefetch on a new sync and fetches the rest on retry', async () => {
    const shas = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)];
    const tasks: Array<() => Promise<void>> = [];
    const fetched: string[] = [];
    let releaseFirst!: () => void;
    let signalFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const firstStarted = new Promise<void>((resolve) => {
      signalFirst = resolve;
    });
    const server = new FakeSyncServer({ now: () => NOW });
    let blocked = false;
    server.fetchMedia = async (sha) => {
      fetched.push(sha);
      if (sha === shas[0] && !blocked) {
        blocked = true;
        signalFirst();
        await firstGate;
      }
      return { blob: new Blob(['media']), mime: 'image/png' };
    };
    const sync = new SyncEngine({
      db,
      transport: server,
      lock: createSerialLock(),
      now: () => NOW,
      collectQueueMediaShas: async () => shas,
      schedulePrefetch: (task) => {
        tasks.push(task);
        return () => undefined;
      },
      yieldToMain: async () => undefined
    });

    expect((await sync.request('manual')).state).toBe('idle');
    expect(tasks).toHaveLength(1);
    const firstTask = tasks[0]!();
    await firstStarted;

    expect((await sync.request('manual')).state).toBe('idle');
    expect(tasks).toHaveLength(2);
    await tasks[1]!();
    releaseFirst();
    await firstTask;

    expect(await db.media_cache.count()).toBe(3);
    for (const sha of shas) {
      expect(await db.media_cache.get(sha)).toBeDefined();
    }
    expect(fetched.filter((sha) => sha === shas[0])).toHaveLength(2);
    expect(fetched.filter((sha) => sha === shas[1])).toHaveLength(1);
    expect(fetched.filter((sha) => sha === shas[2])).toHaveLength(1);
  });
});
