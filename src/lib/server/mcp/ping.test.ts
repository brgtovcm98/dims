import { afterEach, describe, expect, it } from 'vitest';
import { sha256HexOfText } from '../../core/ids/sha256.js';
import { apiToken } from '../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../db/testing.js';
import { createBearerVerifier } from './auth.js';
import { createDimsMcpHandler } from './handler.js';

const NOW = 1_700_000_000_000;
const TOKEN = 'm0-local-test-token';

let current: TestDatabase | undefined;

afterEach(() => {
  current?.cleanup();
  current = undefined;
});

interface JsonRpcResponse {
  jsonrpc: string;
  id: number;
  result?: {
    tools?: Array<{ name: string; inputSchema?: unknown }>;
    content?: Array<{ type: string; text?: string }>;
  };
  error?: { code: number; message: string };
}

async function parse(response: Response): Promise<JsonRpcResponse> {
  const text = await response.text();
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('text/event-stream')) {
    const data = text
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).trim())
      .at(-1);
    return JSON.parse(data ?? '{}') as JsonRpcResponse;
  }
  return JSON.parse(text) as JsonRpcResponse;
}

function request(body: unknown, bearer?: string): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream'
  };
  if (bearer) {
    headers.authorization = `Bearer ${bearer}`;
  }
  return new Request('http://localhost/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
}

async function setup(options: { revoked?: boolean; expiresAt?: number } = {}) {
  current = createTestDatabase(NOW);
  current.db
    .insert(apiToken)
    .values({
      id: 'token-1',
      name: 'M0 test token',
      tokenHash: await sha256HexOfText(TOKEN),
      scopes: ['read'],
      createdAt: NOW,
      expiresAt: options.expiresAt ?? null,
      lastUsedAt: null,
      revokedAt: options.revoked ? NOW : null
    })
    .run();

  return createDimsMcpHandler({
    verifyToken: createBearerVerifier(current.db, () => NOW)
  });
}

describe('MCP ping', () => {
  it('rejects requests without a Bearer token', async () => {
    const handler = await setup();
    const response = await handler(
      request({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    );
    expect(response.status).toBe(401);
  });

  it('rejects revoked and expired tokens', async () => {
    const revoked = await setup({ revoked: true });
    expect(
      (await revoked(request({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, TOKEN)))
        .status
    ).toBe(401);

    current?.cleanup();
    const expired = await setup({ expiresAt: NOW - 1 });
    expect(
      (await expired(request({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, TOKEN)))
        .status
    ).toBe(401);
  });

  it('lists the ping tool for a valid token', async () => {
    const handler = await setup();
    const response = await handler(
      request({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, TOKEN)
    );
    expect(response.status).toBe(200);

    const body = await parse(response);
    const names = body.result?.tools?.map((tool) => tool.name) ?? [];
    expect(names).toContain('ping');
  });

  it('calls ping and returns pong', async () => {
    const handler = await setup();
    const response = await handler(
      request(
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'ping', arguments: {} }
        },
        TOKEN
      )
    );
    expect(response.status).toBe(200);

    const body = await parse(response);
    expect(body.error).toBeUndefined();
    expect(body.result?.content?.[0]?.text).toBe('pong');
  });
});
