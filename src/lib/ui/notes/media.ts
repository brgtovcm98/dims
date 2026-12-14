/** Editor media attachment (H P05 도구, D 4절). */
import { attachMedia } from '../../client/media/attach.js';
import type { ClientStore } from '../../client/write/context.js';

export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

export const AUDIO_MIME_TYPES = [
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/webm'
] as const;

export type EditorMediaKind = 'image' | 'audio';

export function mediaKindForMime(mime: string): EditorMediaKind | null {
  if ((IMAGE_MIME_TYPES as readonly string[]).includes(mime)) return 'image';
  if ((AUDIO_MIME_TYPES as readonly string[]).includes(mime)) return 'audio';
  return null;
}

export interface AttachedEditorMedia {
  sha256: string;
  kind: EditorMediaKind;
  size: number;
}

/**
 * Validates the allowed MIME list on the device, then stores the blob in
 * `media_cache` (uploaded = 0). Upload is handled by the sync engine.
 */
export async function attachEditorFile(
  store: ClientStore,
  file: Blob & { name?: string }
): Promise<AttachedEditorMedia> {
  const kind = mediaKindForMime(file.type);
  if (!kind) {
    throw new Error('지원하지 않는 파일 형식입니다 (PNG·JPEG·WebP·GIF·MP3·M4A·OGG·WAV·WebM)');
  }

  const attached = await attachMedia(store, {
    blob: file,
    mime: file.type,
    filename: file.name
  });
  return { sha256: attached.sha256, kind, size: attached.size };
}
