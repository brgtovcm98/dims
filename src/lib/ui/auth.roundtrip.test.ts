/**
 * Real-server login round trip (E 2절, E 4절): the real `login` service with a
 * real argon2id hash produces the real `DomainError` → `toErrorResponse`
 * envelope, and the P01 transport parses that envelope the way the browser
 * will. Only the HTTP socket is replaced by the produced `Response`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import argon2 from 'argon2';
import { createTestDatabase, type TestDatabase } from '../server/db/testing.js';
import { login } from '../server/service/auth/index.js';
import { LoginLockout } from '../server/auth/lockout.js';
import { toErrorResponse } from '../server/http/errors.js';
import { createHttpLoginTransport } from './auth.js';

const NOW = 1_700_000_000_000;
const PASSWORD = 'dims-roundtrip-password';

let current: TestDatabase | undefined;

afterEach(() => {
  current?.cleanup();
  current = undefined;
});

/** Calls the real service and converts failures with the real route mapper. */
async function callRealLogin(
  password: string,
  hash: string,
  lockout: LoginLockout
): Promise<Response> {
  try {
    await login(
      { db: current!.db, now: NOW, actor: 'ui' },
      { password, deviceId: null, userAgent: 'roundtrip' },
      {
        passwordHash: hash,
        // `PasswordVerifier` is (password, hash); argon2.verify is (hash, password).
        verifyPassword: (candidate, stored) => argon2.verify(stored, candidate),
        lockout
      }
    );
    return Response.json({ device_id: 'device-1' });
  } catch (error) {
    return toErrorResponse(error);
  }
}

describe('login transport against the real server pipeline', () => {
  it('parses the real 401/429 envelopes produced by the login service', async () => {
    current = createTestDatabase(NOW);
    const hash = await argon2.hash(PASSWORD);
    const lockout = new LoginLockout();

    // A wrong password: 401, message from the server, no lock yet.
    const wrong = await callRealLogin('wrong-password', hash, lockout);
    expect(wrong.status).toBe(401);
    const wrongBody = (await wrong.clone().json()) as {
      error: { details: { remaining_attempts: number; locked: boolean } };
    };
    expect(wrongBody.error.details).toMatchObject({ remaining_attempts: 4, locked: false });
    const wrongOutcome = await createHttpLoginTransport((async () => wrong) as typeof fetch).login({
      password: 'wrong-password',
      deviceId: null
    });
    expect(wrongOutcome).toEqual({
      ok: false,
      code: 'unauthorized',
      message: 'Invalid password',
      remainingAttempts: 4,
      offline: false
    });
    expect(wrongOutcome.ok === false && wrongOutcome.lockedUntil).toBeUndefined();

    // Fill the failure window up to the threshold, then check the fifth and
    // sixth answers through the real envelope.
    for (let index = 0; index < 3; index += 1) {
      await callRealLogin('wrong-password', hash, lockout);
    }

    const fifth = await callRealLogin('wrong-password', hash, lockout);
    expect(fifth.status).toBe(401);
    const fifthBody = (await fifth.clone().json()) as {
      error: { details: { locked: boolean; remaining_attempts: number } };
    };
    expect(fifthBody.error.details).toMatchObject({ locked: true, remaining_attempts: 0 });
    const fifthOutcome = await createHttpLoginTransport((async () => fifth) as typeof fetch).login({
      password: 'wrong-password',
      deviceId: null
    });
    expect(fifthOutcome.ok).toBe(false);
    expect(fifthOutcome.ok === false && fifthOutcome.lockedUntil).toBeGreaterThan(Date.now());

    const sixth = await callRealLogin('wrong-password', hash, lockout);
    expect(sixth.status).toBe(429);
    const sixthOutcome = await createHttpLoginTransport((async () => sixth) as typeof fetch).login({
      password: 'wrong-password',
      deviceId: null
    });
    expect(sixthOutcome.ok).toBe(false);
    expect(sixthOutcome.ok === false && sixthOutcome.lockedUntil).toBeGreaterThan(NOW);
  });

  it('accepts the correct password through the real argon2id verification', async () => {
    current = createTestDatabase(NOW);
    const hash = await argon2.hash(PASSWORD);
    const lockout = new LoginLockout();

    const ok = await callRealLogin(PASSWORD, hash, lockout);
    expect(ok.status).toBe(200);
    const outcome = await createHttpLoginTransport((async () => ok) as typeof fetch).login({
      password: PASSWORD,
      deviceId: null
    });
    expect(outcome.ok).toBe(true);
  });
});
