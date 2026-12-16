import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { like } from 'drizzle-orm';
import { openDatabase } from '../../src/lib/server/db/client.js';
import { deck, media, serverSyncState } from '../../src/lib/server/db/schema.js';
import { nextServerSeq } from '../../src/lib/server/db/seq.js';
import { runPurgeJob, TOMBSTONE_RETENTION_MS } from '../../src/lib/server/jobs/purge.js';
import { SYNC_PULL_MAX_ROWS } from '../../src/lib/shared/limits.js';
import {
  DATA_DIR,
  localRows,
  localSyncState,
  prepareLogin,
  TEST_PASSWORD,
  waitForHome
} from './helpers';

test('P01 first login completes a multi-page full pull on a purged server (F 8.25)', async ({
  page
}) => {
  const now = Date.now();
  const prefixHex = `${now.toString(16)}${Math.floor(Math.random() * 0xffff)
    .toString(16)
    .padStart(4, '0')}`.slice(-16);
  const opened = openDatabase(join(DATA_DIR, 'srs.db'));
  let previousPurged = 0;
  try {
    previousPurged = opened.db.select().from(serverSyncState).get()?.purgedThroughSeq ?? 0;
    opened.db.transaction((tx) => {
      for (let index = 0; index < SYNC_PULL_MAX_ROWS + 100; index += 1) {
        const seq = nextServerSeq(tx);
        const suffix = index.toString(16).padStart(8, '0');
        const sha256 = `${prefixHex}${suffix}`.padEnd(64, '0');
        tx.insert(media)
          .values({
            sha256,
            originalFilename: `purge-${index}.png`,
            mime: 'image/png',
            size: 1,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
            deviceId: null,
            serverSeq: seq
          })
          .run();
      }
      const seq = nextServerSeq(tx);
      tx.insert(deck)
        .values({
          id: `purged-deck-${prefixHex}`,
          groupName: null,
          name: 'Old purged deck',
          description: '',
          createdAt: now,
          updatedAt: now,
          deletedAt: now - TOMBSTONE_RETENTION_MS - 1,
          deviceId: null,
          serverSeq: seq
        })
        .run();
    });
    const purge = runPurgeJob({ db: opened, dataDir: DATA_DIR, now });
    expect(purge.purged.deck).toBe(1);
    expect(purge.purged_through_seq).toBeGreaterThan(0);
  } finally {
    opened.sqlite.close();
  }

  try {
    await prepareLogin(page);
    const before = await localRows<{ device_id?: string }>(page, 'sync_state');
    expect(before.some((row) => Boolean(row.device_id))).toBe(false);

    await page.getByLabel('비밀번호', { exact: true }).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
    await waitForHome(page);

    const state = await localSyncState(page);
    expect(state.device_id).not.toBe('');
    expect(state.server_epoch).not.toBe('');
    expect(state.last_server_seq).toBeGreaterThan(SYNC_PULL_MAX_ROWS);
  } finally {
    const cleanup = openDatabase(join(DATA_DIR, 'srs.db'));
    try {
      cleanup.db.transaction((tx) => {
        tx.delete(media)
          .where(like(media.sha256, `${prefixHex}%`))
          .run();
        tx.update(serverSyncState).set({ purgedThroughSeq: previousPurged }).run();
      });
    } finally {
      cleanup.sqlite.close();
    }
  }
});
