import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { count } from 'drizzle-orm';
import { createTestDb, createTestStore, seedBuiltinData } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import type { ClientStore } from '../write/context.js';
import { saveNoteLocally } from '../write/actions/note.js';
import { reviewCardLocally } from '../write/actions/review.js';
import { undoLastReviewLocally } from '../write/actions/undo.js';
import { upsertDeckLocally, upsertSettingsLocally } from '../write/actions/entities.js';
import { applyPullPage } from './pull.js';
import { SyncEngine } from './engine.js';
import { createSerialLock } from './lock.js';
import { createLocalBus, type LocalDbMessage } from '../bus.js';
import type { PullPage, SyncTransport } from './protocol.js';
import type { ReviewLogRow } from '../db/tables.js';
import { pushSync } from '../../server/service/sync/push.js';
import { pullSync } from '../../server/service/sync/pull.js';
import { ctxFor, insertDevice } from '../../server/service/sync/testing.js';
import { createTestDatabase, type TestDatabase } from '../../server/db/testing.js';
import { configureSettings } from '../../server/service/study/testing.js';
import { isDomainError } from '../../server/service/errors.js';
import { reviewLog, reviewUndo } from '../../server/db/schema.js';

const NOW = 1_700_000_000_000;

let db: DimsDB;
let store: ClientStore;
let server: TestDatabase | undefined;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
  store = createTestStore(db, () => NOW);
});

afterEach(async () => {
  await db.delete();
  server?.cleanup();
  server = undefined;
});

function page(rows: PullPage['rows']): PullPage {
  let nextSince = 0;
  for (const tableRows of Object.values(rows)) {
    for (const row of tableRows ?? []) {
      nextSince = Math.max(nextSince, Number((row as { server_seq?: unknown }).server_seq ?? 0));
    }
  }
  return {
    epoch: 'epoch-1',
    last_backup_at: null,
    server_time: NOW,
    next_since: nextSince,
    has_more: false,
    rows
  };
}

function serverTransport(database: TestDatabase, deviceId: string): SyncTransport {
  return {
    async push(request) {
      try {
        const body = await pushSync(ctxFor(database, deviceId, NOW), request);
        return { status: 200, body };
      } catch (error) {
        if (isDomainError(error)) {
          return { status: error.status, body: null };
        }
        throw error;
      }
    },
    async pull(params) {
      try {
        const body = pullSync(
          { ...ctxFor(database, deviceId, NOW), lastBackupAt: null },
          {
            protocol: params.protocol,
            since: params.since,
            ...(params.epoch ? { epoch: params.epoch } : {}),
            counts: params.counts,
            ...(params.full_purge_seq === undefined
              ? {}
              : { full_purge_seq: params.full_purge_seq })
          }
        );
        return { status: 200, body };
      } catch (error) {
        if (isDomainError(error)) {
          return { status: error.status, body: null };
        }
        throw error;
      }
    },
    async uploadMedia() {
      return { status: 200, body: null };
    }
  };
}

function engineFor(database: DimsDB, transport: SyncTransport): SyncEngine {
  return new SyncEngine({
    db: database,
    transport,
    lock: createSerialLock(),
    now: () => NOW,
    prefetch: false,
    collectQueueMediaShas: async () => []
  });
}

describe('review_log id merge across devices', () => {
  it('keeps one local review_log row after push+pull and links review_undo on two devices', async () => {
    server = createTestDatabase(NOW);
    configureSettings(server.db, { timezone: 'UTC', dayStartHour: 4 });
    insertDevice(server, { id: 'device-a' });
    insertDevice(server, { id: 'device-b' });

    const transportA = serverTransport(server, 'device-a');
    await upsertSettingsLocally(store, { timezone: 'UTC', day_start_hour: 4 }, NOW);
    await upsertDeckLocally(store, {
      id: 'deck-sync',
      groupName: 'Group',
      name: 'Sync Deck',
      now: NOW
    });
    await saveNoteLocally(store, {
      id: 'note-sync',
      deckId: 'deck-sync',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Front', back: 'Back' },
      now: NOW
    });
    const card = (await db.card.where('note_id').equals('note-sync').first())!;
    const engineA = engineFor(db, transportA);
    expect((await engineA.request('manual')).state).toBe('idle');
    expect(await db.outbox.count()).toBe(0);

    const reviewed = await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 500,
      now: NOW + 1_000
    });
    expect(await db.review_log.count()).toBe(1);
    expect((await engineA.request('manual')).state).toBe('idle');

    const localLogs = await db.review_log.toArray();
    expect(localLogs).toHaveLength(1);
    expect(localLogs[0]).toMatchObject({
      id: reviewed.logId,
      device_id: 'device-a',
      device_seq: reviewed.deviceSeq
    });
    expect(localLogs[0]!.server_seq).toBeGreaterThan(0);
    const serverLogCount = server.db.select({ value: count() }).from(reviewLog).get()?.value;
    expect(serverLogCount).toBe(1);

    await undoLastReviewLocally(store, {
      cardId: card.id,
      now: NOW + 2_000
    });
    expect((await engineA.request('manual')).state).toBe('idle');
    const localUndos = await db.review_undo.toArray();
    expect(localUndos).toHaveLength(1);
    expect(localUndos[0]).toMatchObject({ review_id: reviewed.logId });
    expect(localUndos[0]!.id).toBeTruthy();
    expect(localUndos[0]!.server_seq).toBeGreaterThan(0);
    expect(server.db.select({ value: count() }).from(reviewUndo).get()?.value).toBe(1);
    expect(server.db.select().from(reviewUndo).get()?.id).toBe(localUndos[0]!.id);
    expect(await db.review_log.count()).toBe(1);

    const dbB = await createTestDb();
    try {
      await seedBuiltinData(dbB, NOW);
      const state = await dbB.sync_state.get('singleton');
      if (!state) throw new Error('sync_state missing');
      await dbB.sync_state.put({ ...state, device_id: 'device-b' });
      const busB = createLocalBus({ channelFactory: () => null });
      const messages: LocalDbMessage[] = [];
      const unsubscribe = busB.subscribe((message) => messages.push(message));
      const engineB = new SyncEngine({
        db: dbB,
        transport: serverTransport(server, 'device-b'),
        lock: createSerialLock(),
        bus: busB,
        now: () => NOW,
        prefetch: false,
        collectQueueMediaShas: async () => []
      });
      try {
        expect((await engineB.request('manual')).state).toBe('idle');
        expect(await dbB.review_log.count()).toBe(1);
        expect(await dbB.review_undo.count()).toBe(1);
        expect((await dbB.review_log.toArray())[0]?.id).toBe(reviewed.logId);
        expect((await dbB.review_undo.toArray())[0]?.review_id).toBe(reviewed.logId);
        const syncMessages = messages.filter((message) => message.origin === 'sync');
        expect(syncMessages.length).toBeGreaterThan(0);
        expect(syncMessages.some((message) => message.tables.includes('review_log'))).toBe(true);
        expect(syncMessages.some((message) => message.tables.includes('review_undo'))).toBe(true);
        expect(syncMessages.some((message) => message.tables.includes('card'))).toBe(true);
        for (const message of syncMessages) {
          expect(new Set(message.tables).size).toBe(message.tables.length);
        }
      } finally {
        unsubscribe();
        busB.close();
      }
    } finally {
      await dbB.delete();
    }
  });

  it('fills missing ids on legacy id-less review/undo outbox ops before push', async () => {
    server = createTestDatabase(NOW);
    configureSettings(server.db, { timezone: 'UTC', dayStartHour: 4 });
    insertDevice(server, { id: 'device-a' });
    const transportA = serverTransport(server, 'device-a');
    await upsertSettingsLocally(store, { timezone: 'UTC', day_start_hour: 4 }, NOW);
    await upsertDeckLocally(store, {
      id: 'deck-sync',
      groupName: 'Group',
      name: 'Sync Deck',
      now: NOW
    });
    await saveNoteLocally(store, {
      id: 'note-sync',
      deckId: 'deck-sync',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Front', back: 'Back' },
      now: NOW
    });
    const card = (await db.card.where('note_id').equals('note-sync').first())!;
    const engineA = engineFor(db, transportA);
    expect((await engineA.request('manual')).state).toBe('idle');
    expect(await db.outbox.count()).toBe(0);

    const reviewed = await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 500,
      now: NOW + 1_000
    });
    await undoLastReviewLocally(store, { cardId: card.id, now: NOW + 2_000 });
    const localUndo = (await db.review_undo.toArray())[0]!;
    const legacyOps = (await db.outbox.toArray()).map((op) => {
      if (op.kind !== 'review' && op.kind !== 'undo' && op.kind !== 'reset') return op;
      const { id: _id, ...payload } = op.payload;
      return { ...op, payload };
    });
    await db.transaction('rw', db.outbox, async () => {
      await db.outbox.clear();
      for (const op of legacyOps) await db.outbox.put(op);
    });

    expect((await engineA.request('manual')).state).toBe('idle');
    expect(await db.outbox.count()).toBe(0);
    expect(server.db.select().from(reviewLog).all()).toHaveLength(1);
    expect(server.db.select().from(reviewLog).get()?.id).toBe(reviewed.logId);
    expect(server.db.select().from(reviewUndo).all()).toHaveLength(1);
    expect(server.db.select().from(reviewUndo).get()).toMatchObject({
      id: localUndo.id,
      reviewId: reviewed.logId
    });
    expect(await db.review_log.count()).toBe(1);
    expect(await db.review_undo.count()).toBe(1);
  });

  it('merges an existing legacy local duplicate on pull and remaps undo references', async () => {
    await saveNoteLocally(store, {
      id: 'note-legacy-1',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'One', back: 'Back' },
      now: NOW
    });
    const cardOne = (await db.card.where('note_id').equals('note-legacy-1').first())!;
    const first = await reviewCardLocally(store, {
      cardId: cardOne.id,
      rating: Rating.Good,
      durationMs: 500,
      now: NOW + 1_000
    });
    const localRow = (await db.review_log.get(first.logId))!;
    // Pulled row from the old buggy sync: server id, server_seq > 0, no device_seq.
    await db.review_log.put({
      ...localRow,
      id: 'legacy-server-review-id',
      server_seq: 13,
      server_received_at: NOW + 5_000,
      device_seq: undefined as unknown as number
    });
    expect(await db.review_log.count()).toBe(2);

    // A second local review that has no server row yet must remain untouched.
    await saveNoteLocally(store, {
      id: 'note-legacy-2',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Two', back: 'Back' },
      now: NOW
    });
    const cardTwo = (await db.card.where('note_id').equals('note-legacy-2').first())!;
    const second = await reviewCardLocally(store, {
      cardId: cardTwo.id,
      rating: Rating.Easy,
      durationMs: 300,
      now: NOW + 2_000
    });

    await db.outbox.clear();
    await db.review_undo.put({
      id: 'local-undo-1',
      review_id: localRow.id,
      created_at: NOW + 3_000,
      device_id: 'device-a',
      device_seq: 99,
      server_seq: 0
    });
    await db.outbox.put({
      device_seq: 99,
      kind: 'undo',
      entity: 'card',
      entity_id: localRow.card_id,
      payload: { id: 'local-undo-1', card_id: localRow.card_id, review_id: localRow.id },
      client_time: NOW + 3_000
    });

    await applyPullPage(db, page({}));
    const remaining = await db.review_log.toArray();
    expect(remaining).toHaveLength(2);
    expect(remaining.map((row) => row.id).sort()).toEqual(
      ['legacy-server-review-id', second.logId].sort()
    );
    const mergedRow = await db.review_log.get('legacy-server-review-id');
    expect(mergedRow).toMatchObject({
      id: 'legacy-server-review-id',
      device_seq: first.deviceSeq,
      server_seq: 13
    });
    expect((await db.review_undo.get('local-undo-1'))?.review_id).toBe('legacy-server-review-id');
    expect((await db.outbox.get(99))?.payload.review_id).toBe('legacy-server-review-id');

    // A second pull is idempotent.
    await applyPullPage(db, page({}));
    expect(await db.review_log.count()).toBe(2);
    expect((await db.review_undo.get('local-undo-1'))?.review_id).toBe('legacy-server-review-id');
  });

  it('merges a local temporary review_log with a server row delivered in the same pull page', async () => {
    await saveNoteLocally(store, {
      id: 'note-page-merge',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Page merge', back: 'Back' },
      now: NOW
    });
    const card = (await db.card.where('note_id').equals('note-page-merge').first())!;
    const first = await reviewCardLocally(store, {
      cardId: card.id,
      rating: Rating.Good,
      durationMs: 500,
      now: NOW + 1_000
    });
    const localRow = (await db.review_log.get(first.logId))!;
    expect(localRow.server_seq).toBe(0);
    await db.outbox.clear();
    await db.review_undo.put({
      id: 'local-undo-page',
      review_id: localRow.id,
      created_at: NOW + 3_000,
      device_id: 'device-a',
      device_seq: 99,
      server_seq: 0
    });
    await db.outbox.put({
      device_seq: 99,
      kind: 'undo',
      entity: 'card',
      entity_id: localRow.card_id,
      payload: { id: 'local-undo-page', card_id: localRow.card_id, review_id: localRow.id },
      client_time: NOW + 3_000
    });

    // Both server rows arrive in this page: the legacy review row has no
    // device_seq and a new id, and the server undo points at the old local id.
    const serverReview = {
      ...localRow,
      id: 'server-page-review-id',
      server_seq: 13,
      server_received_at: NOW + 5_000,
      device_seq: undefined as unknown as number
    };
    const serverUndo = {
      id: 'server-page-undo',
      review_id: localRow.id,
      created_at: NOW + 3_000,
      device_id: 'device-a',
      device_seq: undefined as unknown as number,
      server_seq: 14
    };
    await applyPullPage(db, page({ review_log: [serverReview], review_undo: [serverUndo] }));

    expect(await db.review_log.count()).toBe(1);
    expect(await db.review_log.get(localRow.id)).toBeUndefined();
    expect(await db.review_log.get('server-page-review-id')).toMatchObject({
      device_seq: first.deviceSeq,
      server_seq: 13
    });
    expect(await db.review_undo.count()).toBe(1);
    expect(await db.review_undo.get('local-undo-page')).toBeUndefined();
    expect(await db.review_undo.get('server-page-undo')).toMatchObject({
      review_id: 'server-page-review-id',
      device_seq: 99
    });
    expect((await db.outbox.get(99))?.payload.review_id).toBe('server-page-review-id');
  });

  it('merges legacy review_undo duplicates and counts unique undone reviews for the limit', async () => {
    await saveNoteLocally(store, {
      id: 'note-undo-1',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'One', back: 'Back' },
      now: NOW
    });
    const card = (await db.card.where('note_id').equals('note-undo-1').first())!;
    await db.outbox.clear();
    const logs: ReviewLogRow[] = Array.from({ length: 6 }, (_, index) => ({
      id: `review-log-${index + 1}`,
      card_id: card.id,
      kind: 'review',
      rating: 3,
      review_time: NOW + (index + 1) * 1_000,
      state_before: 0,
      due_before: NOW,
      last_review_before: null,
      stability_before: null,
      stability_fast_before: null,
      difficulty_before: null,
      step_before: 0,
      reps_before: index,
      lapses_before: 0,
      duration_ms: 100,
      device_id: 'device-a',
      device_seq: index + 10,
      server_seq: index + 10,
      server_received_at: NOW + (index + 1) * 1_000,
      model_version: 'FSRS-7',
      weights_version: 1,
      buried_card_ids: []
    }));
    await db.review_log.bulkPut(logs);

    // Five local undos, each with a legacy pulled server duplicate of review_undo.
    for (let index = 1; index <= 5; index += 1) {
      const undone = await undoLastReviewLocally(store, {
        cardId: card.id,
        now: NOW + 20_000 + index
      });
      const local = (
        await db.review_undo.where('review_id').equals(undone.reviewId).toArray()
      ).find((row) => row.server_seq === 0);
      if (!local) throw new Error('local undo row missing');
      await db.review_undo.put({
        ...local,
        id: `server-undo-${index}`,
        server_seq: 100 + index
      });
    }
    expect(await db.review_undo.count()).toBe(10);

    // A sixth undo must still be allowed (5 unique review ids, not 10 rows).
    const sixth = await undoLastReviewLocally(store, {
      cardId: card.id,
      now: NOW + 30_000
    });
    expect(sixth.reviewId).toBe('review-log-1');
    expect(await db.review_undo.count()).toBe(11);

    const serverUndoIds = [
      'server-undo-1',
      'server-undo-2',
      'server-undo-3',
      'server-undo-4',
      'server-undo-5'
    ];
    const before = await Promise.all(
      serverUndoIds.map((id) => db.review_undo.get(id).then((row) => row && { ...row }))
    );

    await applyPullPage(db, page({}));
    expect(await db.review_undo.count()).toBe(6);
    expect(
      (await db.review_undo.where('server_seq').equals(0).toArray()).map((row) => row.review_id)
    ).toEqual(['review-log-1']);
    const after = await Promise.all(serverUndoIds.map((id) => db.review_undo.get(id)));
    expect(after).toEqual(before);

    // Idempotent on the next pull.
    await applyPullPage(db, page({}));
    expect(await db.review_undo.count()).toBe(6);
    expect((await db.review_undo.get('server-undo-1'))?.review_id).toBe('review-log-6');
  });
});
