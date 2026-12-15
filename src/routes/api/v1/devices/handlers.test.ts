import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '#lib/server/db/testing.js';
import { auditLog, device } from '#lib/server/db/schema.js';
import { seedTestSession } from '#lib/server/auth/testing.js';
import { resolveSessionToken } from '#lib/server/auth/session.js';

const state = vi.hoisted(() => ({
  db: null as TestDatabase['db'] | null
}));

vi.mock('#lib/server/db/index.js', () => ({
  getDb: () => {
    if (!state.db) throw new Error('test database not ready');
    return state.db;
  }
}));

import { GET as getDevices } from './+server.js';
import { POST as postRevoke } from './[id]/revoke/+server.js';

const NOW = Date.parse('2026-06-03T10:00:00.000Z');

let current: TestDatabase | undefined;

beforeEach(async () => {
  current = createTestDatabase(NOW);
  state.db = current.db;
  await seedTestSession(current.db, {
    now: NOW,
    deviceId: 'device-a',
    token: 'token-a',
    name: 'Phone'
  });
  await seedTestSession(current.db, {
    now: NOW,
    deviceId: 'device-b',
    token: 'token-b',
    name: 'Laptop'
  });
});

afterEach(() => {
  state.db = null;
  current?.cleanup();
  current = undefined;
});

describe('device API handlers (E 1절, H P07 기기 섹션)', () => {
  it('lists devices with the requesting device marked current first', async () => {
    current!.db
      .update(device)
      .set({ lastSyncAt: NOW - 1_000 })
      .where(eq(device.id, 'device-b'))
      .run();

    const response = await getDevices({
      locals: { sessionId: 'session-a', deviceId: 'device-a', deviceRevoked: false },
      url: new URL('http://localhost/api/v1/devices')
    } as unknown as Parameters<typeof getDevices>[0]);

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      devices: Array<{
        id: string;
        name: string;
        lastSyncAt: number | null;
        revokedAt: number | null;
        current: boolean;
      }>;
    };
    expect(body.devices.map((item) => item.id)).toEqual(['device-a', 'device-b']);
    expect(body.devices[0]).toMatchObject({
      id: 'device-a',
      name: 'Phone',
      lastSyncAt: null,
      revokedAt: null,
      current: true
    });
    expect(body.devices[1]).toMatchObject({
      id: 'device-b',
      name: 'Laptop',
      lastSyncAt: NOW - 1_000,
      revokedAt: null,
      current: false
    });
  });

  it('revokes immediately (audit once), rejects that device and keeps its session', async () => {
    const response = await postRevoke({
      locals: { sessionId: 'session-a', deviceId: 'device-a', deviceRevoked: false },
      params: { id: 'device-b' },
      url: new URL('http://localhost/api/v1/devices/device-b/revoke')
    } as unknown as Parameters<typeof postRevoke>[0]);

    expect(response.status).toBe(200);
    const body = (await response.json()) as { id: string; revoked_at: number };
    expect(body.id).toBe('device-b');
    expect(body.revoked_at).toEqual(expect.any(Number));

    const row = current!.db.select().from(device).where(eq(device.id, 'device-b')).get();
    expect(row?.revokedAt).toBe(body.revoked_at);
    const audits = current!.db.select().from(auditLog).all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor: 'ui',
      action: 'device_revoke',
      targetIds: ['device-b']
    });

    // The session row stays, but the next request through the hook sees the
    // revoked flag and is answered 403 instead of 401.
    const resolved = await resolveSessionToken(current!.db, 'token-b', NOW + 1_000);
    expect(resolved).toMatchObject({ deviceId: 'device-b', deviceRevoked: true });

    const rejected = await getDevices({
      locals: {
        sessionId: resolved!.sessionId,
        deviceId: resolved!.deviceId,
        deviceRevoked: resolved!.deviceRevoked
      },
      url: new URL('http://localhost/api/v1/devices')
    } as unknown as Parameters<typeof getDevices>[0]);
    expect(rejected.status).toBe(403);
  });
});
