import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestDb,
  createTestStore,
  FakeSyncServer,
  seedBuiltinData
} from './__fixtures__/testing.js';
import type { DimsDB } from './db/dexie.js';
import type { ClientStore } from './write/context.js';
import { attachMedia } from './media/attach.js';
import {
  cacheMediaFromNetwork,
  enforceMediaCacheLimit,
  markMediaUsed,
  prefetchMedia
} from './media/cache.js';
import { resolveMediaBlobUrl, type ObjectUrlAdapter } from './media/resolve.js';
import { uploadPendingMedia } from './sync/media-upload.js';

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

const adapter: ObjectUrlAdapter = {
  create: (blob) => `blob:fake-${blob.size}`,
  revoke: () => undefined
};

describe('media cache', () => {
  it('stores an attachment as a blob before upload (F 8-9 local part)', async () => {
    const attached = await attachMedia(store, {
      blob: new Blob(['image-data'], { type: 'image/png' }),
      mime: 'image/png',
      now: NOW
    });

    const row = await db.media_cache.get(attached.sha256);
    expect(row?.uploaded).toBe(0);
    expect(row?.blob.size).toBe(10);
    await expect(resolveMediaBlobUrl(db, attached.sha256, adapter)).resolves.toBe('blob:fake-10');
  });

  it('deduplicates attachments by sha256', async () => {
    const blob = new Blob(['same-bytes'], { type: 'image/png' });
    const first = await attachMedia(store, { blob, mime: 'image/png', now: NOW });
    const second = await attachMedia(store, { blob, mime: 'image/png', now: NOW + 1 });

    expect(second.sha256).toBe(first.sha256);
    expect(second.alreadyCached).toBe(true);
    expect(await db.media_cache.count()).toBe(1);
  });

  it('marks used time and evicts least-recently-used downloads only', async () => {
    const blob = new Blob(['x']);
    await db.media_cache.bulkPut([
      {
        sha256: 'a'.repeat(64),
        mime: 'image/png',
        size: 400,
        blob,
        uploaded: 1,
        upload_error: null,
        last_used_at: 1
      },
      {
        sha256: 'b'.repeat(64),
        mime: 'image/png',
        size: 300,
        blob,
        uploaded: 1,
        upload_error: null,
        last_used_at: 2
      },
      {
        sha256: 'c'.repeat(64),
        mime: 'image/png',
        size: 100,
        blob,
        uploaded: 0,
        upload_error: null,
        last_used_at: 3
      }
    ]);

    await markMediaUsed(db, 'b'.repeat(64), 10);
    const result = await enforceMediaCacheLimit(db, 500);

    expect(result.deleted).toBe(1);
    expect(await db.media_cache.get('a'.repeat(64))).toBeUndefined();
    expect(await db.media_cache.get('b'.repeat(64))).toBeDefined();
    expect(await db.media_cache.get('c'.repeat(64))).toBeDefined();
  });

  it('records upload failures without blocking the rest', async () => {
    const attached = await attachMedia(store, {
      blob: new Blob(['fail-me'], { type: 'image/png' }),
      mime: 'image/png',
      now: NOW
    });
    const server = new FakeSyncServer({ failMedia: true });
    const outcome = await uploadPendingMedia(db, server);

    expect(outcome.failed).toBe(1);
    expect((await db.media_cache.get(attached.sha256))?.upload_error).toBe('HTTP 500');
    expect((await db.media_cache.get(attached.sha256))?.uploaded).toBe(0);
  });

  it('caches an online card media fetch once and skips already cached files', async () => {
    const sha = 'e'.repeat(64);
    let fetched = 0;
    const fetcher = async () => {
      fetched += 1;
      return { blob: new Blob(['online-media']), mime: 'image/png' };
    };

    await expect(cacheMediaFromNetwork(db, sha, fetcher, NOW)).resolves.not.toBeNull();
    expect(fetched).toBe(1);
    const row = await db.media_cache.get(sha);
    expect(row?.uploaded).toBe(1);
    expect(row?.last_used_at).toBe(NOW);

    await expect(cacheMediaFromNetwork(db, sha, fetcher, NOW + 1)).resolves.toBeNull();
    expect(fetched).toBe(1);
  });

  it('prefetches missing queue media and keeps fetched blobs', async () => {
    const sha = 'd'.repeat(64);
    const result = await prefetchMedia(
      db,
      [sha],
      async () => ({ blob: new Blob(['media']), mime: 'image/png' }),
      NOW
    );

    expect(result.fetched).toBe(1);
    const row = await db.media_cache.get(sha);
    expect(row?.uploaded).toBe(1);
    expect(row?.last_used_at).toBe(NOW);
  });
});
