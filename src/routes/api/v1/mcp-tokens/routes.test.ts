import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '#lib/server/db/testing.js';
import { auditLog } from '#lib/server/db/schema.js';
import { verifyBearerToken } from '#lib/server/auth/bearer.js';

const state = vi.hoisted(() => ({
  db: null as TestDatabase['db'] | null
}));

vi.mock('#lib/server/db/index.js', () => ({
  getDb: () => {
    if (!state.db) throw new Error('test database not ready');
    return state.db;
  }
}));

import { GET as getTokens, POST as postToken } from './+server.js';
import { POST as postRevoke } from './[id]/revoke/+server.js';
import { GET as getAudit } from '../audit/+server.js';

const NOW = 1_700_000_100_000;
let current: TestDatabase;

beforeEach(() => {
  current = createTestDatabase(NOW - 100_000);
  state.db = current.db;
});

afterEach(() => {
  state.db = null;
  current.cleanup();
});

const locals = { sessionId: 'session-1', deviceId: 'device-a', deviceRevoked: false };

function postJson(
  body: unknown,
  targetLocals: App.Locals = locals
): Parameters<typeof postToken>[0] {
  return {
    locals: targetLocals,
    request: new Request('http://localhost/api/v1/mcp-tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
  } as unknown as Parameters<typeof postToken>[0];
}

describe('MCP token and audit API handlers (E 2·4·5절)', () => {
  it('requires a session cookie and rejects bearer-only or revoked device requests', async () => {
    const unauthorized = await getTokens({
      locals: {},
      url: new URL('http://localhost/api/v1/mcp-tokens')
    } as unknown as Parameters<typeof getTokens>[0]);
    expect(unauthorized.status).toBe(401);
    expect(await unauthorized.json()).toEqual({
      error: { code: 'unauthorized', message: 'A session is required' }
    });

    const bearerOnly = await getTokens({
      locals: {},
      request: new Request('http://localhost/api/v1/mcp-tokens', {
        headers: { authorization: 'Bearer some-token' }
      }),
      url: new URL('http://localhost/api/v1/mcp-tokens')
    } as unknown as Parameters<typeof getTokens>[0]);
    expect(bearerOnly.status).toBe(401);

    const revoked = await postToken(
      postJson({ name: 'x', scopes: ['read'] }, { deviceId: 'd', deviceRevoked: true })
    );
    expect(revoked.status).toBe(403);
  });

  it('issues, lists, revokes tokens and exposes audit without raw token or hash', async () => {
    const issuedResponse = await postToken(
      postJson({ name: ' Claude ', scopes: ['read', 'write'], expires_at: Date.now() + 60_000 })
    );
    expect(issuedResponse.status).toBe(201);
    expect(issuedResponse.headers.get('cache-control')).toBe('no-store');
    const issued = (await issuedResponse.json()) as Record<string, unknown>;
    expect(typeof issued.token).toBe('string');
    expect(issued).toMatchObject({ name: 'Claude', scopes: ['read', 'write'] });
    const rawToken = String(issued.token);
    const tokenId = String(issued.id);
    expect(JSON.stringify(issued)).not.toContain('token_hash');

    const listResponse = await getTokens({
      locals,
      url: new URL('http://localhost/api/v1/mcp-tokens')
    } as unknown as Parameters<typeof getTokens>[0]);
    expect(listResponse.status).toBe(200);
    const listed = await listResponse.text();
    expect(listed).not.toContain(rawToken);
    expect(listed).not.toContain('token_hash');
    expect(JSON.parse(listed)).toMatchObject({
      tokens: [expect.objectContaining({ id: tokenId, name: 'Claude' })]
    });

    const auditResponse = await getAudit({
      locals,
      url: new URL('http://localhost/api/v1/audit?actor=ui&action=token_issue')
    } as unknown as Parameters<typeof getAudit>[0]);
    expect(auditResponse.status).toBe(200);
    const auditText = await auditResponse.text();
    expect(auditText).not.toContain(rawToken);
    expect(JSON.parse(auditText)).toMatchObject({
      items: [
        expect.objectContaining({
          action: 'token_issue',
          target_ids: [tokenId]
        })
      ],
      next_cursor: null
    });

    expect(await verifyBearerToken(current.db, rawToken, NOW + 1)).toMatchObject({
      tokenId,
      scopes: ['read', 'write']
    });

    const revokeResponse = await postRevoke({
      locals,
      params: { id: tokenId }
    } as unknown as Parameters<typeof postRevoke>[0]);
    expect(revokeResponse.status).toBe(200);
    expect(await revokeResponse.json()).toMatchObject({
      id: tokenId,
      revoked_at: expect.any(Number)
    });
    expect(await verifyBearerToken(current.db, rawToken, Date.now() + 1000)).toBeNull();

    const actions = current.db
      .select()
      .from(auditLog)
      .all()
      .map((row) => row.action);
    expect(actions.sort()).toEqual(['token_issue', 'token_revoke']);
  });

  it('validates token issue input and paginates audit', async () => {
    const invalid = await postToken(postJson({ name: '', scopes: [] }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: { code: 'invalid_input', message: 'Request validation failed' }
    });

    for (let index = 0; index < 3; index += 1) {
      await postToken(postJson({ name: `token-${index}`, scopes: ['read'] }));
    }
    const first = await getAudit({
      locals,
      url: new URL('http://localhost/api/v1/audit?limit=2')
    } as unknown as Parameters<typeof getAudit>[0]);
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      items: Array<{ id: string }>;
      next_cursor: string | null;
    };
    expect(firstBody.items).toHaveLength(2);
    expect(firstBody.next_cursor).not.toBeNull();
    const second = await getAudit({
      locals,
      url: new URL(
        `http://localhost/api/v1/audit?limit=2&cursor=${encodeURIComponent(firstBody.next_cursor!)}`
      )
    } as unknown as Parameters<typeof getAudit>[0]);
    const secondBody = (await second.json()) as {
      items: Array<{ id: string }>;
      next_cursor: string | null;
    };
    expect(secondBody.items).toHaveLength(1);
    expect(secondBody.items[0]!.id).not.toBe(firstBody.items[0]!.id);
  });
});
