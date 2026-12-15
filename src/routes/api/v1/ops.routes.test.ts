import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '#lib/server/db/testing.js';

const state = vi.hoisted(() => ({
  db: null as TestDatabase['db'] | null
}));

vi.mock('#lib/server/db/index.js', () => ({
  getDb: () => {
    if (!state.db) throw new Error('test database not ready');
    return state.db;
  }
}));

import { GET as getExport } from './export/+server.js';
import { GET as getOpsStatus } from './ops/status/+server.js';

type ExportEvent = Parameters<typeof getExport>[0];
type StatusEvent = Parameters<typeof getOpsStatus>[0];

let current: TestDatabase | undefined;

afterEach(() => {
  state.db = null;
  current?.cleanup();
  current = undefined;
});

function event(locals: App.Locals, path: string): ExportEvent & StatusEvent {
  return {
    locals,
    url: new URL(`http://localhost${path}`)
  } as unknown as ExportEvent & StatusEvent;
}

describe('ops status and export route guards (E 1·2절)', () => {
  it('answers 401 without a session on both routes', async () => {
    const unauthorized = event({}, '/api/v1/export');
    for (const response of [await getOpsStatus(unauthorized), await getExport(unauthorized)]) {
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: { code: 'unauthorized', message: 'A session is required' }
      });
    }
  });

  it('answers 403 for a revoked device on both routes', async () => {
    const revoked = event(
      { sessionId: 's1', deviceId: 'd1', deviceRevoked: true },
      '/api/v1/export'
    );
    for (const response of [await getOpsStatus(revoked), await getExport(revoked)]) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        error: { code: 'forbidden', message: 'This device was revoked' }
      });
    }
  });

  it('streams export with attachment headers and no-store cache', async () => {
    current = createTestDatabase(Date.parse('2026-07-01T00:00:00Z'));
    state.db = current.db;
    const response = await getExport(
      event({ sessionId: 's1', deviceId: 'd1', deviceRevoked: false }, '/api/v1/export')
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="dims-export.json"'
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = (await response.json()) as { format: string; format_version: number };
    expect(body.format).toBe('dims-export');
    expect(body.format_version).toBe(1);
  });
});
