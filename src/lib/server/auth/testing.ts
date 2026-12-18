/**
 * Test-only auth fixtures for service and E2E tests (M3 Wave 1).
 *
 * Nothing here is imported by production routes. E2E can open the temporary
 * `DATA_DIR/srs.db` after the server starts and call `seedTestSession`, then
 * attach `testSessionCookie(token)` to the browser context. No real password is
 * stored; `createTestPasswordVerifier` is an injected seam for service tests.
 */
import { eq } from 'drizzle-orm';
import { sha256HexOfText } from '../../core/ids/sha256.js';
import { uuidv7 } from '../../core/ids/uuidv7.js';
import type { AppDatabase } from '../db/client.js';
import { device, session } from '../db/schema.js';
import type { PasswordVerifier } from './password.js';
import { SESSION_COOKIE, SESSION_TTL_MS } from './session.js';

export const TEST_PASSWORD = 'dims-test-password';
export const TEST_PASSWORD_HASH = '$argon2id$test-only-hash';
export const TEST_USER_AGENT = 'Dims Test Browser';

/** Constant-time comparison is irrelevant for this injected test seam. */
export function createTestPasswordVerifier(expected = TEST_PASSWORD): PasswordVerifier {
  return async (password) => password === expected;
}

export interface TestSessionInput {
  deviceId?: string;
  now?: number;
  token?: string;
  name?: string;
  userAgent?: string | null;
  revokedAt?: number | null;
  expiresAt?: number;
}

export interface TestSession {
  token: string;
  sessionId: string;
  deviceId: string;
  expiresAt: number;
}

export async function seedTestSession(
  db: AppDatabase,
  input: TestSessionInput = {}
): Promise<TestSession> {
  const now = input.now ?? Date.now();
  const token = input.token ?? `dims-test-${uuidv7(now)}`;
  const tokenHash = await sha256HexOfText(token);
  const expiresAt = input.expiresAt ?? now + SESSION_TTL_MS;
  const deviceId = input.deviceId ?? uuidv7(now);
  const sessionId = uuidv7(now);

  db.transaction((tx) => {
    const existing = tx.select().from(device).where(eq(device.id, deviceId)).get();
    if (!existing) {
      tx.insert(device)
        .values({
          id: deviceId,
          name: input.name ?? 'Test device',
          userAgent: input.userAgent ?? TEST_USER_AGENT,
          lastSyncAt: null,
          lastServerSeq: 0,
          lastAppliedSeq: 0,
          clockOffsetMs: 0,
          revokedAt: input.revokedAt ?? null
        })
        .run();
    }

    tx.insert(session)
      .values({
        id: sessionId,
        tokenHash,
        deviceId,
        createdAt: now,
        expiresAt,
        lastSeenAt: now
      })
      .run();
  });

  return { token, sessionId, deviceId, expiresAt };
}

/** Shape accepted by Playwright `context.addCookies` for the session cookie. */
export function testSessionCookie(token: string) {
  return {
    name: SESSION_COOKIE,
    value: token,
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'Lax' as const
  };
}
