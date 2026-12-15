import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import type { TestDatabase } from '../../db/testing.js';
import { card, reviewLog, reviewUndo } from '../../db/schema.js';
import { pushSync } from './push.js';
import { pullSync } from './pull.js';
import type { SyncOp } from '../../../shared/schema/sync.js';
import { SYNC_PROTOCOL } from '../../../shared/limits.js';
import {
  ctxFor,
  deckOp,
  insertDevice,
  nextSeq,
  noteOp,
  resetOp,
  reviewOp,
  setupSync,
  SYNC_NOW,
  undoOp
} from './testing.js';

const REVIEW_ID = '0197a5c0-0000-7000-8000-000000000101';
const UNDO_ID = '0197a5c0-0000-7000-8000-000000000102';
const RESET_ID = '0197a5c0-0000-7000-8000-000000000103';
const OTHER_REVIEW_ID = '0197a5c0-0000-7000-8000-000000000104';
const OTHER_REVIEW_ID_2 = '0197a5c0-0000-7000-8000-000000000105';

let current: TestDatabase | undefined;

afterEach(() => {
  current?.cleanup();
  current = undefined;
});

function setup(): TestDatabase {
  current = setupSync();
  insertDevice(current, { id: 'device-1' });
  insertDevice(current, { id: 'device-2' });
  return current;
}

async function push(db: TestDatabase, deviceId: string, ops: SyncOp[]) {
  return pushSync(ctxFor(db, deviceId), {
    protocol: SYNC_PROTOCOL,
    device_id: deviceId,
    ack_seq: 0,
    ops
  });
}

async function seedCard(db: TestDatabase): Promise<typeof card.$inferSelect> {
  await push(db, 'device-1', [
    deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' }),
    noteOp(nextSeq(), {
      id: 'note-1',
      deckId: 'deck-1',
      fields: { front: 'front', back: 'back' }
    })
  ]);
  return db.db.select().from(card).all()[0]!;
}

describe('review log ids are preserved from device ops (B 1절, F 4절)', () => {
  it('stores the device-created review_log/review_undo ids and exposes device_seq on pull', async () => {
    const db = setup();
    const cardRow = await seedCard(db);

    const review = reviewOp(nextSeq(), cardRow, {
      rating: Rating.Good,
      reviewTime: SYNC_NOW + 60_000
    });
    review.payload = { ...review.payload, id: REVIEW_ID };
    const reviewResponse = await push(db, 'device-1', [review]);
    expect(reviewResponse.results[0]?.status).toBe('applied');

    const storedReview = db.db.select().from(reviewLog).where(eq(reviewLog.id, REVIEW_ID)).get();
    expect(storedReview).toMatchObject({
      id: REVIEW_ID,
      deviceId: 'device-1',
      deviceSeq: review.device_seq
    });

    const undo = undoOp(nextSeq(), cardRow.id, {
      reviewId: REVIEW_ID,
      createdAt: SYNC_NOW + 61_000
    });
    undo.payload = { ...undo.payload, id: UNDO_ID };
    const undoResponse = await push(db, 'device-1', [undo]);
    expect(undoResponse.results[0]?.status).toBe('applied');
    expect(db.db.select().from(reviewUndo).where(eq(reviewUndo.id, UNDO_ID)).get()).toMatchObject({
      id: UNDO_ID,
      reviewId: REVIEW_ID,
      deviceId: 'device-1',
      deviceSeq: undo.device_seq
    });

    const reset = resetOp(nextSeq(), cardRow.id, SYNC_NOW + 62_000);
    reset.payload = { ...reset.payload, id: RESET_ID };
    const resetResponse = await push(db, 'device-1', [reset]);
    expect(resetResponse.results[0]?.status).toBe('applied');
    expect(db.db.select().from(reviewLog).where(eq(reviewLog.id, RESET_ID)).get()).toMatchObject({
      id: RESET_ID,
      kind: 'reset'
    });

    const pulled = pullSync(
      { ...ctxFor(db, 'device-2'), lastBackupAt: null },
      { protocol: SYNC_PROTOCOL, since: 0, counts: false }
    );
    const reviewRows = pulled.rows.review_log as Array<Record<string, unknown>>;
    expect(reviewRows).toHaveLength(2);
    expect(reviewRows.find((row) => row.id === REVIEW_ID)).toMatchObject({
      id: REVIEW_ID,
      device_id: 'device-1',
      device_seq: review.device_seq
    });
    expect(reviewRows.find((row) => row.id === RESET_ID)).toMatchObject({
      id: RESET_ID,
      device_seq: reset.device_seq
    });
    const undoRows = pulled.rows.review_undo as Array<Record<string, unknown>>;
    expect(undoRows).toHaveLength(1);
    expect(undoRows[0]).toMatchObject({
      id: UNDO_ID,
      review_id: REVIEW_ID,
      device_seq: undo.device_seq
    });
  });

  it('keeps same-id resend idempotent and rejects id conflicts while continuing the push', async () => {
    const db = setup();
    const cardRow = await seedCard(db);

    const first = reviewOp(nextSeq(), cardRow, {
      rating: Rating.Good,
      reviewTime: SYNC_NOW + 60_000
    });
    first.payload = { ...first.payload, id: REVIEW_ID };
    expect((await push(db, 'device-1', [first])).results[0]?.status).toBe('applied');

    // Same op retry (same device_seq/id) is a duplicate, not a second row.
    const resent = await push(db, 'device-1', [first]);
    expect(resent.results[0]?.status).toBe('duplicate');
    expect(db.db.select().from(reviewLog).all()).toHaveLength(1);

    // Same device, new device_seq but the same id → rejected, next op applies.
    const sameDeviceConflict = reviewOp(nextSeq(), cardRow, {
      rating: Rating.Easy,
      reviewTime: SYNC_NOW + 120_000
    });
    sameDeviceConflict.payload = { ...sameDeviceConflict.payload, id: REVIEW_ID };
    const nextSameDevice = reviewOp(nextSeq(), cardRow, {
      rating: Rating.Good,
      reviewTime: SYNC_NOW + 130_000
    });
    nextSameDevice.payload = { ...nextSameDevice.payload, id: OTHER_REVIEW_ID };
    const sameDeviceBatch = await push(db, 'device-1', [sameDeviceConflict, nextSameDevice]);
    expect(sameDeviceBatch.results.map((result) => result.status)).toEqual(['rejected', 'applied']);
    expect(sameDeviceBatch.results[0]).toMatchObject({
      status: 'rejected',
      reason: 'review_id_conflict'
    });
    expect(sameDeviceBatch.applied_through).toBe(nextSameDevice.device_seq);
    expect(db.db.select().from(reviewLog).all()).toHaveLength(2);

    // Another device reuses the same id → rejected, later op still applies.
    const updatedCard = db.db.select().from(card).where(eq(card.id, cardRow.id)).get()!;
    const otherDeviceConflict = reviewOp(nextSeq(), updatedCard, {
      rating: Rating.Hard,
      reviewTime: SYNC_NOW + 140_000
    });
    otherDeviceConflict.payload = { ...otherDeviceConflict.payload, id: REVIEW_ID };
    const nextOtherDevice = reviewOp(nextSeq(), updatedCard, {
      rating: Rating.Good,
      reviewTime: SYNC_NOW + 150_000
    });
    nextOtherDevice.payload = { ...nextOtherDevice.payload, id: OTHER_REVIEW_ID_2 };
    const otherDeviceBatch = await push(db, 'device-2', [otherDeviceConflict, nextOtherDevice]);
    expect(otherDeviceBatch.results.map((result) => result.status)).toEqual([
      'rejected',
      'applied'
    ]);
    expect(otherDeviceBatch.results[0]).toMatchObject({
      status: 'rejected',
      reason: 'review_id_conflict'
    });
    expect(otherDeviceBatch.applied_through).toBe(nextOtherDevice.device_seq);
    expect(db.db.select().from(reviewLog).all()).toHaveLength(3);

    // review_undo ids have the same conflict protection.
    const undo = undoOp(nextSeq(), updatedCard.id, {
      reviewId: REVIEW_ID,
      createdAt: SYNC_NOW + 160_000
    });
    undo.payload = { ...undo.payload, id: UNDO_ID };
    expect((await push(db, 'device-1', [undo])).results[0]?.status).toBe('applied');
    const undoConflict = undoOp(nextSeq(), updatedCard.id, {
      reviewId: REVIEW_ID,
      createdAt: SYNC_NOW + 170_000
    });
    undoConflict.payload = { ...undoConflict.payload, id: UNDO_ID };
    const undoConflictBatch = await push(db, 'device-2', [undoConflict]);
    expect(undoConflictBatch.results[0]).toMatchObject({
      status: 'rejected',
      reason: 'review_undo_id_conflict'
    });
    expect(db.db.select().from(reviewUndo).all()).toHaveLength(1);
  });
});
