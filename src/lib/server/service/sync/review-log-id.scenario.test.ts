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

describe('review log ids are preserved from device ops (B 1절, F 4절)', () => {
  it('stores the device-created review_log/review_undo ids and exposes device_seq on pull', async () => {
    const db = setup();
    await push(db, 'device-1', [
      deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' }),
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-1',
        fields: { front: 'front', back: 'back' }
      })
    ]);
    const cardRow = db.db.select().from(card).all()[0]!;

    const review = reviewOp(nextSeq(), cardRow, {
      rating: Rating.Good,
      reviewTime: SYNC_NOW + 60_000
    });
    review.payload = { ...review.payload, id: 'device-review-id-1' };
    const reviewResponse = await push(db, 'device-1', [review]);
    expect(reviewResponse.results[0]?.status).toBe('applied');

    const storedReview = db.db
      .select()
      .from(reviewLog)
      .where(eq(reviewLog.id, 'device-review-id-1'))
      .get();
    expect(storedReview).toMatchObject({
      id: 'device-review-id-1',
      deviceId: 'device-1',
      deviceSeq: review.device_seq
    });

    const undo = undoOp(nextSeq(), cardRow.id, {
      reviewId: 'device-review-id-1',
      createdAt: SYNC_NOW + 61_000
    });
    undo.payload = { ...undo.payload, id: 'device-undo-id-1' };
    const undoResponse = await push(db, 'device-1', [undo]);
    expect(undoResponse.results[0]?.status).toBe('applied');
    expect(
      db.db.select().from(reviewUndo).where(eq(reviewUndo.id, 'device-undo-id-1')).get()
    ).toMatchObject({
      id: 'device-undo-id-1',
      reviewId: 'device-review-id-1',
      deviceId: 'device-1',
      deviceSeq: undo.device_seq
    });

    const reset = resetOp(nextSeq(), cardRow.id, SYNC_NOW + 62_000);
    reset.payload = { ...reset.payload, id: 'device-reset-id-1' };
    const resetResponse = await push(db, 'device-1', [reset]);
    expect(resetResponse.results[0]?.status).toBe('applied');
    expect(
      db.db.select().from(reviewLog).where(eq(reviewLog.id, 'device-reset-id-1')).get()
    ).toMatchObject({ id: 'device-reset-id-1', kind: 'reset' });

    const pulled = pullSync(
      { ...ctxFor(db, 'device-2'), lastBackupAt: null },
      { protocol: SYNC_PROTOCOL, since: 0, counts: false }
    );
    const reviewRows = pulled.rows.review_log as Array<Record<string, unknown>>;
    expect(reviewRows).toHaveLength(2);
    expect(reviewRows.find((row) => row.id === 'device-review-id-1')).toMatchObject({
      id: 'device-review-id-1',
      device_id: 'device-1',
      device_seq: review.device_seq
    });
    expect(reviewRows.find((row) => row.id === 'device-reset-id-1')).toMatchObject({
      id: 'device-reset-id-1',
      device_seq: reset.device_seq
    });
    const undoRows = pulled.rows.review_undo as Array<Record<string, unknown>>;
    expect(undoRows).toHaveLength(1);
    expect(undoRows[0]).toMatchObject({
      id: 'device-undo-id-1',
      review_id: 'device-review-id-1',
      device_seq: undo.device_seq
    });
  });
});
