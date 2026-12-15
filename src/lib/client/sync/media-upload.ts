/** Upload locally attached media one file at a time (F 4절). */
import type { DimsDB } from '../db/dexie.js';
import type { SyncTransport } from './protocol.js';

export interface MediaUploadOutcome {
  uploaded: number;
  failed: number;
  errors: string[];
}

export function mediaUploadErrorMessage(status: number | undefined): string {
  if (status === 401) return '다시 로그인해 주세요.';
  if (status === 403) return '이 기기에서는 업로드할 수 없습니다.';
  if (status === 404) return '미디어 저장 경로를 찾지 못했습니다.';
  if (status === 409) return '같은 미디어가 이미 처리 중입니다.';
  if (status === 413) return '미디어 파일이 너무 큽니다.';
  if (status === 415) return '지원하지 않는 미디어 형식입니다.';
  if (status !== undefined && status >= 500) {
    return '서버 오류로 미디어를 업로드하지 못했습니다. 잠시 후 다시 시도해 주세요.';
  }
  return '미디어를 업로드하지 못했습니다. 잠시 후 다시 시도해 주세요.';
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
        const message = mediaUploadErrorMessage(result.status);
        await db.media_cache.put({ ...row, upload_error: message });
        outcome.failed += 1;
        outcome.errors.push(message);
      }
    } catch {
      const message = '네트워크 오류로 미디어를 업로드하지 못했습니다.';
      await db.media_cache.put({ ...row, upload_error: message });
      outcome.failed += 1;
      outcome.errors.push(message);
    }
  }

  return outcome;
}
