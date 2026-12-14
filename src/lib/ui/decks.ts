/**
 * Server write contracts used by P02 dialogs. These routes are owned by t3d;
 * the UI isolates them here so the local-first path stays unchanged.
 */
export interface DeckDeleteOutcome {
  ok: boolean;
  message?: string;
}

export async function deleteDeckViaServer(
  deckId: string,
  fetchImpl: typeof fetch = fetch
): Promise<DeckDeleteOutcome> {
  try {
    const response = await fetchImpl(`/api/v1/decks/${encodeURIComponent(deckId)}`, {
      method: 'DELETE',
      credentials: 'same-origin'
    });
    if (response.ok) return { ok: true };
    if (response.status === 404 || response.status === 405) {
      return {
        ok: false,
        message: '덱 삭제 API가 아직 준비되지 않았습니다. 동기화로 삭제를 전송합니다.'
      };
    }
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    return { ok: false, message: body.error ?? '덱을 삭제하지 못했습니다.' };
  } catch {
    return { ok: false, message: '서버에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요.' };
  }
}
