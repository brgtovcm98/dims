import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestDb } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import type { ReviewLogRow } from '../db/tables.js';
import { applyPullPage } from './pull.js';
import type { PullPage } from './protocol.js';

const NOW = 1_700_000_000_000;
const TOTAL_ROWS = 200_000;
const LOCAL_ID = '0197a5c0-0000-7000-9000-000000000001';

let db: DimsDB | undefined;

afterEach(async () => {
  if (db) await db.delete();
  db = undefined;
});

function reviewRow(index: number): ReviewLogRow {
  return {
    id: `0197a5c0-0000-7000-8000-${index.toString(16).padStart(12, '0')}`,
    card_id: `card-${String(index).padStart(6, '0')}`,
    kind: 'review',
    rating: 3,
    review_time: NOW - index,
    state_before: 2,
    due_before: NOW - index - 1_000,
    last_review_before: null,
    stability_before: null,
    stability_fast_before: null,
    difficulty_before: null,
    step_before: 0,
    reps_before: 1,
    lapses_before: 0,
    duration_ms: 500,
    device_id: 'device-a',
    device_seq: index + 1,
    server_seq: index + 1,
    server_received_at: NOW + index,
    model_version: 'FSRS-7',
    weights_version: 1,
    buried_card_ids: []
  };
}

function emptyPage(): PullPage {
  return {
    epoch: 'epoch-1',
    last_backup_at: null,
    server_time: NOW,
    next_since: 0,
    has_more: false,
    rows: {}
  };
}

describe('review_log merge pull-page read cost', () => {
  it('reads only local temporary rows and matching card rows with 200k server logs', async () => {
    db = await createTestDb();
    const rows = Array.from({ length: TOTAL_ROWS }, (_, index) => reviewRow(index));
    await db.review_log.bulkPut(rows);

    let rowsRead = 0;
    const reader = (row: ReviewLogRow): ReviewLogRow => {
      rowsRead += 1;
      return row;
    };
    db.review_log.hook('reading', reader);
    try {
      // Empty pull page on 200k rows: no local temporary rows -> zero row reads.
      rowsRead = 0;
      await applyPullPage(db, emptyPage());
      expect(rowsRead).toBe(0);

      // One legacy duplicate for card-000000 -> only that card's rows are read.
      const serverRow = rows[0]!;
      const localRow: ReviewLogRow = {
        ...serverRow,
        id: LOCAL_ID,
        server_seq: 0,
        server_received_at: NOW - 1
      };
      await db.review_log.put(localRow);
      rowsRead = 0;
      await applyPullPage(db, emptyPage());
      expect(rowsRead).toBeGreaterThan(0);
      expect(rowsRead).toBeLessThanOrEqual(4);
      expect((await db.review_log.get(serverRow.id))?.device_seq).toBe(serverRow.device_seq);
      expect(await db.review_log.get(LOCAL_ID)).toBeUndefined();

      // Next page has no temporary rows again -> zero review_log row reads.
      rowsRead = 0;
      await applyPullPage(db, emptyPage());
      expect(rowsRead).toBe(0);
    } finally {
      db.review_log.hook.reading.unsubscribe(reader);
    }
  }, 120_000);
});
