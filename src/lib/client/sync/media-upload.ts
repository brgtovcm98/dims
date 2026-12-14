/** Upload locally attached media one file at a time (F 4절). */
import type { DimsDB } from '../db/dexie.js';
import type { SyncTransport } from './protocol.js';

export interface MediaUploadOutcome {
  uploaded: number;
  failed: number;
  errors: string[];
}

export async function uploadPendingMedia(
  db: DimsDB,
  transport: SyncTransport
): Promise<MediaUploadOutcome> {
  const rows = await db.media_cache.where('uploaded').equals(0).toArray();
  const outcome: MediaUploadOutcome = { uploaded: 0, failed: 0, errors: [] };

  for (const row of rows) {
    try {
      const result = await transport.uploadMedia({
        sha256: row.sha256,
        mime: row.mime,
        blob: row.blob
      });
      if (result.status >= 200 && result.status < 300) {
        await db.media_cache.put({ ...row, uploaded: 1, upload_error: null });
        outcome.uploaded += 1;
      } else {
        const message = `HTTP ${result.status}`;
        await db.media_cache.put({ ...row, upload_error: message });
        outcome.failed += 1;
        outcome.errors.push(`${row.sha256}: ${message}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'upload failed';
      await db.media_cache.put({ ...row, upload_error: message });
      outcome.failed += 1;
      outcome.errors.push(`${row.sha256}: ${message}`);
    }
  }

  return outcome;
}
