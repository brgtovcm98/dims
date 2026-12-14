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

  it('maps lockout and failure responses', async () => {
    const locked = createHttpLoginTransport((async () =>
      response(429, { error: 'locked', locked_until: 123 })) as typeof fetch);
    const lockOutcome = await locked.login({ password: 'pw', deviceId: null });
    expect(lockOutcome.ok).toBe(false);
    expect(loginErrorMessage(lockOutcome)).toContain('15분');

    const rejected = createHttpLoginTransport((async () =>
      response(401, { error: 'wrong password' })) as typeof fetch);
    await expect(rejected.login({ password: 'pw', deviceId: null })).resolves.toEqual({
      ok: false,
      message: 'wrong password'
    });
  });

  it('reports network failures', async () => {
    const transport = createHttpLoginTransport((async () => {
      throw new Error('down');
    }) as typeof fetch);
    const outcome = await transport.login({ password: 'pw', deviceId: null });
    expect(outcome).toEqual({ ok: false, message: '서버에 연결할 수 없습니다.' });
  });
});
