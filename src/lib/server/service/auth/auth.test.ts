import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { sha256HexOfText } from '../../../core/ids/sha256.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import { device, session } from '../../db/schema.js';
import { SESSION_COOKIE, SESSION_TTL_MS, resolveSessionToken } from '../../auth/session.js';
import { clearSessionCookie, writeSessionCookie } from '../../auth/cookie.js';
import { LoginLockout } from '../../auth/lockout.js';
import {
  TEST_PASSWORD,
  TEST_PASSWORD_HASH,
  TEST_USER_AGENT,
  createTestPasswordVerifier,
  seedTestSession
} from '../../auth/testing.js';
import { login, logout, defaultDeviceName } from './index.js';
import type { ServiceContext } from '../context.js';

const NOW = Date.parse('2026-06-01T10:00:00.000Z');

let current: TestDatabase | undefined;

afterEach(() => {
  current?.cleanup();
  current = undefined;
});

function setup(): { db: TestDatabase; ctx: ServiceContext } {
  current = createTestDatabase(NOW);
  return {
    db: current,
    ctx: { db: current.db, now: NOW, actor: 'ui' }
  };
}

function deps(overrides: Partial<Parameters<typeof login>[2]> = {}) {
  return {
    passwordHash: TEST_PASSWORD_HASH,
    verifyPassword: createTestPasswordVerifier(),
    lockout: new LoginLockout(),
    ...overrides
  };
}

describe('web login (E 4절, F 6절)', () => {
  it('creates a device and stores only the session token hash', async () => {
    const { db, ctx } = setup();
    const result = await login(
      ctx,
      { password: TEST_PASSWORD, userAgent: TEST_USER_AGENT },
      deps()
    );

    expect(result.deviceId).toBeTruthy();
    expect(result.deviceReused).toBe(false);
    expect(result.expiresAt).toBe(NOW + SESSION_TTL_MS);

    const deviceRow = db.db.select().from(device).where(eq(device.id, result.deviceId)).get();
    expect(deviceRow?.name).toBe('기기');
    expect(deviceRow?.userAgent).toBe(TEST_USER_AGENT);
    expect(deviceRow?.revokedAt).toBeNull();

    const sessionRows = db.db.select().from(session).all();
    expect(sessionRows).toHaveLength(1);
    expect(sessionRows[0].tokenHash).not.toBe(result.sessionToken);
    expect(sessionRows[0].tokenHash).toBe(await sha256HexOfText(result.sessionToken));
    expect(sessionRows[0].expiresAt).toBe(NOW + SESSION_TTL_MS);
  });

  it('derives a readable device name from the User-Agent', () => {
    expect(defaultDeviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)')).toBe('iPhone');
    expect(defaultDeviceName('Mozilla/5.0 (Linux; Android 15)')).toBe('Android');
    expect(defaultDeviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X)')).toBe('Mac');
    expect(defaultDeviceName(null)).toBe('기기');
  });

  it('verifies at most five passwords when wrong attempts arrive in parallel', async () => {
    const { ctx } = setup();
    let verified = 0;
    const d = deps({
      verifyPassword: async () => {
        verified += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return false;
      }
    });
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, () => login(ctx, { password: 'wrong' }, d))
    );
    expect(verified).toBe(5);
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
  });

  it('locks all logins for 15 minutes after five failures', async () => {
    const { db, ctx } = setup();
    const authDeps = deps();

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await expect(
        login(ctx, { password: 'wrong', userAgent: TEST_USER_AGENT }, authDeps)
      ).rejects.toMatchObject({ code: 'unauthorized', status: 401 });
    }

    await expect(
      login(ctx, { password: 'wrong', userAgent: TEST_USER_AGENT }, authDeps)
    ).rejects.toMatchObject({ code: 'unauthorized' });

    // The lock engages after the fifth failure; the next attempt is not verified.
    await expect(
      login(ctx, { password: TEST_PASSWORD, userAgent: TEST_USER_AGENT }, authDeps)
    ).rejects.toMatchObject({ code: 'too_many_requests', status: 429 });

    await expect(
      login(
        { ...ctx, now: NOW + 15 * 60 * 1000 - 1 },
        { password: TEST_PASSWORD, userAgent: TEST_USER_AGENT },
        authDeps
      )
    ).rejects.toMatchObject({ code: 'too_many_requests' });

    const afterLock = await login(
      { ...ctx, now: NOW + 15 * 60 * 1000 + 1 },
      { password: TEST_PASSWORD, userAgent: TEST_USER_AGENT },
      authDeps
    );
    expect(afterLock.deviceId).toBeTruthy();
    expect(db.db.select().from(session).all()).toHaveLength(1);
  });

  it('reports remaining_attempts 4..0 and rejects locked attempts before verifying the password', async () => {
    const { ctx } = setup();
    let verified = 0;
    const authDeps = deps({
      verifyPassword: async () => {
        verified += 1;
        return false;
      }
    });

    for (const remaining of [4, 3, 2, 1, 0]) {
      await expect(
        login(ctx, { password: 'wrong', userAgent: TEST_USER_AGENT }, authDeps)
      ).rejects.toMatchObject({
        code: 'unauthorized',
        status: 401,
        details: {
          reason: 'invalid_credentials',
          remaining_attempts: remaining,
          locked: remaining === 0
        }
      });
    }

    // The fifth failure arms the lock; the next attempt is rejected with 429
    // before the password verifier runs.
    await expect(
      login(ctx, { password: TEST_PASSWORD, userAgent: TEST_USER_AGENT }, authDeps)
    ).rejects.toMatchObject({
      code: 'too_many_requests',
      status: 429,
      details: { retry_after_ms: expect.any(Number) }
    });
    expect(verified).toBe(5);
  });

  it('clears accumulated failures after a successful login', async () => {
    const { ctx } = setup();
    const authDeps = deps();

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await expect(
        login(ctx, { password: 'wrong', userAgent: TEST_USER_AGENT }, authDeps)
      ).rejects.toMatchObject({ code: 'unauthorized' });
    }

    await expect(
      login(ctx, { password: TEST_PASSWORD, userAgent: TEST_USER_AGENT }, authDeps)
    ).resolves.toMatchObject({ deviceReused: false });

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await expect(
        login(ctx, { password: 'wrong', userAgent: TEST_USER_AGENT }, authDeps)
      ).rejects.toMatchObject({ code: 'unauthorized' });
    }

    await expect(
      login(ctx, { password: TEST_PASSWORD, userAgent: TEST_USER_AGENT }, authDeps)
    ).resolves.toMatchObject({ deviceReused: false });
  });

  it('reuses a valid device on re-login and creates a new one after revocation', async () => {
    const { db, ctx } = setup();
    const authDeps = deps();

    const first = await login(
      ctx,
      { password: TEST_PASSWORD, userAgent: TEST_USER_AGENT },
      authDeps
    );
    const second = await login(
      ctx,
      { password: TEST_PASSWORD, deviceId: first.deviceId, userAgent: TEST_USER_AGENT },
      authDeps
    );
    expect(second.deviceId).toBe(first.deviceId);
    expect(second.deviceReused).toBe(true);
    expect(db.db.select().from(device).all()).toHaveLength(1);
    expect(db.db.select().from(session).all()).toHaveLength(2);

    db.db.update(device).set({ revokedAt: NOW }).where(eq(device.id, first.deviceId)).run();
    const third = await login(
      ctx,
      { password: TEST_PASSWORD, deviceId: first.deviceId, userAgent: TEST_USER_AGENT },
      authDeps
    );
    expect(third.deviceId).not.toBe(first.deviceId);
    expect(third.deviceReused).toBe(false);
    expect(db.db.select().from(device).all()).toHaveLength(2);
  });

  it('does not reveal whether ADMIN_PASSWORD_HASH is configured with a 401', async () => {
    const { ctx } = setup();
    await expect(
      login(ctx, { password: TEST_PASSWORD }, deps({ passwordHash: '' }))
    ).rejects.toMatchObject({ code: 'internal', status: 500 });
  });

  it('rejects a non-argon2id ADMIN_PASSWORD_HASH as unavailable without calling the verifier', async () => {
    const { ctx } = setup();
    const hash = '$argon2i$v=19$m=4096,t=1,p=1$secretformat';
    let verified = 0;
    let message = '';
    try {
      await login(
        ctx,
        { password: TEST_PASSWORD },
        deps({
          passwordHash: hash,
          verifyPassword: async () => {
            verified += 1;
            return true;
          }
        })
      );
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(verified).toBe(0);
    expect(message).toBe('Login is unavailable');
    await expect(
      login(
        ctx,
        { password: TEST_PASSWORD },
        deps({
          passwordHash: hash,
          verifyPassword: async () => {
            verified += 1;
            return true;
          }
        })
      )
    ).rejects.toMatchObject({ code: 'internal', status: 500, message: 'Login is unavailable' });
    expect(message).not.toContain(hash);
  });

  it('deletes only the session on logout', async () => {
    const { db, ctx } = setup();
    const result = await login(ctx, { password: TEST_PASSWORD }, deps());
    const sessionRow = db.db.select().from(session).get();
    if (!sessionRow) throw new Error('session missing');

    logout(ctx, sessionRow.id);
    expect(db.db.select().from(session).all()).toHaveLength(0);
    expect(db.db.select().from(device).where(eq(device.id, result.deviceId)).get()).toBeDefined();
  });
});

describe('session cookie policy (E 4절)', () => {
  it('writes HttpOnly/Secure/Lax with the 30-day expiry and clears on logout', () => {
    const calls: Array<{ name: string; value?: string; options?: Record<string, unknown> }> = [];
    const sink = {
      set(name: string, value: string, options: Record<string, unknown>) {
        calls.push({ name, value, options });
      },
      delete(name: string, options: Record<string, unknown>) {
        calls.push({ name, options });
      }
    };

    writeSessionCookie(sink, 'token', NOW + SESSION_TTL_MS);
    expect(calls[0]).toMatchObject({
      name: SESSION_COOKIE,
      value: 'token',
      options: {
        path: '/',
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        expires: new Date(NOW + SESSION_TTL_MS)
      }
    });

    clearSessionCookie(sink);
    expect(calls[1]).toEqual({ name: SESSION_COOKIE, options: { path: '/' } });
  });
});

describe('session resolution and sliding expiry (I 7절)', () => {
  it('extends expiry only after a day has passed', async () => {
    const { db } = setup();
    const seeded = await seedTestSession(db.db, { now: NOW, token: 'fixed-token' });

    const renewed = await resolveSessionToken(db.db, seeded.token, NOW + 2 * 24 * 60 * 60 * 1000);
    expect(renewed?.renewed).toBe(true);
    expect(renewed?.deviceId).toBe(seeded.deviceId);

    const row = db.db.select().from(session).where(eq(session.id, seeded.sessionId)).get();
    const renewedAt = NOW + 2 * 24 * 60 * 60 * 1000;
    expect(row?.lastSeenAt).toBe(renewedAt);
    expect(row?.expiresAt).toBe(renewedAt + SESSION_TTL_MS);

    const sameDay = await resolveSessionToken(db.db, seeded.token, renewedAt + 60_000);
    expect(sameDay?.renewed).toBe(false);
    expect(sameDay?.expiresAt).toBe(row?.expiresAt);
  });

  it('rejects an expired session and an unknown token', async () => {
    const { db } = setup();
    const seeded = await seedTestSession(db.db, {
      now: NOW,
      token: 'expired-token',
      expiresAt: NOW
    });
    await expect(resolveSessionToken(db.db, seeded.token, NOW)).resolves.toBeNull();
    await expect(resolveSessionToken(db.db, 'missing-token', NOW)).resolves.toBeNull();
  });

  it('marks a revoked device session as revoked without sliding renewal (E 4절)', async () => {
    const { db } = setup();
    const seeded = await seedTestSession(db.db, { now: NOW, token: 'revoked-token' });
    db.db.update(device).set({ revokedAt: NOW }).where(eq(device.id, seeded.deviceId)).run();

    const resolved = await resolveSessionToken(db.db, seeded.token, NOW + 2 * 24 * 60 * 60 * 1000);
    expect(resolved).toMatchObject({
      sessionId: seeded.sessionId,
      deviceId: seeded.deviceId,
      deviceRevoked: true,
      expiresAt: seeded.expiresAt,
      renewed: false
    });
  });
});
