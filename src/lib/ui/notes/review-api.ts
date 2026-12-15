/**
 * Online-only AI review JSON API client (E 2절 AI 검토 API, H P04).
 *
 * Error messages never pass through the server's English text; status codes
 * are mapped to Korean copy and 401/403 prompt a fresh login.
 */
import type { ReviewAction } from './review-model.js';

export type ReviewOutcome =
  | { ok: true; id: string; status: string; deletedAt: number | null }
  | { ok: false; offline: boolean; status?: number; authRequired: boolean; message: string };

export interface ReviewApi {
  act(action: ReviewAction, noteId: string): Promise<ReviewOutcome>;
}

export function reviewErrorMessage(status: number | undefined): string {
  if (status === 401) return '다시 로그인해 주세요.';
  if (status === 403) return '이 기기에서는 처리할 수 없습니다. 다시 로그인해 주세요.';
  if (status === 404) return '노트를 찾을 수 없습니다. 이미 처리되었을 수 있습니다.';
  if (status === 409) return '이미 처리된 노트입니다. 목록을 새로고침한 뒤 다시 시도해 주세요.';
  if (status === 400 || status === 422)
    return '요청을 처리할 수 없습니다. 목록을 새로고침해 주세요.';
  if (status !== undefined && status >= 500) {
    return '서버 오류로 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
  }
  return '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
}

export function createHttpReviewApi(fetchImpl: typeof fetch = fetch): ReviewApi {
  return {
    async act(action, noteId) {
      try {
        const response = await fetchImpl(
          `/api/v1/review/notes/${encodeURIComponent(noteId)}/${action}`,
          {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' }
          }
        );
        if (response.status === 200) {
          const body = (await response.json().catch(() => ({}))) as {
            id?: string;
            status?: string;
            deleted_at?: number | null;
          };
          return {
            ok: true,
            id: body.id ?? noteId,
            status: body.status ?? '',
            deletedAt: body.deleted_at ?? null
          };
        }
        return {
          ok: false,
          offline: false,
          status: response.status,
          authRequired: response.status === 401 || response.status === 403,
          message: reviewErrorMessage(response.status)
        };
      } catch {
        return {
          ok: false,
          offline: true,
          authRequired: false,
          message: '인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
        };
      }
    }
  };
}
