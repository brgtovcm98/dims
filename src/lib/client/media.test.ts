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
import { mediaUploadErrorMessage, uploadPendingMedia } from './sync/media-upload.js';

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

  it('reuses already uploaded media without turning it back into a pending upload', async () => {
    const blob = new Blob(['uploaded-bytes'], { type: 'image/png' });
    const first = await attachMedia(store, { blob, mime: 'image/png', now: NOW });
    await db.media_cache.put({
      ...(await db.media_cache.get(first.sha256))!,
      uploaded: 1,
      last_used_at: NOW
    });

    const again = await attachMedia(store, { blob, mime: 'image/png', now: NOW + 50 });
    const row = await db.media_cache.get(first.sha256);
    expect(again).toMatchObject({
      sha256: first.sha256,
      alreadyCached: true
    });
    expect(row?.uploaded).toBe(1);
    expect(await db.media_cache.where('uploaded').equals(0).count()).toBe(0);
  });

  it('still enforces the 200MB pending limit for a new attachment', async () => {
    await db.media_cache.put({
      sha256: 'e'.repeat(64),
      mime: 'image/png',
      size: 200 * 1024 * 1024,
      blob: new Blob(['big']),
      uploaded: 0,
      upload_error: null,
      last_used_at: NOW
    });

    await expect(
      attachMedia(store, {
        blob: new Blob(['new'], { type: 'image/png' }),
        mime: 'image/png',
        now: NOW + 1
      })
    ).rejects.toThrow('200MB');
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
    expect((await db.media_cache.get(attached.sha256))?.upload_error).toBe(
      mediaUploadErrorMessage(500)
    );
    expect((await db.media_cache.get(attached.sha256))?.upload_error).not.toContain('HTTP');
    expect(outcome.errors.join(' ')).not.toContain('HTTP');
    expect(outcome.errors.join(' ')).toMatch(/[가-힣]/);
    expect((await db.media_cache.get(attached.sha256))?.uploaded).toBe(0);
    expect(mediaUploadErrorMessage(413)).toBe('미디어 파일이 너무 큽니다.');
    expect(mediaUploadErrorMessage(415)).toBe('지원하지 않는 미디어 형식입니다.');
  });

  it('maps network upload failures to Korean without browser error text', async () => {
    const attached = await attachMedia(store, {
      blob: new Blob(['net-fail'], { type: 'image/png' }),
      mime: 'image/png',
      now: NOW
    });
    const server = new FakeSyncServer();
    server.uploadMedia = async () => {
      throw new TypeError('Failed to fetch');
    };

    const outcome = await uploadPendingMedia(db, server);
    const row = await db.media_cache.get(attached.sha256);
    expect(outcome.failed).toBe(1);
    expect(row?.upload_error).toContain('네트워크 오류');
    expect(row?.upload_error).not.toContain('Failed to fetch');
    expect(outcome.errors.join(' ')).toContain('네트워크 오류');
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

  it('keeps pending attachments untouched during prefetch (F 4절)', async () => {
    const attached = await attachMedia(store, {
      blob: new Blob(['pending-bytes'], { type: 'image/png' }),
      mime: 'image/png',
      now: NOW
    });
    let fetchCalls = 0;
    const result = await prefetchMedia(
      db,
      [attached.sha256],
      async () => {
        fetchCalls += 1;
        return { blob: new Blob(['network']), mime: 'image/png' };
      },
      NOW + 1
    );

    expect(result).toEqual({ fetched: 0, failed: 0 });
    expect(fetchCalls).toBe(0);
    const row = await db.media_cache.get(attached.sha256);
    expect(row?.uploaded).toBe(0);
    expect(row?.blob.size).toBe(13);
  });

  it('stops prefetching when aborted and fetches only uncached files on retry', async () => {
    const shas = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)];
    const controller = new AbortController();
    const fetched: string[] = [];
    const fetcher = async (sha: string) => {
      fetched.push(sha);
      return { blob: new Blob(['media']), mime: 'image/png' };
    };

    const first = await prefetchMedia(db, shas, fetcher, NOW, undefined, {
      signal: controller.signal,
      yieldTo: async () => controller.abort()
    });
    expect(first).toEqual({ fetched: 1, failed: 0 });
    expect(fetched).toEqual([shas[0]]);
    expect(await db.media_cache.get(shas[0])).toBeDefined();
    expect(await db.media_cache.get(shas[1])).toBeUndefined();

    const retry = await prefetchMedia(db, shas, fetcher, NOW + 1);
    expect(retry).toEqual({ fetched: 2, failed: 0 });
    expect(fetched).toEqual([shas[0], shas[1], shas[2]]);
    expect(await db.media_cache.count()).toBe(3);
  });
});
