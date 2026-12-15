import { describe, expect, it } from 'vitest';
import { createHttpTokensApi } from './tokens-api.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

describe('MCP tokens/audit API client (E 2절)', () => {
  it('lists tokens, issues with JSON body, revokes and reads audit cursors', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const api = createHttpTokensApi((async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url) === '/api/v1/mcp-tokens' && (init?.method ?? 'GET') === 'GET') {
        return jsonResponse(200, { tokens: [] });
      }
      if (String(url) === '/api/v1/mcp-tokens' && init?.method === 'POST') {
        return jsonResponse(201, {
          token: 'dims_secret',
          id: 't1',
          name: 'Laptop',
          scopes: ['read'],
          created_at: 1,
          expires_at: null,
          last_used_at: null,
          revoked_at: null
        });
      }
      if (String(url) === '/api/v1/mcp-tokens/t1/revoke') {
        return jsonResponse(200, { id: 't1', revoked_at: 2 });
      }
      if (String(url).startsWith('/api/v1/audit')) {
        return jsonResponse(200, { items: [], next_cursor: 'next' });
      }
      return jsonResponse(404, {});
    }) as typeof fetch);

    await expect(api.list()).resolves.toEqual({ ok: true, data: [] });
    await expect(api.issue({ name: ' Laptop ', scopes: ['read'] })).resolves.toMatchObject({
      ok: true,
      data: { token: 'dims_secret' }
    });
    await expect(api.revoke('t1')).resolves.toEqual({
      ok: true,
      data: { id: 't1', revokedAt: 2 }
    });
    await expect(
      api.audit({ actor: 'ui', action: 'token_issue', cursor: 'c1', limit: 20 })
    ).resolves.toEqual({ ok: true, data: { items: [], next_cursor: 'next' } });

    expect(calls[1]?.init?.body).toBe(JSON.stringify({ name: 'Laptop', scopes: ['read'] }));
    expect(calls[3]?.url).toBe('/api/v1/audit?limit=20&cursor=c1&actor=ui&action=token_issue');
  });

  it('maps 401/403/5xx to Korean errors with auth flag and ignores server text', async () => {
    for (const status of [401, 403, 500]) {
      const api = createHttpTokensApi((async () =>
        jsonResponse(status, {
          error: { code: 'x', message: 'Request validation failed' }
        })) as typeof fetch);
      const outcome = await api.list();
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.status).toBe(status);
        expect(outcome.authRequired).toBe(status === 401 || status === 403);
        expect(outcome.message).not.toContain('Request validation failed');
        expect(outcome.message).toMatch(/[가-힣]/);
      }
    }
  });

  it('reports network failures as offline Korean messages', async () => {
    const api = createHttpTokensApi((async () => {
      throw new Error('down');
    }) as typeof fetch);
    await expect(api.audit({ actor: 'all', action: 'all' })).resolves.toEqual({
      ok: false,
      offline: true,
      authRequired: false,
      message: '인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
    });
  });
});
