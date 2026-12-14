import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '#lib/server/db/testing.js';
import { device, session } from '#lib/server/db/schema.js';
import { seedTestSession } from '#lib/server/auth/testing.js';

const state = vi.hoisted(() => ({
  db: null as TestDatabase['db'] | null
}));

vi.mock('#lib/server/db/index.js', () => ({
  getDb: () => {
    if (!state.db) throw new Error('test database not ready');
    return state.db;
  }
}));

import { POST as postLogout } from './+server.js';

const NOW = Date.parse('2026-06-03T10:00:00.000Z');

let current: TestDatabase | undefined;

beforeEach(() => {
  current = createTestDatabase(NOW);
  state.db = current.db;
});

afterEach(() => {
  state.db = null;
  current?.cleanup();
  current = undefined;
});

function logoutEvent(
  locals: App.Locals,
  cookies: { delete: (name: string, options: unknown) => void }
) {
  return { locals, cookies } as unknown as Parameters<typeof postLogout>[0];
}

describe('POST /api/v1/auth/logout (E 1절, H P07)', () => {
  it('deletes the server session, keeps the device and clears the cookie', async () => {
    const seeded = await seedTestSession(current!.db, {
      now: NOW,
      deviceId: 'device-a',
      token: 'token-a',
      name: 'Phone'
    });
    const deletions: Array<{ name: string; options: unknown }> = [];
    const response = await postLogout(
      logoutEvent(
        { sessionId: seeded.sessionId, deviceId: 'device-a', deviceRevoked: false },
        { delete: (name, options) => deletions.push({ name, options }) }
      )
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(current!.db.select().from(session).all()).toEqual([]);
    expect(current!.db.select().from(device).where(eq(device.id, 'device-a')).get()).toBeDefined();
    expect(deletions).toEqual([{ name: 'dims_session', options: { path: '/' } }]);
  });

  it('answers 401 without a session and 403 for a revoked device', async () => {
    const deletions: unknown[] = [];
    const cookies = { delete: (...args: unknown[]) => deletions.push(args) };

    const unauthorized = await postLogout(logoutEvent({}, cookies));
    expect(unauthorized.status).toBe(401);

    const revoked = await postLogout(
      logoutEvent({ sessionId: 'session-1', deviceId: 'device-a', deviceRevoked: true }, cookies)
    );
    expect(revoked.status).toBe(403);
    expect(deletions).toEqual([]);
    expect(current!.db.select().from(session).all()).toEqual([]);
  });
});
