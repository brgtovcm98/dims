/** Blob URL helpers for card media (J 7절; UI wiring is M3). */
import type { DimsDB } from '../db/dexie.js';

export interface ObjectUrlAdapter {
  create(blob: Blob): string;
  revoke(url: string): void;
}

export const browserObjectUrls: ObjectUrlAdapter = {
  create: (blob) => URL.createObjectURL(blob),
  revoke: (url) => URL.revokeObjectURL(url)
};

export async function resolveMediaBlobUrl(
  db: DimsDB,
  sha256: string,
  adapter: ObjectUrlAdapter = browserObjectUrls
): Promise<string | null> {
  const row = await db.media_cache.get(sha256);
  if (!row) return null;
  return adapter.create(row.blob);
}

export function revokeMediaUrls(
  urls: Iterable<string>,
  adapter: ObjectUrlAdapter = browserObjectUrls
): void {
  for (const url of urls) adapter.revoke(url);
}
