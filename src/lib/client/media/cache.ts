/** IndexedDB media cache (F 2절, J 5절). */
import type { DimsDB } from '../db/dexie.js';
import type { MediaCacheRow } from '../db/tables.js';

export const MEDIA_CACHE_LIMIT_BYTES = 500 * 1024 * 1024;

export async function getMediaCacheRow(db: DimsDB, sha256: string): Promise<MediaCacheRow | null> {
  return (await db.media_cache.get(sha256)) ?? null;
}

export async function markMediaUsed(db: DimsDB, sha256: string, now: number): Promise<void> {
  const row = await db.media_cache.get(sha256);
  if (row) {
    await db.media_cache.put({ ...row, last_used_at: now });
  }
}

/** Drops least-recently-used downloaded files until the limit is met. */
export async function enforceMediaCacheLimit(
  db: DimsDB,
  maxBytes = MEDIA_CACHE_LIMIT_BYTES
): Promise<{ deleted: number; bytes: number }> {
  const rows = await db.media_cache.where('uploaded').equals(1).toArray();
  let bytes = rows.reduce((sum, row) => sum + row.size, 0);
  if (bytes <= maxBytes) return { deleted: 0, bytes };

  rows.sort((a, b) => a.last_used_at - b.last_used_at);
  let deleted = 0;
  for (const row of rows) {
    if (bytes <= maxBytes) break;
    await db.media_cache.delete(row.sha256);
    bytes -= row.size;
    deleted += 1;
  }
  return { deleted, bytes };
}

export interface FetchedMedia {
  blob: Blob;
  mime: string;
}

/**
 * Downloads one uncached media file for an online CardView and stores it in
 * `media_cache` (D 4절 4단계, J 7절 3항). The caller keeps displaying the
 * original `/media/<sha>` URL while this runs in the background.
 */
export async function cacheMediaFromNetwork(
  db: DimsDB,
  sha256: string,
  fetchMedia: (sha256: string) => Promise<FetchedMedia | null>,
  now: number,
  maxBytes = MEDIA_CACHE_LIMIT_BYTES
): Promise<FetchedMedia | null> {
  if (await db.media_cache.get(sha256)) return null;
  let result: FetchedMedia | null;
  try {
    result = await fetchMedia(sha256);
  } catch {
    return null;
  }
  if (!result) return null;
  // Another card/sync may have cached the same sha while we were fetching.
  if (await db.media_cache.get(sha256)) return result;
  await db.media_cache.put({
    sha256,
    mime: result.mime,
    size: result.blob.size,
    blob: result.blob,
    uploaded: 1,
    upload_error: null,
    last_used_at: now
  });
  await enforceMediaCacheLimit(db, maxBytes);
  return result;
}

export interface PrefetchMediaOptions {
  signal?: AbortSignal;
  yieldTo?: () => Promise<void>;
}

/** Downloads missing files for today's queue (F 2절 미리 받기). */
export async function prefetchMedia(
  db: DimsDB,
  shas: readonly string[],
  fetchMedia: (sha256: string) => Promise<FetchedMedia | null>,
  now: number,
  maxBytes = MEDIA_CACHE_LIMIT_BYTES,
  options: PrefetchMediaOptions = {}
): Promise<{ fetched: number; failed: number }> {
  const { signal, yieldTo } = options;
  let fetched = 0;
  let failed = 0;

  for (const sha of shas) {
    if (signal?.aborted) return { fetched, failed };
    if (await db.media_cache.get(sha)) continue;
    let result: FetchedMedia | null;
    try {
      result = await fetchMedia(sha);
    } catch {
      if (signal?.aborted) return { fetched, failed };
      failed += 1;
      continue;
    }
    if (signal?.aborted) return { fetched, failed };
    if (!result) {
      failed += 1;
      continue;
    }
    await db.media_cache.put({
      sha256: sha,
      mime: result.mime,
      size: result.blob.size,
      blob: result.blob,
      uploaded: 1,
      upload_error: null,
      last_used_at: now
    });
    fetched += 1;
    if (yieldTo) await yieldTo();
  }

  if (!signal?.aborted) await enforceMediaCacheLimit(db, maxBytes);
  return { fetched, failed };
}
