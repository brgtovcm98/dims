import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import type { TestDatabase } from '../../db/testing.js';
import { media, serverSyncState } from '../../db/schema.js';
import { pullSync } from './pull.js';
import { pushSync } from './push.js';
import type { SyncOp } from '../../../shared/schema/sync.js';
import { SYNC_PROTOCOL } from '../../../shared/limits.js';
import { SERVER_SYNC_STATE_ID } from '../../db/seq.js';
import {
  ctxFor,
  deckOp,
  deleteNoteOp,
  insertDevice,
  nextSeq,
  noteOp,
  setupSync,
  SYNC_NOW
} from './testing.js';

let current: TestDatabase | undefined;

afterEach(() => {
  current?.cleanup();
  current = undefined;
});

function setup(): TestDatabase {
  current = setupSync();
  insertDevice(current, { id: 'device-1' });
  return current;
}

async function push(db: TestDatabase, ops: SyncOp[]) {
  return pushSync(ctxFor(db, 'device-1'), {
    protocol: SYNC_PROTOCOL,
    device_id: 'device-1',
    ack_seq: 0,
    ops
  });
}

function pull(
  db: TestDatabase,
  query: { since?: number; epoch?: string; counts?: boolean; protocol?: number }
) {
  return pullSync(
    { ...ctxFor(db, 'device-1'), lastBackupAt: SYNC_NOW - 1_000 },
    {
      protocol: query.protocol ?? SYNC_PROTOCOL,
      since: query.since ?? 0,
      ...(query.epoch === undefined ? {} : { epoch: query.epoch }),
      counts: query.counts ?? false
    }
  );
}

function expectDomainError(fn: () => unknown, code: string): void {
  let thrown: unknown;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toMatchObject({ code });
}

describe('sync pull scenarios (F 8절, server side)', () => {
  it('rejects a mismatched protocol (F 8.22)', () => {
    const db = setup();
    expectDomainError(() => pull(db, { protocol: 999 }), 'upgrade_required');
  });

  it('rejects previous protocol 2 with 426 (protocol 3)', () => {
    const db = setup();
    let thrown: unknown;
    try {
      pull(db, { protocol: 2 });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ code: 'upgrade_required', status: 426 });
  });

  it('paginates at 2,000 rows and only counts on the last page (F 8.17)', () => {
    const db = setup();
    const startSeq = 100_000;
    for (let index = 1; index <= 2_001; index += 1) {
      db.db
        .insert(media)
        .values({
          sha256: `sha-${index}`,
          originalFilename: `file-${index}`,
          mime: 'image/png',
          size: 1,
          createdAt: SYNC_NOW,
          updatedAt: SYNC_NOW,
          deletedAt: null,
          deviceId: 'device-1',
          serverSeq: startSeq + index
        })
        .run();
    }

    const first = pull(db, { since: startSeq, counts: true });
    expect(first.has_more).toBe(true);
    expect(first.rows.media).toHaveLength(2_000);
    expect(first.next_since).toBe(startSeq + 2_000);
    expect(first.counts).toBeUndefined();

    const second = pull(db, { since: first.next_since, counts: true });
    expect(second.has_more).toBe(false);
    expect(second.rows.media).toHaveLength(1);
    expect(second.counts).toEqual({ deck: 0, note: 0, card: 0, note_tag: 0 });
  });

  it('counts active rows and reports a shrinking count after a delete (F 8.17)', async () => {
    const db = setup();
    await push(db, [
      deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' }),
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-1',
        fields: { front: 'a', back: 'b' }
      })
    ]);

    const before = pull(db, { counts: true });
    expect(before.counts).toEqual({ deck: 1, note: 1, card: 1, note_tag: 0 });

    await push(db, [deleteNoteOp(nextSeq(), 'note-1', SYNC_NOW + 1_000)]);
    const after = pull(db, { counts: true });
    expect(after.counts).toEqual({ deck: 1, note: 0, card: 0, note_tag: 0 });

    // Tombstones are still part of the incremental page.
    expect(after.rows.note).toHaveLength(1);
    expect((after.rows.note[0] as { deleted_at: number | null }).deleted_at).not.toBeNull();
  });

  it('returns 410 for a purged cursor or a changed epoch, but not for since=0 (F 8.18)', () => {
    const db = setup();
    const state = db.db
      .select()
      .from(serverSyncState)
      .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
      .get();
    if (!state) throw new Error('state missing');

    db.db
      .update(serverSyncState)
      .set({ purgedThroughSeq: 100 })
      .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
      .run();

    expectDomainError(() => pull(db, { since: 50 }), 'gone');
    expectDomainError(() => pull(db, { since: 200, epoch: 'other-epoch' }), 'gone');

    const full = pull(db, { since: 0, epoch: 'other-epoch' });
    expect(full.epoch).toBe(state.epoch);
    expect(full.has_more).toBe(false);
  });

  it('serves a full pull after 410 with matching active counts (F 8.18)', async () => {
    const db = setup();
    await push(db, [
      deckOp(nextSeq(), { id: 'deck-1', name: 'Deck' }),
      noteOp(nextSeq(), {
        id: 'note-1',
        deckId: 'deck-1',
        fields: { front: 'a', back: 'b' }
      })
    ]);
    await push(db, [deleteNoteOp(nextSeq(), 'note-1', SYNC_NOW + 1_000)]);

    db.db
      .update(serverSyncState)
      .set({ purgedThroughSeq: 1_000 })
      .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
      .run();
    expectDomainError(() => pull(db, { since: 5 }), 'gone');

    const full = pull(db, { since: 0, counts: true });
    expect(full.counts).toEqual({ deck: 1, note: 0, card: 0, note_tag: 0 });
    const deckRow = (full.rows.deck[0] ?? {}) as { id?: string };
    expect(deckRow.id).toBe('deck-1');
  });

  it('always includes epoch and last_backup_at', () => {
    const db = setup();
    const response = pull(db, {});
    expect(typeof response.epoch).toBe('string');
    expect(response.epoch.length).toBeGreaterThan(0);
    expect(response.last_backup_at).toBe(SYNC_NOW - 1_000);
    expect(response.server_time).toBe(SYNC_NOW);
  });
});
