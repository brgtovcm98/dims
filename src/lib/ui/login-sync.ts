/**
 * Copy rules for the P01 initial sync progress state (H P01, J 8절).
 *
 * The server never reports a total row count for a full pull, so the screen
 * shows only the note/media rows actually received so far and keeps the
 * progress bar indeterminate. Never derive a percentage here.
 */
export const INITIAL_SYNC_TITLE = '로컬 사본을 준비하는 중…';
export const INITIAL_SYNC_HINT = '완료되면 오프라인에서도 학습할 수 있습니다.';

function receivedCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function initialSyncCountLabel(notesReceived: number, mediaReceived: number): string {
  const notes = receivedCount(notesReceived);
  const media = receivedCount(mediaReceived);
  return `노트 ${notes}건 · 미디어 ${media}개 동기화 중`;
}
