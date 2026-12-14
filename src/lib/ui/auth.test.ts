import { describe, expect, it } from 'vitest';
import { createHttpLoginTransport, loginErrorMessage } from './auth.js';

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

describe('login transport contract', () => {
  it('returns the server device id on success', async () => {
    const transport = createHttpLoginTransport((async () =>
      response(200, { device_id: 'device-new', redirect_to: '/study/x' })) as typeof fetch);
    await expect(transport.login({ password: 'pw', deviceId: 'old' })).resolves.toEqual({
      ok: true,
      deviceId: 'device-new',
      redirectTo: '/study/x'
    });
  });

  it('parses the E 2절 envelope: message, locked flag and retry window', async () => {
    // A plain rejection (401 before the fifth failure): no lock.
    const rejected = createHttpLoginTransport((async () =>
      response(401, {
        error: { code: 'unauthorized', message: 'Invalid password', details: { locked: false } }
      })) as typeof fetch);
    const rejectOutcome = await rejected.login({ password: 'pw', deviceId: null });
    expect(rejectOutcome).toEqual({
      ok: false,
      message: 'Invalid password',
      offline: false
    });

    // The fifth failure: 401 with details.locked and a retry window.
    const before = Date.now();
    const fifth = createHttpLoginTransport((async () =>
      response(401, {
        error: {
          code: 'unauthorized',
          message: 'Invalid password',
          details: { locked: true, retry_after_ms: 15 * 60 * 1000 }
        }
      })) as typeof fetch);
    const lockOutcome = await fifth.login({ password: 'pw', deviceId: null });
    if (lockOutcome.ok) throw new Error('expected a locked outcome');
    expect(lockOutcome.lockedUntil).toBeGreaterThanOrEqual(before + 15 * 60 * 1000);
    expect(loginErrorMessage(lockOutcome)).toContain('15분');

    // Later attempts while locked: 429 with details.retry_after_ms.
    const retry = createHttpLoginTransport((async () =>
      response(429, {
        error: {
          code: 'too_many_requests',
          message: 'Too many login attempts',
          details: { retry_after_ms: 60_000 }
        }
      })) as typeof fetch);
    const retryOutcome = await retry.login({ password: 'pw', deviceId: null });
    if (retryOutcome.ok) throw new Error('expected a locked outcome');
    expect(retryOutcome.message).toBe('Too many login attempts');
    expect(retryOutcome.lockedUntil).toBeGreaterThan(Date.now());
    expect(loginErrorMessage(retryOutcome)).toContain('15분');
  });

  it('falls back to a default message when the envelope is missing', async () => {
    const transport = createHttpLoginTransport((async () => response(401, {})) as typeof fetch);
    const outcome = await transport.login({ password: 'pw', deviceId: null });
    expect(outcome).toEqual({ ok: false, message: '로그인하지 못했습니다.', offline: false });
  });

  it('reports network failures with the offline flag', async () => {
    const transport = createHttpLoginTransport((async () => {
      throw new Error('down');
    }) as typeof fetch);
    const outcome = await transport.login({ password: 'pw', deviceId: null });
    expect(outcome).toEqual({
      ok: false,
      message: '서버에 연결할 수 없습니다.',
      offline: true
    });
  });
});
