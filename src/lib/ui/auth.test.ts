import { describe, expect, it } from 'vitest';
import { loginRequestSchema } from '../shared/schema/auth.js';
import {
  createHttpLoginTransport,
  formatLockTime,
  loginErrorMessage,
  loginLockState,
  lockNoticeMessage
} from './auth.js';

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

describe('login transport contract', () => {
  it('sends request bodies accepted by the server schema with and without a stored device id', async () => {
    const bodies: unknown[] = [];
    const transport = createHttpLoginTransport((async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return response(200, { device_id: 'device-new' });
    }) as typeof fetch);

    await transport.login({ password: 'pw', deviceId: null });
    await transport.login({ password: 'pw', deviceId: 'device-old' });

    expect(bodies).toEqual([{ password: 'pw' }, { password: 'pw', device_id: 'device-old' }]);
    for (const body of bodies) {
      expect(loginRequestSchema.safeParse(body).success).toBe(true);
    }
    expect(loginRequestSchema.safeParse({ password: 'pw', device_id: null }).success).toBe(false);
  });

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
        error: {
          code: 'unauthorized',
          message: 'Invalid password',
          details: { locked: false, remaining_attempts: 4 }
        }
      })) as typeof fetch);
    const rejectOutcome = await rejected.login({ password: 'pw', deviceId: null });
    expect(rejectOutcome).toEqual({
      ok: false,
      code: 'unauthorized',
      message: 'Invalid password',
      remainingAttempts: 4,
      offline: false
    });

    // The fifth failure: 401 with details.locked and a retry window.
    const before = Date.now();
    const fifth = createHttpLoginTransport((async () =>
      response(401, {
        error: {
          code: 'unauthorized',
          message: 'Invalid password',
          details: { locked: true, retry_after_ms: 15 * 60 * 1000, remaining_attempts: 0 }
        }
      })) as typeof fetch);
    const lockOutcome = await fifth.login({ password: 'pw', deviceId: null });
    if (lockOutcome.ok) throw new Error('expected a locked outcome');
    expect(lockOutcome.lockedUntil).toBeGreaterThanOrEqual(before + 15 * 60 * 1000);
    expect(loginErrorMessage(lockOutcome)).toBe(lockNoticeMessage(lockOutcome.lockedUntil!));
    expect(loginErrorMessage(lockOutcome)).not.toContain('Invalid password');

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
    expect(loginErrorMessage(retryOutcome)).toBe(lockNoticeMessage(retryOutcome.lockedUntil!));
    expect(loginErrorMessage(retryOutcome)).not.toContain('Too many login attempts');
  });

  it('maps login failures to Korean copy without exposing server English messages', () => {
    const now = new Date(2026, 0, 1, 14, 32, 0).getTime();
    const wrongWithRemaining = loginErrorMessage(
      {
        ok: false,
        code: 'unauthorized',
        message: 'Invalid password',
        remainingAttempts: 2,
        offline: false
      },
      now
    );
    expect(wrongWithRemaining).toBe(
      '비밀번호가 올바르지 않습니다. 2회 더 실패하면 15분 동안 로그인할 수 없습니다.'
    );
    expect(wrongWithRemaining).not.toContain('Invalid password');

    const wrongWithoutRemaining = loginErrorMessage(
      { ok: false, code: 'unauthorized', message: 'Invalid password', offline: false },
      now
    );
    expect(wrongWithoutRemaining).toBe('비밀번호가 올바르지 않습니다.');

    const validation = loginErrorMessage(
      {
        ok: false,
        code: 'invalid_input',
        message: 'Request validation failed',
        offline: false
      },
      now
    );
    expect(validation).toBe('비밀번호를 입력하세요.');
    expect(validation).not.toContain('Request validation failed');

    const internal = loginErrorMessage(
      { ok: false, code: 'internal', message: 'Internal server error', offline: false },
      now
    );
    expect(internal).toBe('로그인하지 못했습니다.');
    expect(internal).not.toContain('Internal server error');

    const lockedUntil = new Date(2026, 0, 1, 14, 47, 0).getTime();
    expect(lockNoticeMessage(lockedUntil)).toBe(
      `5회 연속 실패했습니다. ${formatLockTime(lockedUntil)} 이후 다시 시도할 수 있습니다.`
    );
    expect(loginErrorMessage({ ok: false, message: '', lockedUntil, offline: false }, now)).toBe(
      `5회 연속 실패했습니다. ${formatLockTime(lockedUntil)} 이후 다시 시도할 수 있습니다.`
    );
  });

  it('resolves locked input and button states against an injected clock', () => {
    const lockedUntil = new Date(2026, 0, 1, 14, 47, 0).getTime();

    const start = loginLockState(lockedUntil, lockedUntil - 15 * 60_000);
    expect(start).toEqual({
      locked: true,
      inputDisabled: true,
      buttonDisabled: true,
      placeholder: '비밀번호 입력 잠김',
      notice: `5회 연속 실패했습니다. ${formatLockTime(lockedUntil)} 이후 다시 시도할 수 있습니다.`,
      buttonLabel: '15분 뒤 다시 시도'
    });

    const middle = loginLockState(lockedUntil, lockedUntil - 14 * 60_000 - 30_000);
    expect(middle.locked).toBe(true);
    expect(middle.buttonLabel).toBe('14분 뒤 다시 시도');

    const underOneMinute = loginLockState(lockedUntil, lockedUntil - 30_000);
    expect(underOneMinute.buttonLabel).toBe('1분 뒤 다시 시도');

    const released = loginLockState(lockedUntil, lockedUntil);
    expect(released).toEqual({
      locked: false,
      inputDisabled: false,
      buttonDisabled: false,
      placeholder: undefined,
      notice: '',
      buttonLabel: '로그인'
    });
    expect(loginLockState(null, lockedUntil).locked).toBe(false);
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
