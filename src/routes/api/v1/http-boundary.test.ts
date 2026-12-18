import http from 'node:http';
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getRequest, setResponse } from '@sveltejs/kit/node';

vi.mock('$app/env/private', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  return {
    DATA_DIR: mkdtempSync(join(tmpdir(), 'dims-http-boundary-')),
    ADMIN_PASSWORD_HASH: ''
  };
});

vi.mock('#lib/server/db/index.js', () => ({
  // Every request in this file exceeds a body limit before any DB access.
  getDb: () => ({})
}));

import { DATA_DIR } from '$app/env/private';
import { POST as postLogin } from './auth/login/+server.js';
import { POST as postImport } from './imports/+server.js';
import { POST as postPreview } from './imports/[id]/preview/+server.js';
import { POST as postRun } from './imports/[id]/run/+server.js';
import { POST as postMcpToken } from './mcp-tokens/+server.js';
import { POST as postMedia } from './media/+server.js';
import { POST as postPush } from './sync/push/+server.js';

const BODY_SIZE_LIMIT = 25 * 1024 * 1024;
const IMPORT_MAX_BYTES = 10 * 1024 * 1024;
const MEDIA_MAX_BYTES = 20 * 1024 * 1024;
const SHA = 'a'.repeat(64);

interface TestEvent {
  request: Request;
  url: URL;
  locals: App.Locals;
  params: Record<string, string>;
  cookies: {
    get: (name: string) => string | undefined;
    set: (name: string, value: string, options: unknown) => void;
    delete: (name: string, options: unknown) => void;
  };
  platform: { req: http.IncomingMessage };
}

type RouteHandler = (event: TestEvent) => Promise<Response> | Response;

const routes: Record<string, RouteHandler> = {
  '/api/v1/auth/login': (event) => postLogin(event as unknown as Parameters<typeof postLogin>[0]),
  '/api/v1/imports': (event) => postImport(event as unknown as Parameters<typeof postImport>[0]),
  '/api/v1/imports/job-1/preview': (event) =>
    postPreview(event as unknown as Parameters<typeof postPreview>[0]),
  '/api/v1/imports/job-1/run': (event) =>
    postRun(event as unknown as Parameters<typeof postRun>[0]),
  '/api/v1/mcp-tokens': (event) =>
    postMcpToken(event as unknown as Parameters<typeof postMcpToken>[0]),
  '/api/v1/media': (event) => postMedia(event as unknown as Parameters<typeof postMedia>[0]),
  '/api/v1/sync/push': (event) => postPush(event as unknown as Parameters<typeof postPush>[0]),
  '/healthz': () => Response.json({ ok: true })
};

let server: http.Server;
let port: number;

beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    try {
      const request = getRequest({
        request: req,
        response: res,
        base: 'http://127.0.0.1',
        bodySizeLimit: BODY_SIZE_LIMIT
      });
      const url = new URL(request.url);
      const handler = routes[url.pathname];
      if (!handler) {
        res.writeHead(404);
        res.end();
        return;
      }
      const event: TestEvent = {
        request,
        url,
        locals: { sessionId: 'session-1', deviceId: 'device-1', deviceRevoked: false },
        params: url.pathname.includes('/imports/job-1/') ? { id: 'job-1' } : {},
        cookies: {
          get: () => undefined,
          set: () => undefined,
          delete: () => undefined
        },
        platform: { req }
      };
      setResponse(res, await handler(event));
    } catch {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('Internal Server Error');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server address missing');
  port = address.port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(DATA_DIR, { recursive: true, force: true });
});

interface RawOptions {
  headers?: Record<string, string>;
  chunked?: boolean;
  bodyBytes: number;
}

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
}

function sendRaw(path: string, options: RawOptions): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (!options.chunked) headers['content-length'] = String(options.bodyBytes);
    let settled = false;
    const finish = (error: unknown, value?: RawResponse): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error !== undefined) reject(error);
      else resolve(value!);
    };
    const fail = (error: unknown): void => finish(error);
    const timer = setTimeout(() => fail(new Error(`request to ${path} timed out`)), 15_000);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', fail);
        res.on('aborted', () => fail(new Error(`response to ${path} aborted`)));
        res.on('close', () => {
          if (!res.complete) fail(new Error(`response to ${path} closed before completion`));
        });
        res.on('end', () => {
          const value: RawResponse = {
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8')
          };
          finish(undefined, value);
          req.destroy();
        });
      }
    );
    req.on('error', fail);

    const chunk = Buffer.alloc(Math.min(512 * 1024, options.bodyBytes), 0x61);
    let sent = 0;
    const writeMore = (): void => {
      while (sent < options.bodyBytes) {
        const remaining = options.bodyBytes - sent;
        const piece = remaining >= chunk.length ? chunk : chunk.subarray(0, remaining);
        sent += piece.length;
        if (!req.write(piece)) {
          req.once('drain', writeMore);
          return;
        }
      }
      req.end();
    };
    writeMore();
  });
}

async function expectPayloadTooLarge(response: RawResponse, label: string): Promise<void> {
  expect(response.status, `${label}: ${response.text}`).toBe(413);
  expect(response.headers['content-type'], label).toContain('application/json');
  expect(response.headers['cache-control'], label).toBe('no-store');
  const parsed = JSON.parse(response.text) as { error?: { code?: string; message?: string } };
  expect(parsed.error?.code, label).toBe('payload_too_large');
}

describe('HTTP body limit boundary responses (D 5절, E 2절)', () => {
  it('import 10MB+1 returns 413 JSON for Content-Length and chunked uploads', async () => {
    const length = await sendRaw('/api/v1/imports?filename=big.csv', {
      headers: { 'content-type': 'text/csv' },
      bodyBytes: IMPORT_MAX_BYTES + 1
    });
    await expectPayloadTooLarge(length, 'import Content-Length');

    const chunked = await sendRaw('/api/v1/imports?filename=big.csv', {
      headers: { 'content-type': 'text/csv' },
      chunked: true,
      bodyBytes: IMPORT_MAX_BYTES + 1
    });
    await expectPayloadTooLarge(chunked, 'import chunked');
  }, 60_000);

  it('media 20MB+1 returns 413 JSON for Content-Length and chunked uploads', async () => {
    const length = await sendRaw(`/api/v1/media?sha256=${SHA}`, {
      headers: { 'content-type': 'application/octet-stream' },
      bodyBytes: MEDIA_MAX_BYTES + 1
    });
    await expectPayloadTooLarge(length, 'media Content-Length');

    const chunked = await sendRaw(`/api/v1/media?sha256=${SHA}`, {
      headers: { 'content-type': 'application/octet-stream' },
      chunked: true,
      bodyBytes: MEDIA_MAX_BYTES + 1
    });
    await expectPayloadTooLarge(chunked, 'media chunked');
  }, 60_000);

  it('import, media and sync push over BODY_SIZE_LIMIT return 413 JSON', async () => {
    const over = BODY_SIZE_LIMIT + 1024 * 1024;
    await expectPayloadTooLarge(
      await sendRaw('/api/v1/imports?filename=big.csv', {
        headers: { 'content-type': 'text/csv' },
        bodyBytes: over
      }),
      'import 26MB Content-Length'
    );
    await expectPayloadTooLarge(
      await sendRaw('/api/v1/imports?filename=big.csv', {
        headers: { 'content-type': 'text/csv' },
        chunked: true,
        bodyBytes: over
      }),
      'import 26MB chunked'
    );
    await expectPayloadTooLarge(
      await sendRaw(`/api/v1/media?sha256=${SHA}`, {
        headers: { 'content-type': 'application/octet-stream' },
        bodyBytes: over
      }),
      'media 26MB Content-Length'
    );
    await expectPayloadTooLarge(
      await sendRaw('/api/v1/sync/push', {
        headers: { 'content-type': 'application/json' },
        bodyBytes: over
      }),
      'sync push 26MB'
    );
  }, 60_000);

  it('JSON routes map adapter BODY_SIZE_LIMIT 413 instead of 400', async () => {
    const over = BODY_SIZE_LIMIT + 1024 * 1024;
    for (const path of [
      '/api/v1/auth/login',
      '/api/v1/mcp-tokens',
      '/api/v1/imports/job-1/preview',
      '/api/v1/imports/job-1/run'
    ]) {
      const response = await sendRaw(path, {
        headers: { 'content-type': 'application/json' },
        bodyBytes: over
      });
      await expectPayloadTooLarge(response, path);
    }
  }, 60_000);

  it('keeps the server responsive after rejected uploads', async () => {
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });
  });
});
