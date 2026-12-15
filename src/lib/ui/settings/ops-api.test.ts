import { describe, expect, it, vi } from 'vitest';
import { createHttpOpsApi, opsApiErrorMessage, parseOpsStatus } from './ops-api.js';

const SAMPLE = {
  last_backup_at: 1_700_000_000_000,
  last_backup_size_bytes: 4096,
  last_backup_attempt_at: 1_700_000_000_100,
  last_backup_error_at: null,
  last_purge_at: 1_700_000_000_200,
  last_purge_error_at: null,
  usage_bytes: { db: 100, media: 200, backups: 300 }
};

describe('ops status API client (E 2절, G 3·5절)', () => {
  it('parses every documented status field and ignores missing ones defensively', () => {
    expect(parseOpsStatus(SAMPLE)).toEqual(SAMPLE);
    expect(parseOpsStatus({})).toEqual({
      last_backup_at: null,
      last_backup_size_bytes: null,
      last_backup_attempt_at: null,
      last_backup_error_at: null,
      last_purge_at: null,
      last_purge_error_at: null,
      usage_bytes: { db: 0, media: 0, backups: 0 }
    });
  });

  it('reads GET /api/v1/ops/status with the session cookie only', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify(SAMPLE), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
    );
    const api = createHttpOpsApi(fetchImpl as unknown as typeof fetch);
    const outcome = await api.status();
    expect(outcome).toEqual({ ok: true, data: SAMPLE });
    expect(fetchImpl).toHaveBeenCalledWith('/api/v1/ops/status', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { accept: 'application/json' }
    });
  });

  it('maps auth failures, server failures and network errors to Korean copy', async () => {
    for (const [status, authRequired] of [
      [401, true],
      [403, true],
      [500, false]
    ] as const) {
      const api = createHttpOpsApi(
        vi.fn(async () => new Response('{}', { status })) as unknown as typeof fetch
      );
      const outcome = await api.status();
      expect(outcome).toMatchObject({ ok: false, offline: false, status, authRequired });
      expect(outcome.ok ? '' : outcome.message).toMatch(/[가-힣]/);
    }
    const offline = createHttpOpsApi(
      vi.fn(async () => {
        throw new Error('network down');
      }) as unknown as typeof fetch
    );
    expect(await offline.status()).toMatchObject({ ok: false, offline: true, authRequired: false });
    expect(opsApiErrorMessage(401)).toBe('다시 로그인해 주세요.');
  });
});
