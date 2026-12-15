import { describe, expect, it, vi } from 'vitest';
import { createHttpReviewApi, reviewErrorMessage } from './review-api.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

describe('review API client (E 2절 AI 검토 API)', () => {
  it('calls the matching review endpoint and parses the response', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const api = createHttpReviewApi((async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(200, { id: 'note-1', status: 'active', deleted_at: null });
    }) as typeof fetch);

    await expect(api.act('approve', 'note-1')).resolves.toEqual({
      ok: true,
      id: 'note-1',
      status: 'active',
      deletedAt: null
    });
    expect(calls[0]?.url).toBe('/api/v1/review/notes/note-1/approve');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
  });

  it.each([
    ['confirm-delete', '/confirm-delete'],
    ['cancel-delete', '/cancel-delete'],
    ['reject', '/reject']
  ] as const)('routes %s to the note endpoint', async (action, suffix) => {
    const urls: string[] = [];
    const api = createHttpReviewApi((async (url: RequestInfo | URL) => {
      urls.push(String(url));
      return jsonResponse(200, { id: 'n', status: 'active', deleted_at: null });
    }) as typeof fetch);
    await api.act(action, 'n');
    expect(urls[0]).toBe(`/api/v1/review/notes/n${suffix}`);
  });

  it('maps HTTP statuses to Korean copy without leaking server English text', async () => {
    const cases: Array<[number, string, boolean]> = [
      [401, '다시 로그인해 주세요.', true],
      [403, '이 기기에서는 처리할 수 없습니다. 다시 로그인해 주세요.', true],
      [404, '노트를 찾을 수 없습니다. 이미 처리되었을 수 있습니다.', false],
      [409, '이미 처리된 노트입니다. 목록을 새로고침한 뒤 다시 시도해 주세요.', false],
      [500, '서버 오류로 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.', false]
    ];
    for (const [status, message, authRequired] of cases) {
      const api = createHttpReviewApi((async () =>
        jsonResponse(status, {
          error: { code: 'x', message: 'Request validation failed' }
        })) as typeof fetch);
      const outcome = await api.act('approve', 'note-1');
      expect(outcome).toMatchObject({ ok: false, status, authRequired, message });
      if (!outcome.ok) expect(outcome.message).not.toContain('Request validation failed');
    }
    expect(reviewErrorMessage(undefined)).toBe(
      '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'
    );
  });

  it('reports network failures as offline Korean messages', async () => {
    const api = createHttpReviewApi((async () => {
      throw new Error('down');
    }) as typeof fetch);
    await expect(api.act('reject', 'note-1')).resolves.toEqual({
      ok: false,
      offline: true,
      authRequired: false,
      message: '인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
    });
  });

  it('does not log responses to console', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const api = createHttpReviewApi((async () =>
      jsonResponse(200, { id: 'n', status: 'active', deleted_at: null })) as typeof fetch);
    await api.act('approve', 'n');
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    log.mockRestore();
    error.mockRestore();
  });
});
