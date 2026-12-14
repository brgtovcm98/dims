/** Attach a local file and stage it for upload (F 4절 미디어, D 4절). */
import { sha256Bytes } from '../../core/ids/sha256.js';
import type { ClientStore } from '../write/context.js';

export const MEDIA_MAX_BYTES = 20 * 1024 * 1024;
export const MEDIA_PENDING_LIMIT_BYTES = 200 * 1024 * 1024;

export interface AttachMediaInput {
  blob: Blob;
  mime: string;
  filename?: string;
  now?: number;
}

export interface AttachedMedia {
  sha256: string;
  mime: string;
  size: number;
  alreadyCached: boolean;
}

export async function attachMedia(
  store: ClientStore,
  input: AttachMediaInput
): Promise<AttachedMedia> {
  if (input.blob.size > MEDIA_MAX_BYTES) {
    throw new Error('media exceeds 20MB');
  }

  const now = input.now ?? store.now();
  const bytes = new Uint8Array(await input.blob.arrayBuffer());
  const digest = await sha256Bytes(bytes);
  const sha256 = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');

  const existing = await store.db.media_cache.get(sha256);
  if (existing && existing.uploaded === 0) {
    return { sha256, mime: existing.mime, size: existing.size, alreadyCached: true };
  }

  const pending = await store.db.media_cache.where('uploaded').equals(0).toArray();
  const pendingBytes = pending.reduce((sum, row) => sum + row.size, 0);
  if (!existing && pendingBytes + input.blob.size > MEDIA_PENDING_LIMIT_BYTES) {
    throw new Error('pending media exceeds 200MB');
  }

  await store.write(['media_cache'], async (write) => {
    await write.put('media_cache', {
      sha256,
      mime: input.mime,
      size: input.blob.size,
      blob: input.blob,
      uploaded: 0,
      upload_error: null,
      last_used_at: now
    });
  });

  return { sha256, mime: input.mime, size: input.blob.size, alreadyCached: false };
}
